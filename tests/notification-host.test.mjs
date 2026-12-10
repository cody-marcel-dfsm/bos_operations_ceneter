import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, realpath, writeFile, readFile, readdir, chmod, symlink, rename, rm} from "node:fs/promises";
import {join} from "node:path";
import fsPromises from "node:fs/promises";
import {syncBuiltinESMExports} from "node:module";
import {createNotificationHost} from "../source/host-runtime/bos-journey-notifications/notification-host.mjs";
import {createCompanionBridge, callCompanion, acquireCompanionLease, readCompanionControl} from "../source/host-runtime/bos-journey-notifications/muse-companion-host.mjs";
import {NotificationHostError, protectedRead, atomicPrivateJson} from "../source/host-runtime/bos-journey-notifications/protected-files.mjs";
import {notificationFixture, ready, changed, encodeFrame} from "./helpers/synthetic-notifications.mjs";
import {compactScratch} from "./helpers/scratch.mjs";

const context = "bos_ctx_v2_" + "1".repeat(64), secret = "synthetic-existing-key";
// The synthetic event stream the host reads. Every pause is an event: a chunk the test
// pushes, the host's abort, or the host asking for the next chunk once it has processed
// every frame it was given (`idle`). Nothing here is paced by a clock.
function createFeed() {
  const queued = [], idleWaiters = [];
  let resume = null, waiting = false;
  return {
    push(chunk) { queued.push(chunk); waiting = false; resume?.(); },
    // Resolves once the host has consumed every pushed chunk and asks for more.
    idle() { return waiting && !queued.length ? Promise.resolve() : new Promise(resolve => idleWaiters.push(resolve)); },
    async *stream(signal, first) {
      if (first) yield first;
      while (!signal.aborted) {
        if (queued.length) { yield queued.shift(); continue; }
        waiting = true; for (const resolve of idleWaiters.splice(0)) resolve();
        await new Promise(resolve => { resume = resolve; signal.addEventListener("abort", resolve, {once: true}); });
        resume = null;
      }
    }
  };
}
// One macrotask turn: every promise chain already able to settle has settled.
const settled = () => new Promise(resolve => setImmediate(resolve));
async function fixture(t, {fetch: customFetch, lifetimeMs = 30000} = {}) {
  const root = await realpath(compactScratch("nh"));
  const credential = join(root, "existing-credential.txt"); await writeFile(credential, secret + "\n", {mode: 0o600});
  const {contract} = notificationFixture(), feed = createFeed(), requests = [];
  let current = true, source = true, fetches = 0;
  const fetchImpl = customFetch ?? (async (url, options) => {
    requests.push({url, options});
    assert.equal(options.method, "GET"); assert.equal(options.redirect, "manual");
    assert.equal(options.headers.authorization, `Bearer ${secret}`);
    assert.equal(options.headers["X-BOS-Context-Handle"], context);
    if (!url.includes("journey-notifications?")) return new Response(JSON.stringify({identity: "synthetic-journey", status: "completed", outcome: {}}), {headers: {"content-type": "application/json"}});
    fetches++;
    const first = fetches === 1;
    return {status: 200, url, headers: {"content-type": "text/event-stream"},
      body: feed.stream(options.signal, Buffer.from(encodeFrame(ready(["synthetic-journey"], first ? "nc_first" : null))))};
  });
  const host = await createNotificationHost({root, credentialPath: credential, origin: "https://service.example.invalid", contextHandle: context,
    sourceContract: contract, identities: ["synthetic-journey"], taskIntent: "Continue the synthetic registered journey through its returned actions.", lifetimeMs, assertCurrent: async () => current,
    assertSourceCurrent: async () => source, scheduleWake: async () => ({accepted: false}), fetchImpl});
  let running;
  t.after(async () => { try { await host.retire(); await running?.catch(() => {}); } finally { await rm(root, {recursive: true, force: true}); } });
  return {root, credential, host, requests, feed, contract, retireTask: () => { current = false; }, retireSource: () => { source = false; },
    push: chunk => feed.push(Buffer.from(chunk)),
    run() { running = host.run(); void running.catch(() => {}); return running; },
    // The host has processed the ready frame and asks for the next chunk.
    async start() { this.run(); await feed.idle(); assert.equal((await host.poll()).pending, true); }};
}

test("real private queue retains pending through state read until explicit worker acceptance", async t => {
  const f = await fixture(t); await f.start();
  const read = await f.host.readPending(); assert.equal(read.deliveries.length, 1);
  assert.equal((await f.host.poll()).pending, true);
  assert.equal(await f.host.acknowledge(read.deliveries[0].ticket), true);
  assert.equal((await f.host.poll()).pending, false);
  assert.equal(f.requests.length, 2);
  const records = (await readdir(f.root)).filter(name => name.endsWith(".json"));
  for (const name of records) { const bytes = await readFile(join(f.root, name), "utf8"); assert.ok(!bytes.includes(secret)); assert.ok(!bytes.includes(context)); }
});
test("an overlapping later hint survives the previous worker ticket", async t => {
  const f = await fixture(t); await f.start();
  const first = await f.host.readPending();
  f.push(encodeFrame(changed("synthetic-journey", "nc_second")));
  const [partition] = await readdir(join(f.root, "queue"));
  await f.feed.idle();
  assert.equal(JSON.parse(await readFile(join(f.root, "queue", partition, "pending.json"), "utf8")).cursor, "nc_second");
  assert.equal(await f.host.acknowledge(first.deliveries[0].ticket), false);
  assert.equal((await f.host.poll()).pending, true);
  const second = await f.host.readPending(); assert.equal(await f.host.acknowledge(second.deliveries[0].ticket), true);
  assert.equal(await f.host.acknowledge(second.deliveries[0].ticket), false);
});
test("task, source and credential replacement retire a generation and retain queue bytes", async t => {
  for (const kind of ["task", "source", "content", "inode", "mode"]) await t.test(kind, async t => {
    const f = await fixture(t); await f.start();
    if (kind === "task") f.retireTask();
    if (kind === "source") f.retireSource();
    if (kind === "content") await writeFile(f.credential, "synthetic-replacement");
    if (kind === "inode") {
      const before = await fsPromises.lstat(f.credential, {bigint: true});
      await rename(f.credential, f.credential + ".old"); await writeFile(f.credential, secret + "\n", {mode: 0o600});
      const after = await fsPromises.lstat(f.credential, {bigint: true});
      const custody = info => Object.fromEntries(["dev", "ino", "ctimeNs", "birthtimeNs"].map(key => [key, `0x${info[key].toString(16)}`]));
      t.diagnostic(JSON.stringify({before: custody(before), after: custody(after)}));
      assert.notEqual(before.ino, after.ino, "the old inode remains allocated at the renamed path");
    }
    if (kind === "mode") await chmod(f.credential, 0o644);
    await assert.rejects(f.host.assertCurrent(), NotificationHostError);
    const record = JSON.parse(await readFile(join(f.root, `${f.host.binding.registrationRef}.json`), "utf8"));
    assert.equal(record.status, "retired");
    const partitions = await readdir(join(f.root, "queue")); assert.equal(partitions.length, 1);
    assert.ok((await readFile(join(f.root, "queue", partitions[0], "pending.json"), "utf8")).includes("synthetic-journey"));
  });
});
test("concurrent retirement callers await one durable record and retain pending work", async t => {
  const f = await fixture(t); await f.start();
  const recordPath = join(f.root, `${f.host.binding.registrationRef}.json`);
  const queueDirectory = join(f.root, "queue", (await readdir(join(f.root, "queue")))[0]);
  const pendingPath = join(queueDirectory, "pending.json");
  const pendingBefore = await readFile(pendingPath, "utf8");
  const original = fsPromises.rename;
  let release, reached;
  let writes = 0;
  const gate = new Promise(done => { release = done; }), writing = new Promise(done => { reached = done; });
  fsPromises.rename = async (from, to) => {
    if (to === recordPath && JSON.parse(await readFile(from, "utf8")).status === "retired") {
      writes++; reached(); await gate;
    }
    return original(from, to);
  };
  syncBuiltinESMExports();
  let first, second, guarded;
  try {
    first = f.host.retire();
    await writing; assert.equal(writes, 1);
    let secondSettled = false, guardSettled = false;
    second = f.host.retire().then(() => { secondSettled = true; });
    guarded = assert.rejects(f.host.assertCurrent(), NotificationHostError).then(() => { guardSettled = true; });
    // Both callers chain on the one published retirement promise within microtasks; after a
    // full turn neither has settled, because the durable write is still held.
    await settled();
    assert.equal(JSON.parse(await readFile(recordPath, "utf8")).status, "active");
    assert.equal(secondSettled, false, "concurrent retire waits for durable retirement");
    assert.equal(guardSettled, false, "a rejecting guard waits for durable retirement");
    release();
    await Promise.all([first, second, guarded]);
    assert.equal(writes, 1);
    assert.equal(JSON.parse(await readFile(recordPath, "utf8")).status, "retired");
    assert.equal(await readFile(pendingPath, "utf8"), pendingBefore);
  } finally {
    release();
    await Promise.allSettled([first, second, guarded].filter(Boolean));
    fsPromises.rename = original; syncBuiltinESMExports();
  }
});
test("private file reading refuses symlinks, unsafe modes and duplicate creation", async t => {
  const f = await fixture(t), link = join(f.root, "link"); await symlink(f.credential, link);
  await assert.rejects(protectedRead(link), NotificationHostError);
  await chmod(f.credential, 0o640); await assert.rejects(protectedRead(f.credential), NotificationHostError);
  const path = join(f.root, "new.json"); await atomicPrivateJson(path, {first: true}, {replace: false});
  await assert.rejects(atomicPrivateJson(path, {second: true}, {replace: false}), NotificationHostError);
  assert.deepEqual(JSON.parse(await readFile(path)), {first: true});
});
test("redirect and unauthorized responses disclose no native error or credential", async t => {
  for (const status of [302, 401, 403]) await t.test(String(status), async t => {
    const f = await fixture(t, {fetch: async () => ({status, headers: {location: "https://elsewhere.example.invalid"}})});
    // The host retires itself on the refused response; run ends on that event.
    await f.host.run(); await f.host.retire();
    await assert.rejects(f.host.poll(), error => error instanceof NotificationHostError && !String(error).includes(secret));
  });
});
test("actual private IPC accepts fixed task operations and rejects changed bindings and arbitrary operations", async t => {
  const f = await fixture(t); await f.start();
  const bridge = await createCompanionBridge({root: f.root, host: f.host}); t.after(() => bridge.close());
  assert.equal((await callCompanion(bridge.controlPath, "poll")).pending, true);
  await assert.rejects(callCompanion(bridge.controlPath, "request", {href: "https://elsewhere.example.invalid"}), NotificationHostError);
  const control = await readCompanionControl(bridge.controlPath);
  await assert.rejects(callCompanion(bridge.controlPath, "read", {binding: {...control.binding, taskRef: "unrelated-task"}}), NotificationHostError);
  const read = await callCompanion(bridge.controlPath, "read"); assert.equal(read.deliveries.length, 1);
  assert.equal((await callCompanion(bridge.controlPath, "poll")).pending, false);
  assert.equal((await f.host.poll()).pending, true);
  assert.equal((await callCompanion(bridge.controlPath, "ack", {ticket: read.deliveries[0].ticket, accepted: true})).acknowledged, true);
  assert.equal((await callCompanion(bridge.controlPath, "retire")).retired, true);
  await assert.rejects(callCompanion(bridge.controlPath, "read"), NotificationHostError);
});
test("live and malformed runtime leases are preserved; released leases get new references", async t => {
  const f = await fixture(t), release = await acquireCompanionLease(f.root);
  await assert.rejects(acquireCompanionLease(f.root), NotificationHostError);
  const before = JSON.parse(await readFile(join(f.root, "lease.json")));
  await release(); const next = await acquireCompanionLease(f.root);
  assert.notEqual(JSON.parse(await readFile(join(f.root, "lease.json"))).nonce, before.nonce);
  await next(); await writeFile(join(f.root, "lease.json"), "{}", {mode: 0o600});
  await assert.rejects(acquireCompanionLease(f.root), NotificationHostError);
  assert.equal(await readFile(join(f.root, "lease.json"), "utf8"), "{}");
});
test("bounded lifetime retires volatile authority while durable state remains", async t => {
  const actualTimeout=globalThis.setTimeout,actualNow=Date.now();let logicalNow=actualNow;
  const deadlines=[];
  t.mock.method(Date,"now",()=>logicalNow);
  t.mock.method(globalThis,"setTimeout",(callback,milliseconds,...args)=>{
    const handle=actualTimeout(callback,milliseconds,...args);
    if(milliseconds===1000){clearTimeout(handle);deadlines.push({milliseconds,expire:()=>callback(...args),handle});}
    return handle;
  });
  const f = await fixture(t, {lifetimeMs: 1000}); await f.start();
  const value = await f.host.readPending(); assert.match(value.taskIntent, /synthetic registered journey/u);
  assert.equal(deadlines.length,1);assert.equal(deadlines[0].milliseconds,1000);
  assert.equal(typeof deadlines[0].handle.unref,"function");
  logicalNow=actualNow+1001;deadlines[0].expire();
  const path=join(f.root, `${f.host.binding.registrationRef}.json`);
  // Every guard after expiry rejects only once the durable retirement record is written.
  await assert.rejects(f.host.assertCurrent(), NotificationHostError);
  assert.equal(JSON.parse(await readFile(path,"utf8")).status,"retired");
  await assert.rejects(f.host.acknowledge(value.deliveries[0].ticket), NotificationHostError);
  const record = JSON.parse(await readFile(path));
  assert.equal(record.status, "retired");
  assert.equal(JSON.parse(await readFile(join(f.root, "queue", record.queuePartition, "pending.json"))).generation, 1);
});
test("volatile input mutation cannot replace the selected route or watch", async t => {
  const f = await fixture(t);
  f.contract.execution.uri = "/unrelated";
  await f.start(); assert.ok(f.requests[0].url.includes("/journey-notifications?identity=synthetic-journey"));
});
test("complete EOF reconnects with the committed cursor and duplicate replay coalesces", async t => {
  // A fake clock for the reconnect delay: the host's 1000 ms reconnect sleep is captured when
  // it is scheduled and fired by the test; every other timer runs unchanged.
  const actualTimeout = globalThis.setTimeout, reconnects = [];
  let scheduled; const reconnectScheduled = new Promise(resolve => { scheduled = resolve; });
  t.mock.method(globalThis, "setTimeout", (callback, milliseconds, ...args) => {
    if (milliseconds !== 1000) return actualTimeout(callback, milliseconds, ...args);
    const handle = actualTimeout(() => {}, 0x7fffffff); clearTimeout(handle);
    reconnects.push(() => callback(...args)); scheduled(); return handle;
  });
  let streams = 0, drained; const secondDrained = new Promise(resolve => { drained = resolve; });
  const f = await fixture(t, {fetch: async (url, options) => {
    if (!url.includes("journey-notifications?")) return new Response(JSON.stringify({identity: "synthetic-journey", status: "completed", outcome: {}}), {headers: {"content-type": "application/json"}});
    const count = ++streams;
    if (count > 1) assert.equal(options.headers["Last-Event-ID"], "nc_change");
    return {status: 200, url, headers: {"content-type": "text/event-stream"}, body: (async function* () {
      const bytes = Buffer.from(encodeFrame(ready(["synthetic-journey"], count === 1 ? "nc_first" : null)) + encodeFrame(changed("synthetic-journey", "nc_change")));
      yield bytes.subarray(0, 17); yield bytes.subarray(17);
      // The host asks for more after processing both frames of the second stream.
      if (count > 1) { drained(); await new Promise(resolve => options.signal.addEventListener("abort", resolve, {once: true})); }
    })()};
  }});
  f.run(); await reconnectScheduled; assert.equal(streams, 1); assert.equal(reconnects.length, 1);
  reconnects[0](); await secondDrained; assert.equal(streams, 2);
  const record = JSON.parse(await readFile(join(f.root, `${f.host.binding.registrationRef}.json`)));
  const pending = JSON.parse(await readFile(join(f.root, "queue", record.queuePartition, "pending.json")));
  assert.equal(pending.generation, 2); assert.equal(pending.cursor, "nc_change");
});
test("malformed ready actions never create an arbitrary authenticated request", async t => {
  let requests = 0;
  const frame = ready(["synthetic-journey"]); frame.data.journeys[0].state_action.href = "https://elsewhere.example.invalid/private";
  const f = await fixture(t, {fetch: async (url) => {
    requests++; return {status: 200, url, headers: {"content-type": "text/event-stream"}, body: (async function* () { yield Buffer.from(encodeFrame(frame)); })()};
  }});
  await assert.rejects(f.host.run(), NotificationHostError); assert.equal(requests, 1);
  await assert.rejects(f.host.readPending(), NotificationHostError);
});

test("portable companion socket accepts a 102-byte path with full entropy and protected IPC", async t => {
  const f = await fixture(t); await f.start();
  const padding = 85 - Buffer.byteLength(f.root) - 1;
  assert.ok(padding > 0);
  const root = join(f.root, "x".repeat(padding)); await fsPromises.mkdir(root, {mode: 0o700});
  const bridge = await createCompanionBridge({root, host: f.host}); t.after(() => bridge.close());
  const control = await readCompanionControl(bridge.controlPath);
  assert.equal(Buffer.byteLength(control.socketPath), 102);
  assert.match(control.socketPath.split("/").at(-1), /^[a-f0-9]{16}$/u);
  assert.equal((await callCompanion(bridge.controlPath, "poll")).pending, true);
  await assert.rejects(callCompanion(bridge.controlPath, "poll", {binding: {...control.binding, taskRef: "foreign"}}), NotificationHostError);
});

test("companion socket rejects paths beyond the portable byte limit before publishing control", async t => {
  const f = await fixture(t);
  const root = join(f.root, "x".repeat(87 - Buffer.byteLength(f.root) - 1));
  await fsPromises.mkdir(root, {mode: 0o700});
  await assert.rejects(createCompanionBridge({root, host: f.host}), NotificationHostError);
  await assert.rejects(readFile(join(root, "control.json")), {code: "ENOENT"});
});

test("legacy companion socket names retain protected readback compatibility", async t => {
  const f = await fixture(t); await f.start();
  const bridge = await createCompanionBridge({root: f.root, host: f.host}); t.after(() => bridge.close());
  const control = await readCompanionControl(bridge.controlPath);
  const legacy = join(f.root, "s-0123456789abcdef.sock");
  await rename(control.socketPath, legacy);
  await atomicPrivateJson(bridge.controlPath, {...control, socketPath: legacy});
  assert.equal((await readCompanionControl(bridge.controlPath)).socketPath, legacy);
  assert.equal((await callCompanion(bridge.controlPath, "poll")).pending, true);
});
