// An in-process fake of the Git command interface this repository's scripts and tools use.
// Owner direction, Cody, 2026-12-10: "we don't have throw away repositories. you should have
// exactly 1 code line on this machine." Tests never run `git init`, `git clone` or create a
// bare origin; they build history here instead and inject this fake as the Git runner.
//
// Objects use Git's own encodings and SHA-1 ids, so ids, trees and blob hashes agree with what
// real Git would produce for the same content. A world holds one shared object store, any number
// of repositories (each with refs, HEAD, config and an optional working tree) and the remote
// URLs that address them. `exec`/`execSync` match `promisify(execFile)`/`execFileSync` for the
// file "git"; anything else is refused, so a test cannot silently reach the real executable.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, readlinkSync, lstatSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const EMPTY = Buffer.alloc(0);
const HEX40 = /^[0-9a-f]{40}$/u;
const toBuffer = value => Buffer.isBuffer(value) ? value : Buffer.from(String(value));
const gitSort = (a, b) => {
  const left = Buffer.from(a.name + (a.mode === "40000" ? "/" : "")), right = Buffer.from(b.name + (b.mode === "40000" ? "/" : ""));
  return Buffer.compare(left, right);
};

export class FakeGitError extends Error {
  constructor(args, status, stderr) {
    super(`Command failed: git ${args.join(" ")}\n${stderr}`);
    this.code = status; this.status = status; this.stderr = stderr; this.stdout = "";
  }
}

export class FakeGitWorld {
  constructor() {
    this.objects = new Map();
    this.repositories = new Map();
    this.urls = new Map();
    this.sequence = 0;
  }

  // Objects ------------------------------------------------------------------
  store(type, data) {
    data = toBuffer(data);
    const oid = createHash("sha1").update(`${type} ${data.length}\0`).update(data).digest("hex");
    if (!this.objects.has(oid)) this.objects.set(oid, { type, data });
    return oid;
  }
  object(oid) { return this.objects.get(oid) ?? null; }
  blob(bytes) { return this.store("blob", bytes); }
  treeEntries(oid) {
    const object = this.object(oid);
    if (!object || object.type !== "tree") throw new Error(`not a tree: ${oid}`);
    const entries = [], data = object.data;
    for (let offset = 0; offset < data.length;) {
      const space = data.indexOf(0x20, offset), nul = data.indexOf(0, space);
      entries.push({ mode: data.subarray(offset, space).toString(), name: data.subarray(space + 1, nul).toString("utf8"),
        oid: data.subarray(nul + 1, nul + 21).toString("hex") });
      offset = nul + 21;
    }
    return entries;
  }
  commitInfo(oid) {
    const object = this.object(oid);
    if (!object || object.type !== "commit") return null;
    const text = object.data.toString("utf8"), split = text.indexOf("\n\n");
    const headers = text.slice(0, split).split("\n"), info = { tree: null, parents: [], time: 0, message: text.slice(split + 2) };
    for (const line of headers) {
      if (line.startsWith("tree ")) info.tree = line.slice(5);
      else if (line.startsWith("parent ")) info.parents.push(line.slice(7));
      else if (line.startsWith("committer ")) info.time = Number(line.split(" ").at(-2));
    }
    return info;
  }
  // files: { path: string | Buffer | { bytes, mode } | { oid, mode } } -> tree oid
  tree(files) {
    const root = new Map();
    for (const [path, value] of Object.entries(files)) {
      const parts = path.split("/").filter(Boolean);
      if (!parts.length || parts.some(part => part === "." || part === "..")) throw new Error(`invalid fake path: ${path}`);
      let node = root;
      for (const part of parts.slice(0, -1)) {
        if (!node.has(part)) node.set(part, new Map());
        node = node.get(part);
        if (!(node instanceof Map)) throw new Error(`path below a file: ${path}`);
      }
      const row = Buffer.isBuffer(value) || typeof value === "string" ? { bytes: value } : value;
      node.set(parts.at(-1), { mode: row.mode ?? "100644", oid: row.oid ?? this.blob(row.bytes) });
    }
    const write = node => {
      const entries = [...node].map(([name, value]) => value instanceof Map ? { name, mode: "40000", oid: write(value) } : { name, ...value });
      entries.sort(gitSort);
      return this.store("tree", Buffer.concat(entries.flatMap(entry => [Buffer.from(`${entry.mode} ${entry.name}\0`), Buffer.from(entry.oid, "hex")])));
    };
    return write(root);
  }
  // Every file of a tree: Map path -> { mode, oid, type }.
  flatten(treeOid, prefix = "", out = new Map()) {
    for (const entry of this.treeEntries(treeOid)) {
      const path = prefix + entry.name;
      if (entry.mode === "40000") this.flatten(entry.oid, `${path}/`, out);
      else out.set(path, { mode: entry.mode.padStart(6, "0"), oid: entry.oid, type: entry.mode === "160000" ? "commit" : "blob" });
    }
    return out;
  }
  commitObject({ tree, parents = [], message = "synthetic\n", time }) {
    const when = time ?? 1_800_000_000 + (++this.sequence);
    const who = `Synthetic <synthetic@example.invalid> ${when} +0000`;
    const text = [`tree ${tree}`, ...parents.map(parent => `parent ${parent}`), `author ${who}`, `committer ${who}`, "", message.endsWith("\n") ? message : `${message}\n`].join("\n");
    return this.store("commit", text);
  }
  ancestors(oid) {
    const seen = new Set(), pending = [oid];
    while (pending.length) {
      const next = pending.pop();
      if (seen.has(next)) continue;
      seen.add(next);
      pending.push(...(this.commitInfo(next)?.parents ?? []));
    }
    return seen;
  }

  // Repositories -------------------------------------------------------------
  repository(name, options = {}) {
    if (this.repositories.has(name)) return this.repositories.get(name);
    const repository = new FakeRepository(this, name, options);
    this.repositories.set(name, repository);
    return repository;
  }
  // The repository a command addresses: the longest mounted path containing the directory.
  locate(directory) {
    let best = null;
    const target = resolve(directory);
    for (const repository of this.repositories.values()) {
      for (const mount of [repository.root, repository.gitDir].filter(Boolean)) {
        const path = resolve(mount);
        if ((target === path || target.startsWith(path + sep)) && (!best || path.length > best.path.length)) best = { repository, path };
      }
    }
    return best?.repository ?? null;
  }
  remote(nameOrUrl, from) {
    const url = from?.configGet(`remote.${nameOrUrl}.url`) ?? nameOrUrl;
    const name = this.urls.get(url);
    if (!name) throw new Error(`fatal: '${nameOrUrl}' does not appear to be a git repository`);
    return this.repository(name);
  }

  // Runners matching promisify(execFile) and execFileSync for "git".
  get exec() {
    return async (file, args = [], options = {}) => {
      // promisify(execFile) decodes as UTF-8 unless an encoding is given; execFileSync returns a Buffer.
      const { stdout, stderr } = this.run(file, args, { encoding: "utf8", ...options });
      return { stdout, stderr };
    };
  }
  get execSync() {
    return (file, args = [], options = {}) => this.run(file, args, options).stdout;
  }
  run(file, args, options = {}) {
    if (file !== "git") throw new Error(`The fake Git runner refuses ${file}`);
    const result = this.invoke(args, options);
    const binary = options.encoding === "buffer" || options.encoding === undefined && !options.text;
    const stdout = binary && options.encoding !== "utf8" ? result.stdout : result.stdout.toString("utf8");
    if (result.status !== 0) throw Object.assign(new FakeGitError(args, result.status, result.stderr), { stdout });
    return { stdout: options.encoding === "buffer" ? result.stdout : options.encoding ? result.stdout.toString("utf8") : result.stdout, stderr: result.stderr };
  }
  // Returns { status, stdout: Buffer, stderr: string }.
  invoke(args, { cwd = process.cwd(), input } = {}) {
    let directory = cwd, gitDir = null;
    const rest = [...args];
    while (rest.length) {
      const [option] = rest;
      if (option === "-C") { directory = resolve(directory, rest[1]); rest.splice(0, 2); }
      else if (option === "-c") rest.splice(0, 2);
      else if (option === "--git-dir") { gitDir = resolve(directory, rest[1]); rest.splice(0, 2); }
      else if (option.startsWith("--git-dir=")) { gitDir = resolve(directory, option.slice(10)); rest.shift(); }
      else if (["--no-replace-objects", "--no-pager", "--literal-pathspecs"].includes(option)) rest.shift();
      else break;
    }
    const repository = this.locate(gitDir ?? directory);
    if (!repository) return { status: 128, stdout: EMPTY, stderr: "fatal: not a git repository (or any of the parent directories): .git" };
    try {
      const out = repository.command(rest, { input: input === undefined ? EMPTY : toBuffer(input) });
      return { status: out.status ?? 0, stdout: toBuffer(out.stdout ?? EMPTY), stderr: out.stderr ?? "" };
    } catch (error) {
      return { status: error.status ?? 128, stdout: EMPTY, stderr: error.message };
    }
  }

  // Persistence for the CLI ----------------------------------------------------
  toJSON() {
    return {
      kind: "fake-git-world/1", sequence: this.sequence,
      objects: [...this.objects].map(([oid, { type, data }]) => [oid, type, data.toString("base64")]),
      urls: [...this.urls],
      repositories: [...this.repositories.values()].map(repository => repository.toJSON())
    };
  }
  static fromJSON(value) {
    const world = new FakeGitWorld();
    world.sequence = value.sequence;
    for (const [oid, type, data] of value.objects) world.objects.set(oid, { type, data: Buffer.from(data, "base64") });
    world.urls = new Map(value.urls);
    for (const row of value.repositories) FakeRepository.fromJSON(world, row);
    return world;
  }
  save(path) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(this.toJSON()));
  }
  static load(path) { return FakeGitWorld.fromJSON(JSON.parse(readFileSync(path, "utf8"))); }
}

const fail = (message, status = 128) => { throw Object.assign(new Error(message), { status }); };

export class FakeRepository {
  // root: the working-tree directory (absent for a bare repository); gitDir: the directory
  // commands may name with --git-dir; disk: read the working tree from root on disk, ignoring
  // the given path prefixes, instead of the in-memory working tree.
  constructor(world, name, { root = null, gitDir = null, bare = false, disk = false, ignore = [], branch = "main", url } = {}) {
    Object.assign(this, { world, name, root: root && resolve(root), gitDir: gitDir && resolve(gitDir), bare, disk, ignore });
    if (this.root && !this.gitDir && !bare) this.gitDir = join(this.root, ".git");
    this.refs = new Map();
    this.head = { symbolic: `refs/heads/${branch}` };
    this.config = new Map();
    this.replacements = new Map();
    this.shallow = false;
    this.fetchHead = null;
    this.files = new Map();
    if (url) world.urls.set(url, name);
  }
  toJSON() {
    return { name: this.name, root: this.root, gitDir: this.gitDir, bare: this.bare, disk: this.disk, ignore: this.ignore,
      refs: [...this.refs], head: this.head, config: [...this.config], replacements: [...this.replacements], shallow: this.shallow,
      fetchHead: this.fetchHead, files: [...this.files].map(([path, row]) => [path, row.mode, row.bytes.toString("base64")]) };
  }
  static fromJSON(world, row) {
    const repository = world.repository(row.name, { root: row.root, gitDir: row.gitDir, bare: row.bare, disk: row.disk, ignore: row.ignore });
    Object.assign(repository, { refs: new Map(row.refs), head: row.head, config: new Map(row.config), replacements: new Map(row.replacements),
      shallow: row.shallow, fetchHead: row.fetchHead });
    repository.files = new Map(row.files.map(([path, mode, bytes]) => [path, { mode, bytes: Buffer.from(bytes, "base64") }]));
    return repository;
  }

  // Building history -----------------------------------------------------------
  configGet(key) { return this.config.get(key)?.at(-1) ?? null; }
  setConfig(key, value) { this.config.set(key, [String(value)]); }
  // Write or remove (bytes === null) one in-memory working-tree file.
  write(path, bytes, mode = "100644") {
    if (bytes === null) this.files.delete(path);
    else this.files.set(path, { bytes: toBuffer(bytes), mode });
  }
  // The working tree as { path: { bytes, mode } }.
  worktree() {
    if (!this.disk) return new Map(this.files);
    const out = new Map();
    const walk = directory => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const absolute = join(directory, entry.name), path = relative(this.root, absolute).split(sep).join("/");
        if (path === ".git" || this.ignored(path + (entry.isDirectory() ? "/" : ""))) continue;
        if (entry.isDirectory()) walk(absolute);
        else if (entry.isSymbolicLink()) out.set(path, { mode: "120000", bytes: Buffer.from(readlinkText(absolute)) });
        else if (entry.isFile()) out.set(path, { mode: lstatSync(absolute).mode & 0o111 ? "100755" : "100644", bytes: readFileSync(absolute) });
      }
    };
    walk(this.root);
    return out;
  }
  ignored(path) { return this.ignore.some(prefix => path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`)); }
  headCommit() { return this.resolve("HEAD"); }
  // Commit the given files (or the working tree) on the current branch; returns the commit id.
  commit({ files, tree, parents, message = "synthetic", time, ref } = {}) {
    const head = this.headCommit();
    tree ??= this.world.tree(Object.fromEntries(files ? Object.entries(files) : this.worktree()));
    const commit = this.world.commitObject({ tree, parents: parents ?? (head ? [head] : []), message, time });
    this.updateRef(ref ?? (this.head.symbolic ?? "HEAD"), commit);
    return commit;
  }
  // Replace the in-memory working tree with a commit's files (a checkout without an index).
  checkout(revision, { branch } = {}) {
    const commit = this.resolve(revision) ?? fail(`pathspec '${revision}' did not match`);
    if (branch) { this.refs.set(`refs/heads/${branch}`, commit); this.head = { symbolic: `refs/heads/${branch}` }; }
    else if (this.refs.has(`refs/heads/${revision}`)) this.head = { symbolic: `refs/heads/${revision}` };
    else this.head = { detached: commit };
    if (!this.disk) {
      this.files = new Map();
      for (const [path, row] of this.world.flatten(this.world.commitInfo(commit).tree)) this.files.set(path, { mode: row.mode, bytes: this.world.object(row.oid).data });
    }
    return commit;
  }
  updateRef(name, oid) {
    if (name === "HEAD") {
      if (this.head.symbolic) this.refs.set(this.head.symbolic, oid); else this.head = { detached: oid };
    } else this.refs.set(name, oid);
  }

  // Revisions ------------------------------------------------------------------
  ref(name) {
    if (name === "HEAD") return this.head.symbolic ? this.refs.get(this.head.symbolic) ?? null : this.head.detached;
    if (name === "FETCH_HEAD") return this.fetchHead;
    for (const candidate of [name, `refs/${name}`, `refs/tags/${name}`, `refs/heads/${name}`, `refs/remotes/${name}`, `refs/remotes/${name}/HEAD`])
      if (this.refs.has(candidate)) return this.refs.get(candidate);
    if (HEX40.test(name)) return this.world.objects.has(name) ? name : null;
    if (/^[0-9a-f]{4,39}$/u.test(name)) {
      const matches = [...this.world.objects.keys()].filter(oid => oid.startsWith(name));
      return matches.length === 1 ? matches[0] : null;
    }
    return null;
  }
  peelCommit(oid) { return oid && this.world.object(oid)?.type === "commit" ? oid : null; }
  resolve(spec) {
    if (!spec) return null;
    const colon = spec.indexOf(":");
    if (colon > 0) {
      const commit = this.resolve(spec.slice(0, colon));
      const tree = commit && (this.world.object(commit).type === "tree" ? commit : this.world.commitInfo(commit)?.tree);
      if (!tree) return null;
      const path = spec.slice(colon + 1).replace(/\/$/u, "");
      if (!path) return tree;
      let current = tree;
      for (const part of path.split("/")) {
        const entry = this.world.object(current)?.type === "tree" ? this.world.treeEntries(current).find(row => row.name === part) : null;
        if (!entry) return null;
        current = entry.oid;
      }
      return current;
    }
    const match = /^(.*?)((?:\^\{[a-z]*\}|\^[0-9]*|~[0-9]*)*)$/u.exec(spec);
    let oid = this.ref(match[1]);
    for (const [operator] of match[2].matchAll(/\^\{[a-z]*\}|\^[0-9]*|~[0-9]*/gu)) {
      if (!oid) return null;
      if (operator === "^{commit}" || operator === "^{}") oid = this.peelCommit(oid);
      else if (operator === "^{tree}") oid = this.world.object(oid)?.type === "tree" ? oid : this.world.commitInfo(oid)?.tree ?? null;
      else if (operator.startsWith("^")) {
        const index = operator.length > 1 ? Number(operator.slice(1)) : 1;
        oid = index === 0 ? this.peelCommit(oid) : this.world.commitInfo(oid)?.parents[index - 1] ?? null;
      } else {
        for (let count = operator.length > 1 ? Number(operator.slice(1)) : 1; count > 0 && oid; count--) oid = this.world.commitInfo(oid)?.parents[0] ?? null;
      }
    }
    return oid;
  }
  mustResolve(spec) { return this.resolve(spec) ?? fail(`fatal: ambiguous argument '${spec}': unknown revision or path not in the working tree.`); }
  treeOf(spec) {
    const oid = this.mustResolve(spec), object = this.world.object(oid);
    return object.type === "tree" ? oid : this.world.commitInfo(oid)?.tree ?? fail(`fatal: not a tree object: ${spec}`);
  }

  // Commands -------------------------------------------------------------------
  command(args, { input }) {
    const [name, ...rest] = args;
    const handler = COMMANDS[name];
    if (!handler) fail(`fake git: unsupported command ${name}`, 129);
    return handler.call(this, rest, input);
  }
}

// Symbolic links keep their target text as the blob, as Git stores them.
const readlinkText = path => readlinkSync(path);

const splitPaths = args => {
  const index = args.indexOf("--");
  return index < 0 ? { options: args, paths: [] } : { options: args.slice(0, index), paths: args.slice(index + 1) };
};
const flagSet = options => {
  const flags = new Set();
  for (const option of options) {
    if (/^-[a-zA-Z]{2,}$/u.test(option)) for (const letter of option.slice(1)) flags.add(`-${letter}`);
    else flags.add(option);
  }
  return flags;
};
const lines = (rows, terminator = "\n") => rows.length ? rows.join(terminator) + terminator : "";
const matchesPath = (path, specs) => !specs.length || specs.some(spec => {
  if (spec === "." || spec === "") return true;
  const base = spec.replace(/\/$/u, "");
  return path === base || path.startsWith(`${base}/`);
});

function revListOrder(world, include, exclude) {
  const excluded = new Set();
  for (const oid of exclude) for (const ancestor of world.ancestors(oid)) excluded.add(ancestor);
  const included = new Set();
  for (const oid of include) for (const ancestor of world.ancestors(oid)) if (!excluded.has(ancestor)) included.add(ancestor);
  // Newest first by committer time, then a topological guarantee: children before parents.
  const ordered = [...included].sort((a, b) => world.commitInfo(b).time - world.commitInfo(a).time || (a < b ? -1 : 1));
  return ordered;
}

function treeDiff(world, oldTree, newTree) {
  const before = oldTree ? world.flatten(oldTree) : new Map(), after = world.flatten(newTree), rows = [];
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))) {
    const left = before.get(path), right = after.get(path);
    if (left && right && left.oid === right.oid && left.mode === right.mode) continue;
    const status = !left ? "A" : !right ? "D" : left.mode !== right.mode && left.oid === right.oid ? "T" : "M";
    rows.push({ path, status, oldMode: left?.mode ?? "000000", newMode: right?.mode ?? "000000", oldOid: left?.oid ?? "0".repeat(40), newOid: right?.oid ?? "0".repeat(40) });
  }
  return rows;
}

function workingChanges(repository) {
  const head = repository.headCommit();
  const committed = head ? repository.world.flatten(repository.world.commitInfo(head).tree) : new Map();
  const working = repository.worktree(), rows = [];
  for (const [path, row] of committed) {
    if (repository.ignored(path)) continue;
    const current = working.get(path);
    if (!current) rows.push(` D ${path}`);
    else if (repository.world.blob(current.bytes) !== row.oid || current.mode !== row.mode) rows.push(` M ${path}`);
  }
  for (const path of working.keys()) if (!committed.has(path) && !repository.ignored(path)) rows.push(`?? ${path}`);
  return rows.sort((a, b) => (a.slice(3) < b.slice(3) ? -1 : 1));
}

const COMMANDS = {
  "rev-parse"(args) {
    const out = [];
    let quiet = false, verify = false;
    for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      if (arg === "--verify") verify = true;
      else if (arg === "--quiet" || arg === "-q") quiet = true;
      else if (arg.startsWith("--path-format=") || arg === "--end-of-options") continue;
      else if (arg === "--show-toplevel") out.push(this.root ?? fail("fatal: this operation must be run in a work tree"));
      else if (arg === "--is-shallow-repository") out.push(String(this.shallow));
      else if (arg === "--is-bare-repository") out.push(String(this.bare));
      else if (arg === "--git-dir" || arg === "--git-common-dir" || arg === "--absolute-git-dir") out.push(this.gitDir);
      else if (arg === "--git-path") out.push(join(this.gitDir, args[++index]));
      else if (arg === "--abbrev-ref") { const next = args[++index]; out.push(next === "HEAD" && this.head.symbolic ? this.head.symbolic.replace(/^refs\/heads\//u, "") : next); }
      else if (arg === "--symbolic-full-name") { const next = args[++index]; out.push(next === "HEAD" && this.head.symbolic ? this.head.symbolic : next); }
      else {
        const oid = this.resolve(arg);
        if (!oid) {
          if (verify && quiet) return { status: 1 };
          fail(verify ? "fatal: Needed a single revision" : `fatal: ambiguous argument '${arg}': unknown revision or path not in the working tree.`);
        }
        out.push(oid);
      }
    }
    return { stdout: lines(out) };
  },
  "cat-file"(args, input) {
    if (args[0] === "--batch") {
      const chunks = [];
      for (const line of input.toString("utf8").split("\n").filter(Boolean)) {
        const oid = this.resolve(line.trim()), object = oid && this.world.object(oid);
        if (!object) { chunks.push(Buffer.from(`${line.trim()} missing\n`)); continue; }
        chunks.push(Buffer.from(`${oid} ${object.type} ${object.data.length}\n`), object.data, Buffer.from("\n"));
      }
      return { stdout: Buffer.concat(chunks) };
    }
    const [mode, spec] = args.length === 2 ? args : ["-p", args[0]];
    const oid = this.resolve(spec), object = oid && this.world.object(oid);
    if (mode === "-e") return { status: object ? 0 : 1 };
    if (!object) fail(`fatal: Not a valid object name ${spec}`);
    if (mode === "-t") return { stdout: `${object.type}\n` };
    if (mode === "-s") return { stdout: `${object.data.length}\n` };
    if (mode === "-p" || mode === object.type) return { stdout: object.data };
    fail(`fatal: git cat-file ${spec}: bad file`);
  },
  "ls-tree"(args) {
    const { options, paths: afterDash } = splitPaths(args);
    const flags = flagSet(options.filter(option => option.startsWith("-")));
    const positional = options.filter(option => !option.startsWith("-"));
    const tree = this.treeOf(positional[0]), specs = [...positional.slice(1), ...afterDash];
    const recursive = flags.has("-r"), terminator = flags.has("-z") ? "\0" : "\n", rows = [];
    const format = (path, mode, type, oid) => flags.has("--name-only") || flags.has("--name-status") ? path : `${mode} ${type} ${oid}\t${path}`;
    const visit = (treeOid, prefix) => {
      for (const entry of this.world.treeEntries(treeOid)) {
        const path = prefix + entry.name, isTree = entry.mode === "40000";
        const mode = entry.mode.padStart(6, "0"), type = isTree ? "tree" : entry.mode === "160000" ? "commit" : "blob";
        if (!specs.length) {
          if (isTree && recursive) visit(entry.oid, `${path}/`); else rows.push(format(path, mode, type, entry.oid));
          continue;
        }
        const exact = specs.some(spec => spec.replace(/\/$/u, "") === path && !(spec.endsWith("/") && isTree));
        const inside = specs.some(spec => path.startsWith(spec.replace(/\/$/u, "") + "/"));
        const above = specs.some(spec => spec.replace(/\/$/u, "").startsWith(`${path}/`) || (spec.endsWith("/") && spec.replace(/\/$/u, "") === path));
        if (isTree && (above || ((exact || inside) && recursive))) visit(entry.oid, `${path}/`);
        else if (exact || inside) rows.push(format(path, mode, type, entry.oid));
      }
    };
    visit(tree, "");
    return { stdout: lines(rows, terminator) };
  },
  show(args) {
    const spec = args.filter(arg => !arg.startsWith("-")).at(0);
    const oid = this.mustResolve(spec), object = this.world.object(oid);
    if (object.type === "blob") return { stdout: object.data };
    if (object.type === "tree") return { stdout: lines(this.world.treeEntries(oid).map(entry => entry.name + (entry.mode === "40000" ? "/" : ""))) };
    return { stdout: object.data };
  },
  "merge-base"(args) {
    if (args[0] === "--is-ancestor") {
      const older = this.mustResolve(args[1]), newer = this.mustResolve(args[2]);
      return { status: this.world.ancestors(newer).has(older) ? 0 : 1 };
    }
    const [left, right] = args.map(arg => this.mustResolve(arg));
    const common = [...this.world.ancestors(left)].filter(oid => this.world.ancestors(right).has(oid));
    const best = common.filter(oid => !common.some(other => other !== oid && this.world.ancestors(other).has(oid)));
    if (!best.length) return { status: 1 };
    return { stdout: `${best[0]}\n` };
  },
  "rev-list"(args) {
    const flags = new Set(args.filter(arg => arg.startsWith("--")));
    const include = [], exclude = [];
    for (const arg of args.filter(arg => !arg.startsWith("--"))) {
      if (arg.includes("..")) { const [from, to] = arg.split(".."); exclude.push(this.mustResolve(from || "HEAD")); include.push(this.mustResolve(to || "HEAD")); }
      else if (arg.startsWith("^")) exclude.push(this.mustResolve(arg.slice(1)));
      else include.push(this.mustResolve(arg));
    }
    let order = revListOrder(this.world, include, exclude);
    if (flags.has("--count")) return { stdout: `${order.length}\n` };
    if (flags.has("--reverse")) order = order.reverse();
    return { stdout: lines(order) };
  },
  log(args) {
    const { options, paths } = splitPaths(args);
    const format = options.find(option => option.startsWith("--format=") || option.startsWith("--pretty=format:"));
    const revisions = options.filter(option => !option.startsWith("-"));
    const order = revListOrder(this.world, revisions.length ? revisions.map(revision => this.mustResolve(revision)) : [this.mustResolve("HEAD")], []);
    const touched = order.filter(oid => {
      if (!paths.length) return true;
      const info = this.world.commitInfo(oid);
      const parents = info.parents.length ? info.parents : [null];
      return parents.some(parent => treeDiff(this.world, parent && this.world.commitInfo(parent).tree, info.tree).some(row => matchesPath(row.path, paths)));
    });
    if (format && !/%H/u.test(format)) fail("fake git: log supports only --format=%H");
    return { stdout: lines(touched) };
  },
  "diff-tree"(args) {
    const flags = new Set(args.filter(arg => arg.startsWith("-")));
    const revisions = args.filter(arg => !arg.startsWith("-"));
    if (revisions.length === 2) {
      // Two-tree form: the net difference between two commits' trees; no intermediate commit is read.
      const rows = treeDiff(this.world, this.world.commitInfo(this.mustResolve(revisions[0])).tree, this.world.commitInfo(this.mustResolve(revisions[1])).tree);
      const z = flags.has("-z");
      return { stdout: lines(rows.flatMap(row => z ? [`:${row.oldMode} ${row.newMode} ${row.oldOid} ${row.newOid} ${row.status}`, row.path]
        : [`:${row.oldMode} ${row.newMode} ${row.oldOid} ${row.newOid} ${row.status}\t${row.path}`]), z ? "\0" : "\n") };
    }
    const commit = this.mustResolve(revisions[0]), info = this.world.commitInfo(commit);
    const parents = info.parents.length === 1 || (flags.has("-m") && info.parents.length) ? info.parents : flags.has("--root") && !info.parents.length ? [null] : [];
    const terminator = flags.has("-z") ? "\0" : "\n", out = [];
    for (const parent of parents) {
      for (const row of treeDiff(this.world, parent && this.world.commitInfo(parent).tree, info.tree)) {
        if (flags.has("--name-only")) out.push(row.path);
        else if (flags.has("-z")) out.push(`:${row.oldMode} ${row.newMode} ${row.oldOid} ${row.newOid} ${row.status}`, row.path);
        else out.push(`:${row.oldMode} ${row.newMode} ${row.oldOid} ${row.newOid} ${row.status}\t${row.path}`);
      }
    }
    return { stdout: lines(out, terminator) };
  },
  diff(args) {
    const { options, paths } = splitPaths(args);
    const revisions = options.filter(option => !option.startsWith("-"));
    if (revisions.length !== 2 || !options.includes("--name-only")) fail("fake git: diff supports only --name-only <a> <b>");
    const rows = treeDiff(this.world, this.treeOf(revisions[0]), this.treeOf(revisions[1])).filter(row => matchesPath(row.path, paths));
    return { stdout: lines(rows.map(row => row.path)) };
  },
  status() { return { stdout: lines(workingChanges(this)) }; },
  "ls-files"(args) {
    const { options, paths } = splitPaths(args);
    const flags = flagSet(options);
    const head = this.headCommit();
    const committed = head ? [...this.world.flatten(this.world.commitInfo(head).tree).keys()] : [];
    const rows = new Set();
    if (flags.has("--cached") || !flags.has("--others")) for (const path of committed) rows.add(path);
    if (flags.has("--others")) for (const path of this.worktree().keys()) if (!committed.includes(path) && !this.ignored(path)) rows.add(path);
    const listed = [...rows].filter(path => matchesPath(path, [...paths, ...options.filter(option => !option.startsWith("-"))])).sort();
    return { stdout: lines(listed, flags.has("-z") ? "\0" : "\n") };
  },
  "symbolic-ref"(args) {
    const positional = args.filter(arg => !arg.startsWith("-"));
    if (positional.length === 2) { this.head = { symbolic: positional[1] }; return {}; }
    if (!this.head.symbolic) return args.includes("-q") || args.includes("--quiet") ? { status: 1 } : fail("fatal: ref HEAD is not a symbolic ref");
    return { stdout: `${this.head.symbolic}\n` };
  },
  "update-ref"(args) {
    const positional = args.filter(arg => !arg.startsWith("-"));
    if (args.includes("-d")) { this.refs.delete(positional[0]); return {}; }
    const oid = this.mustResolve(positional[1]);
    if (positional[0] === "HEAD" && args.includes("--no-deref")) this.head = { detached: oid };
    else this.updateRef(positional[0], oid);
    return {};
  },
  "for-each-ref"(args) {
    const prefixes = args.filter(arg => !arg.startsWith("-"));
    const rows = [...this.refs].filter(([name]) => !prefixes.length || prefixes.some(prefix => name.startsWith(prefix))).sort(([a], [b]) => (a < b ? -1 : 1));
    return { stdout: lines(rows.map(([name, oid]) => `${oid} commit\t${name}`)) };
  },
  config(args) {
    const positional = args.filter(arg => !arg.startsWith("-"));
    if (args.includes("--unset")) { if (!this.config.delete(positional[0])) return { status: 5 }; return {}; }
    if (args.includes("--get-all") || args.includes("--get")) {
      const values = this.config.get(positional[0]);
      if (!values?.length) return { status: 1 };
      return { stdout: lines(args.includes("--get") ? [values.at(-1)] : values) };
    }
    if (args.includes("--list") || args.includes("-l")) {
      const rows = [...this.config].flatMap(([key, values]) => values.map(value => args.includes("--name-only") ? key : `${key}=${value}`));
      return { stdout: lines(rows) };
    }
    if (args.includes("--get-regexp")) {
      const pattern = new RegExp(positional[0], "u");
      return { stdout: lines([...this.config].filter(([key]) => pattern.test(key)).flatMap(([key, values]) => values.map(value => `${key} ${value}`))) };
    }
    if (args.includes("--add")) { this.config.set(positional[0], [...(this.config.get(positional[0]) ?? []), positional[1]]); return {}; }
    if (positional.length === 2) { this.setConfig(positional[0], positional[1]); return {}; }
    if (positional.length === 1) { const value = this.configGet(positional[0]); return value === null ? { status: 1 } : { stdout: `${value}\n` }; }
    fail("fake git: unsupported config form");
  },
  replace(args) {
    if (args[0] === "-l" || !args.length) return { stdout: lines([...this.replacements.keys()]) };
    this.replacements.set(this.mustResolve(args[0]), this.mustResolve(args[1]));
    return {};
  },
  "ls-remote"(args) {
    const positional = args.filter(arg => !arg.startsWith("-"));
    const remote = this.world.remote(positional[0], this);
    const rows = [...remote.refs].filter(([name]) => positional.length < 2 || positional.slice(1).includes(name));
    return { stdout: lines(rows.map(([name, oid]) => `${oid}\t${name}`)) };
  },
  fetch(args) {
    const positional = args.filter(arg => !arg.startsWith("-"));
    const remote = this.world.remote(positional[0], this);
    for (const spec of positional.slice(1)) {
      const [source, destination] = spec.replace(/^\+/u, "").split(":");
      const oid = remote.resolve(source) ?? fail(`fatal: couldn't find remote ref ${source}`);
      if (!args.includes("--no-write-fetch-head")) this.fetchHead = oid;
      if (destination) this.refs.set(destination, oid);
    }
    // A depth-limited fetch makes the receiving repository shallow, as Git does.
    if (args.some(arg => arg === "--depth" || arg.startsWith("--depth=") || arg === "--deepen" || arg.startsWith("--deepen=") || arg.startsWith("--shallow-"))) this.shallow = true;
    return {};
  },
  push(args) {
    const lease = args.find(arg => arg.startsWith("--force-with-lease="));
    const positional = args.filter(arg => !arg.startsWith("-"));
    const remote = this.world.remote(positional[0], this);
    for (const spec of positional.slice(1)) {
      const force = spec.startsWith("+");
      const [source, named = source] = spec.replace(/^\+/u, "").split(":");
      const destination = named.startsWith("refs/") ? named : `refs/heads/${named}`;
      const oid = this.mustResolve(source), current = remote.refs.get(destination) ?? null;
      if (lease) {
        const [ref, expected] = lease.slice("--force-with-lease=".length).split(":");
        if (ref === destination && current !== expected) fail(`! [rejected] ${source} -> ${destination} (stale info)`, 1);
      } else if (!force && current && !this.world.ancestors(oid).has(current)) fail(`! [rejected] ${source} -> ${destination} (non-fast-forward)`, 1);
      remote.refs.set(destination, oid);
      // Like Git, a push to a configured remote updates its remote-tracking branch.
      if (this.configGet(`remote.${positional[0]}.url`) !== null && destination.startsWith("refs/heads/"))
        this.refs.set(`refs/remotes/${positional[0]}/${destination.slice("refs/heads/".length)}`, oid);
    }
    return {};
  },
  add() { return {}; },
  commit(args) {
    let message = "synthetic";
    for (let index = 0; index < args.length; index++) if (/^-[a-z]*m$/u.test(args[index])) message = args[++index];
    const empty = args.includes("--allow-empty");
    const head = this.headCommit();
    const tree = this.world.tree(Object.fromEntries(this.worktree()));
    if (!empty && head && this.world.commitInfo(head).tree === tree) return { status: 1, stdout: "nothing to commit, working tree clean\n" };
    this.commit({ tree, message });
    return {};
  },
};

// The fake as a separate process, for tools in other languages: the state file is the world.
// Usage: node fake-git.mjs <state.json> [git arguments...]; stdin feeds cat-file --batch.
export async function main(argv = process.argv.slice(2)) {
  const [state, ...args] = argv;
  const world = FakeGitWorld.load(state);
  const chunks = [];
  // Only commands that take standard input read it; others never wait on an inherited stdin.
  if (args.includes("--batch") || args.includes("--stdin")) for await (const chunk of process.stdin) chunks.push(chunk);
  const before = JSON.stringify(world.toJSON());
  const result = world.invoke(args, { cwd: process.cwd(), input: Buffer.concat(chunks) });
  if (JSON.stringify(world.toJSON()) !== before) world.save(state);
  process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr.endsWith("\n") ? result.stderr : `${result.stderr}\n`);
  process.exitCode = result.status;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) await main();
