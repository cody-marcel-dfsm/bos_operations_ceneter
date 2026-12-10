import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { scratchRoot } from "./helpers/scratch.mjs";
import { join } from "node:path";
import test from "node:test";
import { isolatedTestCohort } from "./helpers/isolated-test-cohort.mjs";
import { assertNativeGitEquivalent, nativeGitEligible, prepareNativeValidationGit } from "./helpers/native-validation-git.mjs";
import { assertValidationContinuity, createVerifiedDirectory, createValidationPressureGuard,
  evaluateNativeValidationCapacity, parseDarwinValidationMetrics, prepareNativeValidationResources, settleValidationOperations } from "./helpers/native-validation-state.mjs";

const GiB = 1024 ** 3;
const metricVm = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free: 32768.
Pages inactive: 2097152.
File-backed pages: 1835008.
Swapins: 0.
Swapouts: 0.
`;
const metricSwap = "total = 0.00M  used = 0.00M  free = 0.00M  (encrypted)\n";

const scratch = new URL("../Vault/tmp/", import.meta.url);
async function ownedDirectory(prefix) {
  await mkdir(scratch, { recursive: true });
  return mkdtemp(new URL(prefix, scratch).pathname);
}

// A killed orphan is a zombie until its reaper runs; it is terminated either way.
function terminated(pid) {
  try { process.kill(pid, 0); } catch (error) { return error.code === "ESRCH"; }
  if (process.platform !== "linux") return false;
  try { return readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\) /s, "")[0] === "Z"; }
  catch (error) { return error.code === "ENOENT"; }
}

const nodeJob = (name, code) => ({ name, command: process.execPath, args: ["-e", code] });
test("optional raw capture preserves split Unicode and invalid bytes without changing default results", async () => {
  const job=nodeJob("raw",`process.stdout.write(Buffer.from([240,159]));process.stderr.write(Buffer.from([255]));setTimeout(()=>process.stdout.write(Buffer.from([152,128])),20);`);
  const [captured]=await isolatedTestCohort([job],{captureBytes:true}).completion;
  assert.equal(captured.code,0);assert.deepEqual(captured.stdoutBytes,Buffer.from([240,159,152,128]));
  assert.deepEqual(captured.stderrBytes,Buffer.from([255]));
  const [ordinary]=await isolatedTestCohort([nodeJob("ordinary","console.log('same')")]).completion;
  assert.equal(ordinary.stdout,"same\n");assert.equal("stdoutBytes" in ordinary,false);
  assert.throws(()=>isolatedTestCohort([job],{captureBytes:1}),/Bounded/);
});
test("raw capture shares the exact output bound and pending cancellation has empty byte custody", async () => {
  const [result]=await isolatedTestCohort([nodeJob("overflow","process.stdout.write('a'.repeat(100));process.stderr.write('b'.repeat(100))")],
    {captureBytes:true,outputLimit:5,killAfterMs:20}).completion;
  assert.match(result.error,/exceeded/u);assert.equal(result.stdoutBytes.length+result.stderrBytes.length,5);
  const abort=new AbortController();abort.abort();const [cancelled]=await isolatedTestCohort([nodeJob("pending","process.exit(0)")],{captureBytes:true,signal:abort.signal}).completion;
  assert.equal(cancelled.cancelled,true);assert.deepEqual(cancelled.stdoutBytes,Buffer.alloc(0));assert.deepEqual(cancelled.stderrBytes,Buffer.alloc(0));
});
test("isolated cohort runs all 152 targets with four workers, ordered outcomes and retained failures", async () => {
  const jobs = Array.from({ length: 152 }, (_, index) => nodeJob(String(index), `
    const start=Date.now();globalThis.fixture=${index};
    setTimeout(()=>{console.log(JSON.stringify({start,end:Date.now(),pid:process.pid,fixture:globalThis.fixture}));
    process.exitCode=${index === 7 ? 3 : 0}},${index % 3 + 10});`));
  const results = await isolatedTestCohort(jobs).completion;
  assert.deepEqual(results.map(item => item.name), jobs.map(item => item.name));
  // Name every unexpected exit with its cause so a failure under host load is diagnosable.
  const failed = results.filter(item => item.code !== 0)
    .map(item => ({ name: item.name, code: item.code, error: item.error, stderr: String(item.stderr ?? "").slice(0, 500) }));
  assert.deepEqual(failed.map(item => item.name), [jobs[7].name], JSON.stringify(failed));
  assert.equal(results[7].code, 3);
  const runs = results.map((item, index) => {
    assert.equal(item.error, null);
    const run = JSON.parse(item.stdout);
    assert.equal(run.fixture, index);
    return run;
  });
  assert.equal(new Set(runs.map(run => run.pid)).size, 152);
  const events = runs.flatMap(run => [[run.start, 1], [run.end, -1]])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let active = 0;
  let peak = 0;
  for (const [, delta] of events) { active += delta; peak = Math.max(peak, active); }
  assert.ok(peak > 1 && peak <= 4, `peak concurrent process bodies: ${peak}`);
  assert.equal(active, 0);
});

test("isolated cohort preserves spawn errors and bounded output, then completes remaining targets", async () => {
  const results = await isolatedTestCohort([
    { name: "missing", command: "/nonexistent/cohort-command", args: [] },
    nodeJob("overflow", "process.stdout.write('x'.repeat(8192));setInterval(()=>{},1000)"),
    nodeJob("last", "console.log('complete')")
  ], { concurrency: 2, outputLimit: 128, killAfterMs: 20 }).completion;
  assert.match(results[0].error, /ENOENT/);
  assert.match(results[1].error, /output exceeded/);
  assert.ok(Buffer.byteLength(results[1].stdout) <= 128);
  assert.equal(results[2].code, 0);
  assert.match(results[2].stdout, /complete/);
});

test("isolated cohort cancellation settles queued jobs and kills its owned process group", async () => {
  const directory = await mkdtemp(join(scratchRoot("isolated-test-cohort"), "cohort-cancel-"));
  const file = join(directory, "owned.json");
  const abort = new AbortController();
  const leader = `const {spawn}=require('node:child_process');
    const child=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],{stdio:'ignore'});
    require('node:fs').writeFileSync(${JSON.stringify(file)},JSON.stringify({leader:process.pid,child:child.pid}));
    setInterval(()=>{},1000);`;
  try {
    const cohort = isolatedTestCohort([nodeJob("leader", leader), nodeJob("queued", "process.exit(99)")],
      { concurrency: 1, signal: abort.signal, killAfterMs: 50 });
    let pids;
    const deadline = Date.now() + 5000;
    while (!pids && Date.now() < deadline) {
      try { pids = JSON.parse(await readFile(file, "utf8")); }
      catch (error) { if (error.code !== "ENOENT") throw error; await new Promise(done => setTimeout(done, 10)); }
    }
    assert.ok(pids, "owned child started");
    abort.abort();
    const results = await cohort.completion;
    assert.ok(results.every(item => item.cancelled));
    assert.equal(results[1].code, null);
    for (const pid of Object.values(pids)) assert.ok(terminated(pid), `owned process ${pid} survived cancellation`);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("isolated cohort deadlines stop the owned group and retain later case execution", async () => {
  const directory = await mkdtemp(join(scratchRoot("isolated-test-cohort"), "cohort-deadline-"));
  const file = join(directory, "owned.json");
  const leader = `const {spawn}=require('node:child_process');
    const child=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],{stdio:'ignore'});
    require('node:fs').writeFileSync(${JSON.stringify(file)},JSON.stringify({leader:process.pid,child:child.pid}));
    setInterval(()=>{},1000);`;
  try {
    const results = await isolatedTestCohort([nodeJob("deadline", leader), nodeJob("later", "console.log('completed')")],
      {concurrency: 1, timeoutMs: 1000, killAfterMs: 50}).completion;
    const pids = JSON.parse(await readFile(file, "utf8"));
    assert.match(results[0].error, /timed out after 1000 milliseconds/);
    assert.equal(results[0].cancelled, false);
    for (const pid of Object.values(pids)) assert.throws(() => process.kill(pid, 0), {code: "ESRCH"});
    assert.equal(results[1].code, 0); assert.equal(results[1].error, null);
    assert.match(results[1].stdout, /completed/);
  } finally { await rm(directory, {recursive: true, force: true}); }
});

test("isolated cohort rejects duplicate targets and unbounded worker settings", async () => {
  const job = nodeJob("same", "");
  assert.throws(() => isolatedTestCohort([job, job]), /Unique named/);
  for (const concurrency of [0, 9, 1.5, NaN, Infinity])
    assert.throws(() => isolatedTestCohort([job], { concurrency }), /Bounded/);
  for (const timeoutMs of [-1, NaN, Infinity, 1.5]) {
    assert.throws(() => isolatedTestCohort([job], {timeoutMs}), /Bounded/);
  }
  const abort = new AbortController(); abort.abort();
  const cohort = isolatedTestCohort([job], { signal: abort.signal });
  assert.equal((await cohort.completion)[0].cancelled, true);
  assert.throws(() => cohort.outcome("foreign"), /Unknown/);
});

test("eight independent workers enter an actual barrier while retaining ordered failures and raw bytes", async () => {
  const directory = await ownedDirectory("cohort-eight-");
  try {
    const jobs = Array.from({ length: 16 }, (_, index) => nodeJob(String(index), `
      const fs=require('node:fs');const directory=${JSON.stringify(directory)};
      const start=Date.now();fs.writeFileSync(directory+'/'+${index},String(process.pid));
      const deadline=Date.now()+5000;
      const timer=setInterval(()=>{
        if(fs.readdirSync(directory).length>=8){clearInterval(timer);setTimeout(()=>{
          console.log(JSON.stringify({start,end:Date.now(),index:${index},pid:process.pid}));
          process.stderr.write(Buffer.from([255]));process.exitCode=${index === 7 ? 3 : 0};},20);}
        else if(Date.now()>deadline){clearInterval(timer);process.exitCode=99;}
      },5);`));
    const results = await isolatedTestCohort(jobs, { concurrency: 8, captureBytes: true, timeoutMs: 10000 }).completion;
    assert.deepEqual(results.map(result => result.name), jobs.map(job => job.name));
    assert.deepEqual(results.map(result => result.code), jobs.map((_, index) => index === 7 ? 3 : 0));
    const spans = results.map((result, index) => {
      assert.equal(result.error, null); assert.equal(result.cancelled, false);
      assert.deepEqual(result.stderrBytes, Buffer.from([255]));
      const span = JSON.parse(result.stdoutBytes); assert.equal(span.index, index); return span;
    });
    const events = spans.flatMap(span => [[span.start, 1], [span.end, -1]])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let active = 0, peak = 0;
    for (const [, change] of events) { active += change; peak = Math.max(active, peak); }
    assert.equal(active, 0); assert.equal(peak, 8);
    assert.equal(new Set(spans.map(span => span.pid)).size, 16);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("eight-worker cancellation drains active jobs and retains the ninth queued result", async () => {
  const directory = await ownedDirectory("cohort-eight-cancel-");
  try {
    const abort = new AbortController();
    const jobs = Array.from({ length: 9 }, (_, index) => nodeJob(String(index), `
      require('node:fs').writeFileSync(${JSON.stringify(directory)}+'/'+${index},String(process.pid));
      setInterval(()=>{},1000);`));
    const cohort = isolatedTestCohort(jobs, { concurrency: 8, signal: abort.signal, killAfterMs: 50, captureBytes: true });
    const deadline = Date.now() + 5000;
    while ((await readdir(directory)).length < 8 && Date.now() < deadline) await new Promise(done => setTimeout(done, 10));
    const files = await readdir(directory); assert.equal(files.length, 8);
    abort.abort();
    const results = await cohort.completion;
    assert.equal(results.length, 9); assert.ok(results.every(result => result.cancelled));
    assert.equal(results[8].code, null); assert.equal(results[8].stdoutBytes.length, 0);
    for (const file of files) assert.ok(terminated(Number(await readFile(join(directory, file), "utf8"))));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("native Git decision preserves Linux, custom wrappers and malformed or mismatching equivalence", () => {
  const fact = { kind: "file", entry: { uid: 0, mode: 0o755 } };
  assert.equal(nativeGitEligible("darwin", "/usr/bin/git", fact), true);
  for (const [platform, path, value] of [["linux", "/usr/bin/git", fact], ["darwin", "/custom/git", fact],
    ["darwin", "/usr/bin/git", { ...fact, kind: "symlink" }],
    ["darwin", "/usr/bin/git", { ...fact, entry: { uid: 501, mode: 0o755 } }],
    ["darwin", "/usr/bin/git", { ...fact, entry: { uid: 0, mode: 0o777 } }]])
    assert.equal(nativeGitEligible(platform, path, value), false);
  const valid = { version: "git version synthetic", exec_path: "/synthetic/git-core" };
  assert.doesNotThrow(() => assertNativeGitEquivalent(valid, { ...valid }));
  for (const invalid of [null, {}, { ...valid, version: "git version different" },
    { ...valid, exec_path: "/other/git-core" }, { ...valid, version: "git version synthetic\nextra" }])
    assert.throws(() => assertNativeGitEquivalent(valid, invalid), /equivalence/);
  assert.throws(() => assertNativeGitEquivalent({ ...valid, exec_path: "relative" }, valid), /equivalence/);
  for (const version of ["git version \t", "git version \u001b", "git version " + "x".repeat(4096)])
    assert.throws(() => assertNativeGitEquivalent({ ...valid, version }, { ...valid, version }), /equivalence/);
});

test("real native Git resource preserves original Python, Node and every existing environment value", async () => {
  const directory = await ownedDirectory("native-git-positive-");
  const environment = { ...process.env, NATIVE_VALIDATION_MARKER: "original" };
  const original = { ...environment };
  let resource;
  try {
    resource = await prepareNativeValidationGit({ parentDirectory: directory, environment });
    assert.deepEqual(environment, original); assert.ok(Object.isFrozen(resource.environment));
    assert.equal(resource.node, process.execPath); assert.equal(await resource.verify(), true);
    const expected = { ...environment };
    if (resource.provenance.mode === "direct-system-darwin-git") {
      expected.PATH = resource.provenance.private_directory + ":" + environment.PATH;
      assert.deepEqual(await readdir(resource.provenance.private_directory), ["git"]);
      assert.equal((await lstat(resource.provenance.private_directory)).mode & 0o777, 0o700);
      assertNativeGitEquivalent(resource.provenance.equivalence.shim, resource.provenance.equivalence.direct);
    } else assert.equal(nativeGitEligible(process.platform, resource.provenance.original_tools.git.path, resource.provenance.original_tools.git), false);
    assert.deepEqual(resource.environment, expected);
    const child = JSON.parse(execFileSync(resource.python, ["-c", "import hashlib,json,os,sys;keys=json.loads(sys.argv[1]);print(json.dumps({'executable':sys.executable,'sha256':hashlib.sha256(json.dumps({k:os.environ.get(k) for k in keys},sort_keys=True,separators=(',',':')).encode()).hexdigest()}))", JSON.stringify(Object.keys(expected))],
      { env: resource.environment, encoding: "utf8" }));
    const sorted = Object.fromEntries(Object.keys(expected).sort().map(key => [key, expected[key]]));
    assert.equal(child.executable, resource.python);
    assert.equal(child.sha256, createHash("sha256").update(JSON.stringify(sorted)).digest("hex"));
    await resource.dispose(); await resource.dispose();
    assert.deepEqual(await readdir(directory), []);
    await assert.rejects(resource.verify(), /disposed/);
  } finally { if (resource) await resource.dispose(); await rm(directory, { recursive: true, force: true }); }
});

test("real custom Git wrapper stays selected and executable tampering rejects verification", async () => {
  const directory = await ownedDirectory("native-git-custom-");
  let resource;
  try {
    const bin = join(directory, "bin"); await mkdir(bin);
    const wrapper = join(bin, "git"); await writeFile(wrapper, "#!/bin/sh\nprintf custom-wrapper\n", { mode: 0o755 });
    const nodeWrapper = join(bin, "node"); await writeFile(nodeWrapper, "#!/bin/sh\nprintf custom-node-wrapper\n", { mode: 0o755 });
    const environment = { ...process.env, PATH: bin + ":" + process.env.PATH };
    resource = await prepareNativeValidationGit({ parentDirectory: directory, environment });
    assert.equal(resource.provenance.mode, "original"); assert.deepEqual(resource.environment, environment);
    assert.equal(resource.provenance.original_tools.git.path, wrapper);
    assert.equal(resource.provenance.original_tools.node.path, nodeWrapper);
    assert.equal(resource.node, process.execPath);
    assert.equal("utility" in resource.provenance, false);
    assert.equal(execFileSync("git", ["--version"], { env: resource.environment, encoding: "utf8" }), "custom-wrapper");
    assert.equal(execFileSync("node", ["--version"], { env: resource.environment, encoding: "utf8" }), "custom-node-wrapper");
    await resource.verify(); await writeFile(wrapper, "#!/bin/sh\nprintf changed-wrapper\n");
    await assert.rejects(resource.verify(), /Original tool executable changed/);
    await resource.dispose(); assert.deepEqual(await readdir(directory), ["bin"]);
    await unlink(wrapper); await symlink("/usr/bin/git", wrapper);
    resource = await prepareNativeValidationGit({ parentDirectory: directory, environment });
    assert.equal(resource.provenance.mode, "original");
    assert.equal(resource.provenance.original_tools.git.kind, "symlink");
    assert.deepEqual(resource.environment, environment);
    assert.equal("utility" in resource.provenance, false);
    await resource.verify(); await resource.dispose();
  } finally { if (resource) await resource.dispose(); await rm(directory, { recursive: true, force: true }); }
});

test("native resource rejects directory, foreign-entry and link tampering with owned cleanup", async () => {
  const directory = await ownedDirectory("native-git-custody-");
  let resource;
  try {
    resource = await prepareNativeValidationGit({ parentDirectory: directory });
    if (resource.provenance.mode === "direct-system-darwin-git") {
      const privateDirectory = resource.provenance.private_directory;
      await chmod(privateDirectory, 0o755); await assert.rejects(resource.verify(), /directory custody/); await chmod(privateDirectory, 0o700);
      const savedDirectory = join(directory, "saved-directory");
      await rename(privateDirectory, savedDirectory); await mkdir(privateDirectory, { mode: 0o700 });
      const foreignMarker = join(privateDirectory, "foreign-marker"); await writeFile(foreignMarker, "preserve-replaced-directory");
      await assert.rejects(resource.verify(), /directory custody/); await assert.rejects(resource.dispose(), /directory custody/);
      assert.equal(await readFile(foreignMarker, "utf8"), "preserve-replaced-directory");
      await rm(privateDirectory, { recursive: true }); await rename(savedDirectory, privateDirectory);
      await resource.verify();
      const foreign = join(privateDirectory, "foreign"); await writeFile(foreign, "preserve");
      await assert.rejects(resource.verify(), /only its owned link/); await assert.rejects(resource.dispose(), /only its owned link/);
      assert.equal(await readFile(foreign, "utf8"), "preserve"); await unlink(foreign);
      const link = join(privateDirectory, "git"), saved = join(directory, "saved-link");
      await rename(link, saved); await symlink("/usr/bin/git", link);
      await assert.rejects(resource.verify(), /link identity/); await assert.rejects(resource.dispose(), /link ownership/);
      await unlink(link); await rename(saved, link); await resource.dispose();
    } else await resource.dispose();
    assert.deepEqual(await readdir(directory), []);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("closed Darwin parsing and reserve credit retain hard CPU/eight/worker bounds", () => {
  const sample = parseDarwinValidationMetrics(metricVm, "1\n", metricSwap);
  for (const label of ["Pages copy-on-write", "Pages zero filled", "Pages reactivated", "Pages purged"])
    for (const key of [label, '"' + label + '"']) assert.deepEqual(parseDarwinValidationMetrics(metricVm + key + ": 0.\n", "1", metricSwap), sample);
  const host = { platform: "darwin", cpus: 10, free_bytes: GiB / 2, total_bytes: 64 * GiB };
  const result = evaluateNativeValidationCapacity(host, sample, sample);
  assert.equal(result.mode, "darwin-credited"); assert.equal(result.reserve_bytes, 4 * GiB);
  assert.equal(result.credit_bytes, 3 * GiB); assert.equal(result.budget_bytes, 3.5 * GiB);
  assert.equal(result.capacity, 8); assert.equal(result.free_capacity, 2);
  assert.equal(evaluateNativeValidationCapacity({ ...host, cpus: 3 }, sample, sample).capacity, 3);
  assert.equal(evaluateNativeValidationCapacity({ ...host, total_bytes: 128 * GiB }, sample, sample).mode, "free-only");
  assert.equal(evaluateNativeValidationCapacity({ ...host, platform: "linux" }, sample, sample).capacity, 2);
  for (const bad of [undefined, { ...sample, pressure: 2 }, { ...sample, pressure: 4 }, { ...sample, swapins: 1 },
    { ...sample, swapouts: 1 }, { ...sample, swap_used_bytes: 1 }, { ...sample, inactive_bytes: Infinity },
    { ...sample, inactive_bytes: 65 * GiB }, { ...sample, unknown: 1 }, { ...sample, page_size: 1 }])
    assert.equal(evaluateNativeValidationCapacity(host, sample, bad).mode, "free-only");
  for (const [vm, pressure, swap] of [[metricVm + "Swapins: 0.\n", "1", metricSwap],
    [metricVm.replace("16384", "8192"), "1", metricSwap], [metricVm.replace("Swapouts: 0.\n", ""), "1", metricSwap],
    [metricVm + "Unknown: 1.\n", "1", metricSwap], [metricVm, "3", metricSwap],
    [metricVm, "1", metricSwap.replace("used = 0.00M", "used = 1.00M")],
    [metricVm.replace("Pages free: 32768.", "Pages free: 9007199254740992."), "1", metricSwap],
    [metricVm + "x".repeat(32768), "1", metricSwap]])
    assert.throws(() => parseDarwinValidationMetrics(vm, pressure, swap));
  assert.throws(() => evaluateNativeValidationCapacity({ ...host, cpus: 0 }, sample, sample));
});

test("credited pressure or swap degradation cancels an actual owned cohort once and cannot recover to PASS", async () => {
  const sample = parseDarwinValidationMetrics(metricVm, "1", metricSwap);
  const host = { platform: "darwin", cpus: 8, free_bytes: GiB / 2, total_bytes: 64 * GiB };
  const directory = await ownedDirectory("validation-pressure-");
  try {
    const marker = join(directory, "started");
    const cohort = isolatedTestCohort([nodeJob("active", `require('node:fs').writeFileSync(${JSON.stringify(marker)},String(process.pid));setInterval(()=>{},1000)`), nodeJob("pending", "process.exit(99)")],
      { concurrency: 1, captureBytes: true, killAfterMs: 50 });
    const deadline = Date.now() + 5000; let pid;
    while (!pid && Date.now() < deadline) {
      try { pid = Number(await readFile(marker, "utf8")); } catch (error) { if (error.code !== "ENOENT") throw error; await new Promise(done => setTimeout(done, 10)); }
    }
    assert.ok(pid);
    let cancellations = 0;
    const guard = createValidationPressureGuard(host, sample, () => { cancellations++; cohort.cancel(); });
    assert.equal(guard.observe(sample), true); assert.equal(guard.observe({ ...sample, pressure: 2 }), false);
    guard.observe({ ...sample, swapouts: 1 }); guard.observe(sample);
    assert.equal(cancellations, 1); assert.throws(guard.verify, /degraded/);
    const results = await cohort.completion;
    assert.ok(results.every(row => row.cancelled)); assert.equal(results[1].code, null); assert.ok(terminated(pid));
    for (const bad of [{ ...sample, swapins: 1 }, { ...sample, swap_used_bytes: 1 }, undefined]) {
      let called = 0; const next = createValidationPressureGuard(host, sample, () => called++);
      next.observe(bad); assert.equal(called, 1); assert.throws(next.verify, /degraded/);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("outer commit changes preserve exact actual inputs while mode/schema/runtime/nested mutations reject", () => {
  const before = { commit: "a".repeat(40), ids: ["actual"], source: { file: { sha256: "same", mode: "100755" } },
    schema: "schema", runtime: { executable: "/actual/python", commit: "nested" } };
  const after = { ...structuredClone(before), commit: "b".repeat(40) };
  const proof = assertValidationContinuity(before, after); assert.equal(proof.before_commit, before.commit); assert.equal(proof.after_commit, after.commit);
  for (const mutate of [row => row.ids.push("extra"), row => row.source.file.mode = "100644", row => row.source.file.sha256 = "changed",
    row => row.schema = "changed", row => row.runtime.executable = "/other/python", row => row.runtime.commit = "changed", row => row.extra = true]) {
    const changed = structuredClone(after); mutate(changed); assert.throws(() => assertValidationContinuity(before, changed), /actual validation inputs/);
  }
  assert.throws(() => assertValidationContinuity(before, { ...after, commit: "HEAD" }), /outer commit/);
});

test("verified directory lifetime preserves foreign parents, replacements and nonempty descendants", async () => {
  const parent = await ownedDirectory("verified-directory-parent-");
  try {
    const root = await createVerifiedDirectory(parent, "owned-"); assert.equal(await root.verify(), true); assert.ok(Object.isFrozen(root.identity));
    const child = join(root.path, "foreign"); await writeFile(child, "preserve");
    await assert.rejects(root.dispose(), { code: "ENOTEMPTY" }); assert.equal(await readFile(child, "utf8"), "preserve"); await unlink(child);
    const saved = join(parent, "saved"); await rename(root.path, saved); await mkdir(root.path, { mode: 0o700 });
    await assert.rejects(root.verify(), /custody/); await assert.rejects(root.dispose(), /custody/);
    await rm(root.path, { recursive: true }); await rename(saved, root.path);
    const savedParent = parent + "-saved"; await rename(parent, savedParent); await mkdir(parent);
    await assert.rejects(root.verify(), /custody/); await assert.rejects(root.dispose(), /custody/);
    await rm(parent, { recursive: true }); await rename(savedParent, parent);
    await root.dispose(); await root.dispose(); await assert.rejects(root.verify(), /disposed/);
    assert.deepEqual(await readdir(parent), []);
  } finally { await rm(parent, { recursive: true, force: true }); }
});

test("real native resource preparation records bounded capacity and drains its owned monitor", async () => {
  if (process.platform === "darwin") {
    const captured = [["/usr/bin/vm_stat", []], ["/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]], ["/usr/sbin/sysctl", ["-n", "vm.swapusage"]]]
      .map(([path,args]) => execFileSync(path,args,{encoding:"utf8",timeout:2000,maxBuffer:32768}));
    const actual = parseDarwinValidationMetrics(...captured);
    assert.ok([4096,16384].includes(actual.page_size)); assert.ok(Number.isSafeInteger(actual.inactive_bytes));
  }
  const resources = await prepareNativeValidationResources();
  try {
    assert.ok(resources.capacity >= 1 && resources.capacity <= 8 && resources.capacity <= resources.provenance.host.cpus);
    assert.ok(Object.isFrozen(resources.provenance)); let degraded;
    if (process.platform === "darwin") assert.equal(resources.provenance.fallback, null, "Real supported native metrics must parse without hidden fallback");
    const stop = resources.startMonitor(error => { degraded = error; });
    await stop(); assert.equal(degraded, undefined); assert.equal(await resources.verify(), true);
  } finally { await resources.dispose(); await resources.dispose(); }
});

test("metric operation failure drains an actual later child before propagating the original error", async () => {
  const directory = await ownedDirectory("validation-operation-drain-");
  try {
    const marker = join(directory, "settled");
    const cohort = isolatedTestCohort([nodeJob("early", "process.exit(3)"), nodeJob("late", `setTimeout(()=>{require('node:fs').writeFileSync(${JSON.stringify(marker)},String(process.pid));console.log('actual late result')},100)`)], { concurrency: 2 });
    const original = new Error("Original metric failure");
    await assert.rejects(settleValidationOperations([cohort.outcome("early").then(result => { assert.equal(result.code,3); throw original; }), cohort.outcome("late")]), error => error === original);
    const pid = Number(await readFile(marker,"utf8")); assert.ok(terminated(pid));
    const results = await cohort.completion; assert.equal(results[1].code,0); assert.equal(results[1].stdout,"actual late result\n");
  } finally { await rm(directory,{recursive:true,force:true}); }
});
