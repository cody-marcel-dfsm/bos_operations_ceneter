import { readFile, readdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const semverPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// Versioning is deterministic code: a release advances only the last component.
export function nextVersion(current) {
  const match = typeof current === "string" ? current.match(semverPattern) : null;
  if (!match) throw new Error(`Invalid current release version: ${current}`);
  const [, major, minor, patch] = match;
  return `${major}.${minor}.${Number(patch) + 1}`;
}

// True when candidate keeps published's first two components and has a greater last one.
export function advancesLastComponent(published, candidate) {
  const before = typeof published === "string" ? published.match(semverPattern) : null;
  const after = typeof candidate === "string" ? candidate.match(semverPattern) : null;
  if (!before || !after) return false;
  return before[1] === after[1] && before[2] === after[2] && Number(after[3]) > Number(before[3]);
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

function replaceExactly(content, currentText, replacement, path) {
  const matches = content.split(currentText).length - 1;
  if (matches !== 1) {
    throw new Error(`${path}: expected exactly one release marker, found ${matches}`);
  }
  return content.replace(currentText, replacement);
}

function replacePatternExactly(content, pattern, replacement, path) {
  const matches = [...content.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error(`${path}: expected exactly one release marker, found ${matches.length}`);
  }
  return content.replace(pattern, replacement);
}

export async function bumpReleaseVersion({ root = scriptRoot } = {}) {
  const packagePath = join(root, "package.json");
  const packageManifestPath = join(root, "package-manifest.json");
  const repositoryPackage = await readJson(packagePath);
  const packageManifest = await readJson(packageManifestPath);
  const current = repositoryPackage.version;
  const next = nextVersion(current);

  if (packageManifest.version !== current) {
    throw new Error(`package-manifest.json version ${packageManifest.version} does not match ${current}`);
  }

  const productRoot = join(root, "products");
  const productNames = (await readdir(productRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const activeProducts = [];
  for (const name of productNames) {
    const path = join(productRoot, name, "product.json");
    const product = await readJson(path);
    if (product.release_status !== "active") continue;
    if (product.version !== current) {
      throw new Error(`${path} version ${product.version} does not match ${current}`);
    }
    activeProducts.push({ path, product });
  }
  if (!activeProducts.length) throw new Error("No active products found");

  const readmePath = join(root, "README.md");
  const licensingPath = join(root, "Vault", "docs", "bos-product-licensing-user-experience.md");
  const marketplacePath = join(root, "Vault", "docs", "marketplace-submission-assets.md");
  const readme = await readFile(readmePath, "utf8");
  // Private maintainer notes are not inputs to a public package release.
  // Keep existing notes current, but never create them in a clean checkout.
  const privateEdits = [];
  for (const [path, label] of [
    [licensingPath, "Current BOS Operations Center release"],
    [marketplacePath, "Current BOS marketplace package release"]
  ]) {
    let content;
    try { content = await readFile(path, "utf8"); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    privateEdits.push([path, replaceExactly(content,
      `${label}: \`${current}\`.`, `${label}: \`${next}\`.`, path)]);
  }

  const nextReadme = replacePatternExactly(
    readme,
    new RegExp(
      "Current source package release: `" +
        current.replaceAll(".", "\\.") +
        "`\\. If `[^`]+` is installed,",
      "g"
    ),
    `Current source package release: \`${next}\`. If \`${current}\` is installed,`,
    readmePath
  );
  const lockPath = join(root, "package-lock.json");
  let lock;
  try { lock = await readJson(lockPath); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (lock) {
    if (lock.version !== current || lock.packages?.[""]?.version !== current) {
      throw new Error("package-lock.json version does not match the current release");
    }
    lock.version = next;
    lock.packages[""].version = next;
  }
  // The skill release manifest names the package release it ships with (tools/release.py checks it).
  const skillManifestPath = join(root, "skill-release-manifest.json");
  let skillManifest;
  try { skillManifest = await readJson(skillManifestPath); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (skillManifest) {
    if (skillManifest.release !== current) {
      throw new Error(`skill-release-manifest.json release ${skillManifest.release} does not match ${current}`);
    }
    skillManifest.release = next;
  }
  repositoryPackage.version = next;
  packageManifest.version = next;
  await Promise.all([
    writeJson(packagePath, repositoryPackage),
    ...(lock ? [writeJson(lockPath, lock)] : []),
    writeJson(packageManifestPath, packageManifest),
    ...(skillManifest ? [writeJson(skillManifestPath, skillManifest)] : []),
    ...activeProducts.map(({ path, product }) => {
      product.version = next;
      return writeJson(path, product);
    }),
    writeFile(readmePath, nextReadme),
    ...privateEdits.map(([path, content]) => writeFile(path, content))
  ]);

  return { previous: current, version: next, activeProducts: activeProducts.map(({ product }) => product.name) };
}

// Where canonical main stands against origin/main, read by the release tool.
export function releaseStatus(root) {
  return JSON.parse(execFileSync("python3", ["tools/release.py", "status"], { cwd: root, encoding: "utf8" }));
}

// npm run version:next. The status reader and Git runner (execFileSync's shape for "git") are
// injectable so tests drive this without a second repository; callers use the defaults.
export async function versionNext({ root = scriptRoot, args = [], status = releaseStatus, runGit = execFileSync } = {}) {
  if (args.length) throw new Error("npm run version:next takes no arguments; it advances only the last version component.");
  const selected = status(root);
  if (["INTEGRATE", "BASELINE_UNAVAILABLE"].includes(selected.state)) throw new Error(selected.reason);
  if (["NO_CHANGES", "DELIVER"].includes(selected.state)) return selected.state;
  const published = JSON.parse(runGit("git", ["show", "refs/remotes/origin/main:package.json"],
    { cwd: root, encoding: "utf8" }));
  const current = await readJson(join(root, "package.json"));
  if (published.version !== current.version) {
    if (!advancesLastComponent(published.version, current.version)) {
      throw new Error(`Prepared release ${current.version} must advance only the last component of published ${published.version}`);
    }
    const canonical = await readJson(join(root, "package-manifest.json"));
    if (canonical.version !== current.version) throw new Error("Prepared canonical release versions are inconsistent");
    const names = await readdir(join(root, "products"));
    for (const name of names) {
      const product = await readJson(join(root, "products", name, "product.json"));
      if (product.release_status === "active" && product.version !== current.version) {
        throw new Error("Prepared active product release versions are inconsistent");
      }
    }
    // A prepared version whose release branch already exists on origin was handed to CI (and
    // failed, or was published elsewhere); release refs are never reused, so the fix-forward
    // advances the last component again from it.
    const taken = runGit("git", ["ls-remote", "origin", `refs/heads/release/${current.version}`], { cwd: root, encoding: "utf8" }).trim();
    if (!taken) return `Release ${current.version} is already prepared.`;
  }
  const result = await bumpReleaseVersion({ root });
  return `Bumped release ${result.previous} -> ${result.version} for ${result.activeProducts.join(", ")}.`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) {
    console.error("npm run version:next takes no arguments; it advances only the last version component.");
    process.exit(1);
  }
  console.log(await versionNext());
}
