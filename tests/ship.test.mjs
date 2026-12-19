// tools/ship.py against an in-process fake of its Git interface (tests/helpers/fake_ship_git.py)
// and a local TLS stand-in for the build host, with a throwaway certificate and token. No
// repository is created: the real bundle writer is proven by a read-only read of this checkout.
// Working files live under the work tree's Vault/tmp/ship/. No real identity or credential is used.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { scratchRoot } from "./helpers/scratch.mjs";

const run = promisify(execFile);
const line = new URL("../", import.meta.url).pathname.replace(/\/$/, "");
const TOKEN = "test-token-" + "0".repeat(16);
const ADMISSION = "host-owned-deterministic-source-v1";
const HARNESS = join(line, "tests/helpers/fake_ship_git.py");
const ORIGIN = "https://github.com/synthetic/operations-center.git";

async function folder(t, prefix) {
  const path = join(scratchRoot("ship"), `${prefix}${randomBytes(6).toString("hex")}`);
  await mkdir(path, { recursive: true });
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const sha = text => createHash("sha1").update(text).digest("hex");

// The checkout ship reads, as the fake models it: clean canonical main containing origin/main.
async function repository(t) {
  const root = await folder(t, "repo-");
  const base = sha("base");
  const state = { toplevel: root, branch: "main", dirty: false, head: base, tree: sha("tree base"), origin_main: base,
    contains_origin: true, origin_url: ORIGIN, subject: "Change a.txt" };
  const commit = async name => {
    state.head = sha(`${state.head} ${name}`);
    state.tree = sha(`tree ${state.head}`);
    state.subject = `Change ${name}`;
    return state.head;
  };
  return { root, origin: ORIGIN, base, state, commit };
}

// A build host stand-in: `answers` decides each response; every request is recorded.
async function buildHost(t, answers) {
  const dir = await folder(t, "tls-");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-days", "1",
    "-keyout", join(dir, "key.txt"), "-out", join(dir, "cert.txt")], { stdio: "ignore" });
  const cert = await readFile(join(dir, "cert.txt"));
  const der = Buffer.from(cert.toString().replace(/-----[^-]+-----|\s/g, ""), "base64");
  const requests = [];
  const server = createServer({ key: await readFile(join(dir, "key.txt")), cert }, (request, response) => {
    const chunks = [];
    request.on("data", chunk => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks);
      const entry = { method: request.method, path: request.url, authorization: request.headers.authorization, body };
      requests.push(entry);
      // An answer is [status, value, delay ms, trickle ms per byte, Connection: close]; a value { raw }
      // is sent as written.
      const [status, value, delay = 0, trickle = 0, close = false] = answers(entry, requests);
      const text = Buffer.from(value?.raw ?? JSON.stringify(value));
      setTimeout(() => {
        response.writeHead(status, { "content-type": "application/json", "content-length": text.length,
          ...(close ? { connection: "close" } : {}),
          ...(status === 302 ? { location: "https://example.invalid/" } : {}) });
        if (!trickle) return response.end(text);
        let at = 0;
        const timer = setInterval(() => {
          if (response.destroyed || at >= text.length) { clearInterval(timer); return response.end(); }
          response.write(text.subarray(at, ++at));
        }, trickle);
      }, delay);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = `https://127.0.0.1:${server.address().port}`;
  const pin = createHash("sha256").update(der).digest("hex");
  return { endpoint, pin, requests };
}

const info = origin => ({ admission: ADMISSION, purposes: ["build"],
  projects: { bosops: { base: "0".repeat(40), allowed_source_urls: [origin] }, bos: { base: "1".repeat(40), allowed_source_urls: [`${["git", "github.com"].join("@")}:o/bos.git`] } } });

// Decodes an upload: the first line is the metadata, the rest a Git bundle.
function upload(entry) {
  const at = entry.body.indexOf(10);
  return { metadata: JSON.parse(entry.body.subarray(0, at).toString()), bundle: entry.body.subarray(at + 1) };
}

// An ordinary host: info, then an accepted upload, then the given status sequence for the ticket.
function host(origin, statuses, { post = () => [200, { status: "QUEUED" }] } = {}) {
  let ticket = null;
  let reads = 0;
  return entry => {
    if (entry.path === "/v1/info") return [200, info(origin)];
    if (entry.method === "POST") {
      ticket = upload(entry).metadata;
      return post(entry);
    }
    const status = statuses[Math.min(reads++, statuses.length - 1)];
    if (status === 404) return [404, { error: "Unknown route or ticket" }];
    return [200, { id: ticket?.id, commit: ticket?.commit, tree: ticket?.tree, request_sha256: ticket?.request_sha256,
      status, job: "ops-bug-fix", number: 7 }];
  };
}

async function ship(r, h, args = [], { pin = h.pin, config = null } = {}) {
  const dir = await folder({ after: () => {} }, "config-");
  const path = join(dir, "client.json");
  await writeFile(path, JSON.stringify(config ?? { endpoint: h.endpoint, certificate_sha256: pin, token: TOKEN }));
  const tickets = join(r.root, "tickets");
  const statePath = join(r.root, "state.json");
  await writeFile(statePath, JSON.stringify({ ...r.state, calls: [] }));
  const outcome = await run("python3", ["-B", HARNESS, join(line, "tools"), statePath, "--config", path, "--tickets", tickets,
    "--interval", "0.05", "--deadline", "5", ...args], { cwd: r.root })
    .then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }), error => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }));
  await rm(dir, { recursive: true, force: true });
  const calls = JSON.parse(await readFile(statePath, "utf8")).calls;
  return { ...outcome, tickets, calls };
}

const ticketFiles = async dir => (await readdir(dir).catch(() => [])).map(name => join(dir, name));

test("npm run ship runs the submission client, and the workflows route implementations through it", async () => {
  const pkg = JSON.parse(await readFile(join(line, "package.json"), "utf8"));
  assert.equal(pkg.scripts.ship, "python3 tools/ship.py");
  const agents = await readFile(join(line, "AGENTS.md"), "utf8");
  assert.match(agents, /^6\. Ship with `npm run ship`/m);
  assert.doesNotMatch(agents.split("## Change classes")[0], /npm run release:(prepare|publish)/);
  for (const phrase of [/npm run ship/, /--resume <ticket>/, /release:prepare/, /release:publish/, /receipt/, /not uploaded/,
    /no model review/, /certificate_sha256/, /\/v1\/builds\/<id>/]) {
    assert.match(agents.split("## Review and release process")[1], phrase);
  }
  for (const skill of ["operations-center-implementation", "ship-it"]) {
    const canonical = await readFile(join(line, ".agents/skills", skill, "SKILL.md"), "utf8");
    assert.equal(await readFile(join(line, ".claude/skills", skill, "SKILL.md"), "utf8"), canonical, `${skill} mirror`);
    assert.match(canonical, /npm run ship/);
    assert.match(canonical, /npm run ship -- --resume <ticket>/);
    assert.match(canonical, /git rebase origin\/main/);
    assert.doesNotMatch(canonical, /npm run release:(prepare|publish)/);
    assert.doesNotMatch(canonical, /git merge/);
  }
});

test("ship submits clean main's HEAD with a ticket written first, and SUCCESS alone exits zero", { timeout: 60_000 }, async t => {
  const r = await repository(t);
  const head = await r.commit("b.txt", "b\n");
  const h = await buildHost(t, host(r.origin, ["QUEUED", "RUNNING", "ADMITTING", "PENDING", "SUCCESS"]));
  const result = await ship(r, h);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(h.requests.every(entry => entry.authorization === `Bearer ${TOKEN}`));
  const [infoRead, post, ...reads] = h.requests;
  assert.equal(infoRead.path, "/v1/info");
  const { metadata, bundle } = upload(post);
  assert.equal(post.path, `/v1/builds/${metadata.id}`);
  assert.match(metadata.id, /^[0-9a-f]{32}$/);
  assert.deepEqual({ ...metadata, id: undefined, request: undefined }, { id: undefined, endpoint: h.endpoint, commit: head,
    tree: r.state.tree, purpose: "build", implementation_proposal: null, admission: ADMISSION,
    request_sha256: createHash("sha256").update(metadata.request).digest("hex"), project: "bosops", request: undefined });
  assert.match(metadata.request, /^Build-Context: \{"title": "Change b.txt", "host": "[^"]+", "session": "[^"]+"\}\n/);
  assert.ok(!post.body.includes(TOKEN), "the token never enters the upload");
  // The upload carries the bundle ship wrote for the ticket's commit against the host's base.
  assert.ok(bundle.toString().startsWith(`# v2 git bundle\n${head} refs/heads/candidate\n\n`));
  assert.deepEqual(result.calls.filter(call => call[0] === "bundle"), [["bundle", head, "0".repeat(40)]]);
  assert.equal(reads.length, 5);
  const [ticket] = await ticketFiles(result.tickets);
  const kept = JSON.parse(await readFile(ticket, "utf8"));
  assert.equal(kept.id, metadata.id);
  assert.equal(kept.request_text, metadata.request);
  assert.ok(!JSON.stringify(kept).includes(TOKEN) && !result.stdout.includes(TOKEN) && !result.stderr.includes(TOKEN));
  // Ship only reads the checkout and fetches: no command that writes a ref, the index or the tree.
  const commands = [...new Set(result.calls.map(call => call[0]))].sort();
  assert.deepEqual(commands, ["bundle", "fetch", "log", "merge-base", "remote", "rev-parse", "status"]);
});

test("a terminal failure, a mismatched result and an expired observation exit nonzero and keep the ticket", { timeout: 60_000 }, async t => {
  for (const [statuses, pattern] of [[["RUNNING", "FAILURE"], /ended FAILURE \(ops-bug-fix #7\)/],
    [["HOST_REPAIR_REQUIRED"], /ended HOST_REPAIR_REQUIRED/], [["RUNNING"], /still RUNNING after 0.3 s; the ticket is kept: resume/]]) {
    const r = await repository(t);
    await r.commit("b.txt", "b\n");
    const h = await buildHost(t, host(r.origin, statuses));
    const result = await ship(r, h, ["--deadline", "0.3"]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, pattern);
    assert.equal((await ticketFiles(result.tickets)).length, 1);
  }
  const r = await repository(t);
  await r.commit("b.txt", "b\n");
  const h = await buildHost(t, entry => entry.path === "/v1/info" ? [200, info(r.origin)]
    : entry.method === "POST" ? [200, { status: "QUEUED" }] : [200, { commit: "f".repeat(40), tree: "e".repeat(40), status: "SUCCESS" }]);
  const result = await ship(r, h);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /does not belong to this ticket/);
});

test("ship refuses a dirty, off-main or diverged checkout before contacting the build host", { timeout: 60_000 }, async t => {
  const cases = [
    [async r => { r.state.dirty = true; }, /not clean/],
    [async r => { r.state.branch = "side"; }, /canonical main/],
    [async r => { r.state.origin_main = sha("elsewhere"); r.state.contains_origin = false; }, /lacks the fetched origin\/main/],
  ];
  for (const [arrange, pattern] of cases) {
    const r = await repository(t);
    await r.commit("b.txt", "b\n");
    await arrange(r);
    const h = await buildHost(t, host(r.origin, ["SUCCESS"]));
    const result = await ship(r, h);
    assert.equal(result.code, 1);
    assert.match(result.stderr, pattern);
    assert.equal(h.requests.length, 0);
  }
});

test("a pin mismatch sends no token, and a redirect, an unenrolled origin or a host without builds is refused", { timeout: 60_000 }, async t => {
  const r = await repository(t);
  await r.commit("b.txt", "b\n");
  const pinned = await buildHost(t, host(r.origin, ["SUCCESS"]));
  const mismatch = await ship(r, pinned, [], { pin: "a".repeat(64) });
  assert.equal(mismatch.code, 1);
  assert.match(mismatch.stderr, /does not match the configured pin; nothing was sent/);
  assert.equal(pinned.requests.length, 0, "no request, so no token, reached the host");
  for (const [answer, pattern] of [
    [() => [302, {}], /HTTP 302/],
    [() => [200, { ...info(r.origin), projects: { bos: info(r.origin).projects.bos } }], /not enrolled/],
    [() => [200, { ...info(r.origin), purposes: ["retained-verification"] }], /does not advertise/],
    [() => [200, { ...info(r.origin), admission: "older" }], /does not advertise/],
  ]) {
    const h = await buildHost(t, answer);
    const result = await ship(r, h);
    assert.equal(result.code, 1);
    assert.match(result.stderr, pattern);
    assert.ok(h.requests.every(entry => entry.method === "GET"), "nothing was uploaded");
  }
  const insecure = await ship(r, pinned, [], { config: { endpoint: "http://127.0.0.1:1", certificate_sha256: "a", token: TOKEN } });
  assert.match(insecure.stderr, /must be an HTTPS origin/);
  // A malformed endpoint, even one carrying the token in its port or host, is refused without echoing it.
  for (const endpoint of [`https://127.0.0.1:${TOKEN}`, `https://${TOKEN}:x`, "https://:443", "https://127.0.0.1:99999"]) {
    const malformed = await ship(r, pinned, [], { config: { endpoint, certificate_sha256: "a", token: TOKEN } });
    assert.equal(malformed.code, 1, endpoint);
    assert.match(malformed.stderr, /must be an HTTPS origin/, endpoint);
    assert.ok(!malformed.stderr.includes(TOKEN) && !malformed.stdout.includes(TOKEN), "the token is never printed");
  }
  assert.equal(pinned.requests.length, 0, "no malformed endpoint reached the host");
});

test("400 and 409 refusals keep the ticket, and a 503 upload is answered by the ticket's own status", { timeout: 60_000 }, async t => {
  for (const [status, body, pattern] of [[400, { error: "Invalid request or identity" }, /HTTP 400/],
    [409, { error: "CLASSIFICATION_UNAVAILABLE", admitted: false }, /HTTP 409/]]) {
    const r = await repository(t);
    await r.commit("b.txt", "b\n");
    const h = await buildHost(t, host(r.origin, ["SUCCESS"], { post: () => [status, body] }));
    const result = await ship(r, h);
    assert.equal(result.code, 1);
    assert.match(result.stderr, pattern);
    assert.equal((await ticketFiles(result.tickets)).length, 1);
    assert.equal(h.requests.filter(entry => entry.method === "POST").length, 1, "never resubmitted blindly");
  }
  const r = await repository(t);
  await r.commit("b.txt", "b\n");
  const h = await buildHost(t, host(r.origin, ["SUCCESS"], { post: () => [503, { error: "Service unavailable" }] }));
  const result = await ship(r, h);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(h.requests.filter(entry => entry.method === "POST").length, 1);
});

test("resume reads the ticket's status first and re-sends the identical request only after a 404", { timeout: 60_000 }, async t => {
  const r = await repository(t);
  await r.commit("b.txt", "b\n");
  // One host, whose behaviour each phase sets: the ticket is bound to its endpoint.
  let answer = null;
  const h = await buildHost(t, (entry, requests) => answer(entry, requests));
  // The first observation expires while the host has the upload (a lost response looks the same).
  answer = host(r.origin, ["RUNNING"]);
  const expired = await ship(r, h, ["--deadline", "0.2"]);
  assert.equal(expired.code, 1);
  const [ticket] = await ticketFiles(expired.tickets);
  const original = upload(h.requests.find(entry => entry.method === "POST")).metadata;
  const state = status => [200, { ...original, request: undefined, status }];

  let reads = 0;
  h.requests.length = 0;
  answer = entry => entry.path === "/v1/info" ? [200, info(r.origin)] : state(reads++ ? "SUCCESS" : "RUNNING");
  const resumed = await ship(r, h, ["--resume", ticket]);
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.ok(h.requests.every(entry => entry.method === "GET"), "a known ticket is never uploaded again");
  assert.equal(h.requests[0].path, `/v1/builds/${original.id}`);

  // The host never recorded it: the same id and byte-identical request go up once.
  let recorded = false;
  h.requests.length = 0;
  answer = entry => {
    if (entry.path === "/v1/info") return [200, info(r.origin)];
    if (entry.method === "POST") { recorded = true; return [200, { status: "QUEUED" }]; }
    return recorded ? state("SUCCESS") : [404, { error: "Unknown route or ticket" }];
  };
  const resent = await ship(r, h, ["--resume", ticket]);
  assert.equal(resent.code, 0, resent.stderr);
  const posts = h.requests.filter(entry => entry.method === "POST");
  assert.equal(posts.length, 1);
  assert.equal(h.requests[0].method, "GET", "status is read before any upload");
  assert.deepEqual(upload(posts[0]).metadata, original);

  // A ticket whose stored request no longer matches its digest is refused before anything is sent.
  const tampered = JSON.parse(await readFile(ticket, "utf8"));
  tampered.request_text += "x";
  const bad = join(r.root, "tampered.json");
  await writeFile(bad, JSON.stringify(tampered));
  h.requests.length = 0;
  answer = host(r.origin, ["SUCCESS"]);
  const refused = await ship(r, h, ["--resume", bad]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /does not match its digest/);
  assert.equal(h.requests.length, 0);

  // A ticket from another build endpoint is refused before anything is sent.
  const other = await buildHost(t, host(r.origin, ["SUCCESS"]));
  const foreign = await ship(r, other, ["--resume", ticket]);
  assert.equal(foreign.code, 1);
  assert.match(foreign.stderr, /another build endpoint/);
  assert.equal(other.requests.length, 0);
});

test("a malformed token is refused without echoing it, and a host that echoes the token is redacted", { timeout: 60_000 }, async t => {
  const r = await repository(t);
  await r.commit("b.txt", "b\n");
  const h = await buildHost(t, host(r.origin, ["SUCCESS"]));
  const broken = `${TOKEN}\nInjected: yes`;
  const malformed = await ship(r, h, [], { config: { endpoint: h.endpoint, certificate_sha256: h.pin, token: broken } });
  assert.equal(malformed.code, 1);
  assert.match(malformed.stderr, /token is malformed/);
  assert.ok(!malformed.stderr.includes(TOKEN) && !malformed.stdout.includes(TOKEN));
  assert.equal(h.requests.length, 0);
  // A refusal body and a status result that both repeat the token print it redacted.
  for (const answer of [
    entry => entry.path === "/v1/info" ? [200, info(r.origin)] : [400, { error: `bad ${TOKEN}` }],
    (entry, requests) => {
      if (entry.path === "/v1/info") return [200, info(r.origin)];
      const posted = upload(requests.find(item => item.method === "POST")).metadata;
      return entry.method === "POST" ? [200, { status: "QUEUED" }]
        : [200, { ...posted, request: undefined, status: "FAILURE", reason: `echo ${TOKEN}` }];
    },
    // The token spelled with a JSON escape for each hyphen still decodes to the token.
    (entry, requests) => {
      if (entry.path === "/v1/info") return [200, info(r.origin)];
      if (entry.method === "POST") return [200, { status: "QUEUED" }];
      const posted = upload(requests.find(item => item.method === "POST")).metadata;
      const raw = JSON.stringify({ ...posted, request: undefined, status: "FAILURE", reason: "ESCAPED" })
        .replace("ESCAPED", TOKEN.replaceAll("-", "\\u002d"));
      return [200, { raw }];
    },
  ]) {
    const echo = await buildHost(t, answer);
    const result = await ship(r, echo);
    assert.equal(result.code, 1);
    assert.ok(!result.stderr.includes(TOKEN) && !result.stdout.includes(TOKEN), "the token is never printed");
    assert.match(result.stdout + result.stderr, /\[token\]/);
  }
});

test("the observation deadline bounds a slow status read, and a late SUCCESS is not accepted", { timeout: 60_000 }, async t => {
  const r = await repository(t);
  await r.commit("b.txt", "b\n");
  let ticket = null;
  const h = await buildHost(t, entry => {
    if (entry.path === "/v1/info") return [200, info(r.origin)];
    if (entry.method === "POST") { ticket = upload(entry).metadata; return [200, { status: "QUEUED" }]; }
    return [200, { ...ticket, request: undefined, status: "SUCCESS" }, 1500];
  });
  const started = Date.now();
  const result = await ship(r, h, ["--deadline", "0.5"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /after 0.5 s; the ticket is kept: resume/);
  assert.ok(Date.now() - started < 1400, "the read gave up at the deadline");
  // A body that keeps arriving, one byte at a time, is still cut off at the deadline.
  for (const close of [false, true]) {
    const trickling = await buildHost(t, entry => {
      if (entry.path === "/v1/info") return [200, info(r.origin)];
      if (entry.method === "POST") { ticket = upload(entry).metadata; return [200, { status: "QUEUED" }]; }
      return [200, { ...ticket, request: undefined, status: "SUCCESS" }, 0, 20, close];
    });
    const trickleStart = Date.now();
    const trickled = await ship(r, trickling, ["--deadline", "0.5"]);
    assert.equal(trickled.code, 1);
    assert.match(trickled.stderr, /after 0.5 s; the ticket is kept: resume/);
    assert.ok(Date.now() - trickleStart < 2500, `the trickling read ended at the deadline (Connection: close ${close})`);
  }
  for (const value of ["0", "-1", "inf", "nan"]) {
    const refused = await ship(r, h, ["--deadline", value]);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /finite number of seconds above zero/);
  }
});

test("name resolution counts against the request deadline", { timeout: 60_000 }, async () => {
  // getaddrinfo honours no socket timeout: a resolver that stalls must not hold the exchange past its deadline.
  const program = [
    "import socket, sys, time",
    "sys.path.insert(0, sys.argv[1])",
    "import ship",
    "socket.getaddrinfo = lambda *args, **kwargs: time.sleep(5)",
    "client = ship.Client({'endpoint': 'https://build.example.invalid', 'certificate_sha256': '0' * 64, 'token': 'synthetic'})",
    "started = time.monotonic()",
    "try:",
    "    client.request('/v1/info', deadline=time.monotonic() + 0.3)",
    "    print('returned')",
    "except ship.ShipError as error:",
    "    print(f'{time.monotonic() - started:.2f} {error}')",
  ].join("\n");
  const output = execFileSync("python3", ["-B", "-I", "-c", program, join(line, "tools")], { encoding: "utf8" }).trim();
  const [elapsed, ...message] = output.split(" ");
  assert.match(message.join(" "), /deadline passed while resolving the host/, output);
  assert.ok(Number(elapsed) < 1, `the exchange ended at its deadline (${output})`);
});

test("a TLS handshake that keeps trickling ends at the request deadline", { timeout: 60_000 }, async () => {
  // The server opens a TLS record and then sends one byte at a time, so no single read times out.
  const program = [
    "import socket, sys, threading, time",
    "sys.path.insert(0, sys.argv[1])",
    "import ship",
    "server = socket.create_server(('127.0.0.1', 0))",
    "def trickle():",
    "    peer, _ = server.accept()",
    "    try:",
    "        peer.sendall(bytes([0x16, 0x03, 0x03, 0x40, 0x00]))",
    "        for _ in range(100):",
    "            time.sleep(0.05)",
    "            peer.sendall(b'\\x00')",
    "    except OSError:",
    "        pass",
    "threading.Thread(target=trickle, daemon=True).start()",
    "port = server.getsockname()[1]",
    "client = ship.Client({'endpoint': f'https://127.0.0.1:{port}', 'certificate_sha256': '0' * 64, 'token': 'synthetic'})",
    "started = time.monotonic()",
    "try:",
    "    client.request('/v1/info', deadline=time.monotonic() + 0.4)",
    "    print('returned')",
    "except ship.ShipError as error:",
    "    print(f'{time.monotonic() - started:.2f} {error}')",
  ].join("\n");
  const output = execFileSync("python3", ["-B", "-I", "-c", program, join(line, "tools")], { encoding: "utf8" }).trim();
  const [elapsed, ...message] = output.split(" ");
  assert.match(message.join(" "), /Build service unreachable/, output);
  assert.ok(Number(elapsed) < 1.2, `the handshake ended at its deadline (${output})`);
});

test("a stalled handshake gets only the deadline left after a slow name resolution", { timeout: 60_000 }, async () => {
  // Resolution takes 0.4 s of a 0.6 s deadline; the silent server then stalls the handshake. The
  // exchange ends at the absolute deadline, not 0.6 s after resolution finished.
  const program = [
    "import socket, sys, threading, time",
    "sys.path.insert(0, sys.argv[1])",
    "import ship",
    "server = socket.create_server(('127.0.0.1', 0))",
    "held = []",
    "threading.Thread(target=lambda: held.append(server.accept()), daemon=True).start()",
    "real = socket.getaddrinfo",
    "def slow(*args, **kwargs):",
    "    time.sleep(0.4)",
    "    return real(*args, **kwargs)",
    "socket.getaddrinfo = slow",
    "port = server.getsockname()[1]",
    "client = ship.Client({'endpoint': f'https://127.0.0.1:{port}', 'certificate_sha256': '0' * 64, 'token': 'synthetic'})",
    "started = time.monotonic()",
    "try:",
    "    client.request('/v1/info', deadline=time.monotonic() + 0.6)",
    "    print('returned')",
    "except ship.ShipError as error:",
    "    print(f'{time.monotonic() - started:.2f} {error}')",
  ].join("\n");
  const output = execFileSync("python3", ["-B", "-I", "-c", program, join(line, "tools")], { encoding: "utf8" }).trim();
  const [elapsed, ...message] = output.split(" ");
  assert.match(message.join(" "), /Build service unreachable/, output);
  assert.ok(Number(elapsed) >= 0.55 && Number(elapsed) < 0.85, `the handshake ended at the absolute deadline (${output})`);
});

test("a stalled handshake gets only the deadline left after a slow connection", { timeout: 60_000 }, async () => {
  // The TCP connection takes 0.3 s of a 0.6 s deadline after its timeout is set; the silent server
  // then stalls the handshake, which gets only what is left of the absolute deadline.
  const program = [
    "import socket, sys, threading, time",
    "sys.path.insert(0, sys.argv[1])",
    "import ship",
    "server = socket.create_server(('127.0.0.1', 0))",
    "held = []",
    "threading.Thread(target=lambda: held.append(server.accept()), daemon=True).start()",
    "real = socket.socket.connect",
    "def slow(self, address):",
    "    time.sleep(0.3)",
    "    return real(self, address)",
    "socket.socket.connect = slow",
    "port = server.getsockname()[1]",
    "client = ship.Client({'endpoint': f'https://127.0.0.1:{port}', 'certificate_sha256': '0' * 64, 'token': 'synthetic'})",
    "started = time.monotonic()",
    "try:",
    "    client.request('/v1/info', deadline=time.monotonic() + 0.6)",
    "    print('returned')",
    "except ship.ShipError as error:",
    "    print(f'{time.monotonic() - started:.2f} {error}')",
  ].join("\n");
  const output = execFileSync("python3", ["-B", "-I", "-c", program, join(line, "tools")], { encoding: "utf8" }).trim();
  const [elapsed, ...message] = output.split(" ");
  assert.match(message.join(" "), /Build service unreachable/, output);
  assert.ok(Number(elapsed) >= 0.55 && Number(elapsed) < 0.8, `the handshake ended at the absolute deadline (${output})`);
});

test("resume returns the first verified terminal status without reading again", { timeout: 60_000 }, async t => {
  const r = await repository(t);
  await r.commit("b.txt", "b\n");
  let answer = null;
  const h = await buildHost(t, (entry, requests) => answer(entry, requests));
  answer = host(r.origin, ["RUNNING"]);
  const expired = await ship(r, h, ["--deadline", "0.2"]);
  const [ticket] = await ticketFiles(expired.tickets);
  const original = upload(h.requests.find(entry => entry.method === "POST")).metadata;
  h.requests.length = 0;
  let reads = 0;
  answer = () => reads++ ? [500, { error: "gone" }] : [200, { ...original, request: undefined, status: "SUCCESS" }];
  const resumed = await ship(r, h, ["--resume", ticket]);
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.equal(h.requests.length, 1);
});

test("the submission client stays out of the generated product packages", async () => {
  const listing = execFileSync("git", ["ls-files", "clients", "products"], { cwd: line, encoding: "utf8" });
  assert.doesNotMatch(listing, /ship\.py/);
});

test("the bundle writer reads the one checkout and advertises refs/heads/candidate without changing it", { timeout: 120_000 }, async t => {
  const dir = await folder(t, "bundle-");
  const refs = git(line, "for-each-ref", "--format=%(objectname) %(refname)");
  const status = git(line, "--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all");
  const head = git(line, "rev-parse", "HEAD");
  const parent = git(line, "rev-parse", "HEAD~1");
  const grandparent = git(line, "rev-parse", "HEAD~2");
  // The bundle is written by ship's own code, as an upload writes it, into Vault/tmp/ship.
  const program = "import sys\nfrom pathlib import Path\nsys.path.insert(0, sys.argv[1])\nimport ship\n" +
    "Path(sys.argv[4]).write_bytes(ship.bundle(Path(sys.argv[2]), sys.argv[3], sys.argv[5]))";
  const write = (name, base) => {
    const file = join(dir, name);
    execFileSync("python3", ["-B", "-I", "-c", program, join(line, "tools"), line, head, file, base]);
    return file;
  };
  // Against a known base, the bundle requires only the base's parent.
  const thin = write("candidate.txt", parent);
  assert.equal(git(line, "bundle", "list-heads", thin), `${head} refs/heads/candidate`);
  const verified = execFileSync("git", ["bundle", "verify", thin], { cwd: line, encoding: "utf8", stdio: "pipe" });
  assert.match(verified, new RegExp(`requires this ref:\\n${grandparent}`));
  // An unknown base gives a complete bundle.
  const complete = write("complete.txt", "f".repeat(40));
  assert.equal(git(line, "bundle", "list-heads", complete), `${head} refs/heads/candidate`);
  assert.match(execFileSync("git", ["bundle", "verify", complete], { cwd: line, encoding: "utf8", stdio: "pipe" }),
    /complete history/);
  assert.equal(git(line, "for-each-ref", "--format=%(objectname) %(refname)"), refs, "no ref changed");
  assert.equal(git(line, "--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all"), status, "the checkout is unchanged");
});
