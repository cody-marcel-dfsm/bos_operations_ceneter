import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { listProducts, publicPackagePath, root, stableJson, transformProductSkillGuidance } from "./package-model.mjs";
import { assertVersion, compareText, compareVersions, readSkillMetadata, skillNamePattern, sortedObject, validateRequirements } from "./skill-metadata.mjs";

const exec = promisify(execFile);
export const skillManifestFile = "skill-release-manifest.json";
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

export function safeSkillPath(value) {
  if (typeof value !== "string" || !value || /[\\\x00-\x1f\x7f]/.test(value) || value.startsWith("/") ||
      value.split("/").some(part => !part || part === "." || part === ".." || part.toLowerCase() === ".git")) throw new Error(`Unsafe skill path: ${value}`);
  return value;
}

export async function regularFiles(directory, { publishable = false } = {}) {
  const files = Object.create(null);
  async function visit(current) {
    for (const entry of (await readdir(current, { withFileTypes: true })).sort((a, b) => compareText(a.name, b.name))) {
      const path = join(current, entry.name);
      const name = safeSkillPath(relative(directory, path).split("\\").join("/"));
      const info = await lstat(path);
      if (info.isSymbolicLink()) throw new Error(`Skill tree contains a symlink: ${path}`);
      if (publishable && !publicPackagePath(path)) continue;
      if (info.isDirectory()) await visit(path);
      else if (info.isFile()) files[name] = { sha256: sha256(await readFile(path)), mode: info.mode & 0o111 ? 0o755 : 0o644 };
      else throw new Error(`Skill tree contains a nonregular entry: ${path}`);
    }
  }
  if (!(await lstat(directory)).isDirectory()) throw new Error(`Expected regular skill directory: ${directory}`);
  await visit(directory);
  assertFileInventory(files);
  return sortedObject(files);
}

export function assertFileInventory(files) {
  if (!files || typeof files !== "object" || Array.isArray(files) || Object.keys(files).length > 5000) throw new Error("Invalid skill file inventory");
  const folded = new Set();
  for (const [name, row] of Object.entries(files)) {
    safeSkillPath(name);
    const fold = name.normalize("NFC").toLowerCase();
    if (folded.has(fold)) throw new Error(`Colliding skill paths: ${name}`);
    folded.add(fold);
    if (!row || Object.keys(row).sort().join(",") !== "mode,sha256" || !/^[a-f0-9]{64}$/.test(row.sha256) || ![0o644, 0o755].includes(row.mode)) throw new Error(`Invalid skill file record: ${name}`);
  }
  for (const name of Object.keys(files)) {
    const parts = name.split("/");
    while (parts.pop()) if (folded.has(parts.join("/").normalize("NFC").toLowerCase())) throw new Error(`Overlapping skill file paths: ${name}`);
  }
}

export async function canonicalSkillRecords(base = root) {
  const records = [];
  const sourceInfo = await lstat(join(base, "source"));
  if (!sourceInfo.isDirectory() || sourceInfo.isSymbolicLink()) throw new Error("Canonical source must be a regular directory");
  async function visit(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`Skill source contains a symlink: ${child}`);
      if (entry.isDirectory() && publicPackagePath(child)) {
        try {
          const skillPath = join(child, "SKILL.md");
          const info = await lstat(skillPath);
          if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Canonical SKILL.md must be regular: ${skillPath}`);
          const text = await readFile(skillPath, "utf8");
          const metadata = readSkillMetadata(text, join(child, "SKILL.md"));
          records.push({ ...metadata, text, sourcePath: child, path: relative(base, child).split("\\").join("/"), files: await regularFiles(child, { publishable: true }) });
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          await visit(child);
        }
      }
    }
  }
  await visit(join(base, "source"));
  records.sort((a, b) => compareText(a.name, b.name));
  if (new Set(records.map(row => row.name)).size !== records.length) throw new Error("Duplicate canonical skill name");
  return records;
}

export async function buildSkillManifest(base = root) {
  const repository = JSON.parse(await readFile(join(base, "package.json"), "utf8"));
  assertVersion(repository.version);
  const products = (await listProducts(base)).map(row => row.manifest).filter(row => row.release_status !== "disabled");
  const records = await canonicalSkillRecords(base);
  const skills = {};
  for (const skill of records) {
    const effective = {};
    for (const product of products.filter(row => row.includes.includes(skill.path.slice("source/".length)))) {
      effective[product.name] = sha256(transformProductSkillGuidance(product, skill.name, skill.text));
    }
    skills[skill.name] = { version: skill.version, requires: skill.requires, path: skill.path, files: skill.files, effective: sortedObject(effective) };
  }
  const manifest = { package: repository.name, release: repository.version, skills };
  validateSkillManifest(manifest);
  return manifest;
}

export function validateSkillManifest(manifest) {
  if (!manifest || Object.keys(manifest).sort().join(",") !== "package,release,skills" || !skillNamePattern.test(manifest.package ?? "")) throw new Error("Invalid skill release manifest");
  assertVersion(manifest.release);
  if (!manifest.skills || typeof manifest.skills !== "object" || Array.isArray(manifest.skills) || !Object.keys(manifest.skills).length || Object.keys(manifest.skills).length > 500) throw new Error("Invalid release skill catalog");
  const paths = [];
  for (const [name, row] of Object.entries(manifest.skills)) {
    if (!skillNamePattern.test(name) || !row || Object.keys(row).sort().join(",") !== "effective,files,path,requires,version") throw new Error(`Invalid released skill: ${name}`);
    assertVersion(row.version); validateRequirements(row.requires); safeSkillPath(row.path);
    if (!row.path.startsWith("source/")) throw new Error(`Skill source path must be under source/: ${name}`);
    if (Object.hasOwn(row.requires, name)) throw new Error(`Self requirement: ${name}`);
    assertFileInventory(row.files);
    if (!Object.hasOwn(row.files, "SKILL.md")) throw new Error(`Missing SKILL.md: ${name}`);
    if (!row.effective || typeof row.effective !== "object" || Array.isArray(row.effective) || Object.entries(row.effective).some(([key, hash]) => !skillNamePattern.test(key) || !/^[a-f0-9]{64}$/.test(hash))) throw new Error(`Invalid effective guidance hashes: ${name}`);
    paths.push(row.path);
    for (const [dependency, version] of Object.entries(row.requires)) if (manifest.skills[dependency]?.version !== version) throw new Error(`${name} requires unavailable exact skill ${dependency}@${version}`);
  }
  const pathSet = new Set(paths);
  if (pathSet.size !== paths.length) throw new Error("Overlapping canonical skill paths");
  for (const path of paths) {
    const parts = path.split("/");
    while (parts.pop()) if (pathSet.has(parts.join("/"))) throw new Error("Overlapping canonical skill paths");
  }
  return manifest;
}

// Owner direction, 2026-11-17: Ada's published 1.0.0-1.0.6 labels were wrong and
// Ada restarts at 0.0.6. A retired label sets no floor for a restarted version below
// the retired range; later versions must increase again, and retired labels stay unusable.
// The importer honors a restart only for this repository's canonical source and package.
const canonicalRestartSource = Object.freeze({
  repository: "https://github.com/cody-marcel-dfsm/bos_operations_ceneter.git", package: "bos-operations-center"
});

// Owner direction, Cody, 2026-12-05 and 2026-12-09: every code line, owned skill metadata
// included, stays on 0.0.x. The one-time 2026-12-10 restart retires each listed skill's
// 1.0.0 through its last 1.0.N label (the canonical version at base cf459d92) and restarts
// it at 0.0.N; afterwards only the last component advances.
export const retiredSkillLineLabels = Object.freeze({
  "agent-call-operations": "1.0.36",
  "authentication-context-integrity": "1.0.16",
  "bos-app-discovery": "1.0.19",
  "bos-cache-maintenance": "1.0.16",
  "bos-customer-initialization": "1.0.23",
  "bos-external-dependency-adapter": "1.0.16",
  "bos-google-review-outreach": "1.0.36",
  "bos-guided-support": "1.0.18",
  "bos-mcp-client": "1.0.16",
  "bos-plugin-console": "1.0.36",
  "bos-plugin-settings": "1.0.36",
  "bos-plugin-settings-initialization": "1.0.36",
  "bos-visual-output": "1.0.17",
  "bos-workflow-orchestrator": "1.0.24",
  "build-sotu": "1.0.1",
  "camp-capacity-planning": "1.0.36",
  "campaign-offer-marketing-sales": "1.0.16",
  "collision-call-audit-email": "1.0.16",
  "collision-repair-proposal-builder": "1.0.16",
  "corporate-counsel": "1.0.16",
  "education-center-class-operations": "1.0.36",
  "education-center-customer-initialization": "1.0.16",
  "education-center-director-daily-planner": "1.0.36",
  "education-center-instructor-operations": "1.0.36",
  "education-center-invoice-operations": "1.0.36",
  "education-center-paid-attribution-operations": "1.0.36",
  "education-center-parent-communications": "1.0.36",
  "education-center-service-routing": "1.0.36",
  "education-center-student-operations": "1.0.36",
  "education-center-trial-reconciliation": "1.0.36",
  "email-account-routing": "1.0.16",
  "feedback-next": "1.0.2",
  "implementation": "1.0.18",
  "landing-page-copywriting": "1.0.16",
  "local-school-market-research": "1.0.36",
  "manage-customer-extension": "1.0.36",
  "marketing-analysis": "1.0.16",
  "meta-ads-conversion-optimization": "1.0.16",
  "openai-plugin-publishing": "1.0.16",
  "partnership-proposal-builder": "1.0.36",
  "planning": "1.0.16",
  "po-go-boundary-enforcement": "1.0.16",
  "review": "1.0.16",
  "sendgrid-campaign-operations": "1.0.36",
  "sendgrid-campaigns": "1.0.16",
  "seo-improvement-loop": "1.0.16",
  "submit-feedback": "1.0.36",
  "video-ad-briefing": "1.0.0",
  "video-ad-drive-delivery": "1.0.16",
  "video-ad-generation": "1.0.17"
});

const lineRestart = retiredThrough => Object.freeze({
  retiredFrom: "1.0.0", retiredThrough, restart: `0.0.${retiredThrough.split(".")[2]}`, ...canonicalRestartSource
});

export const skillVersionRestarts = Object.freeze({
  ada: Object.freeze({ retiredFrom: "1.0.0", retiredThrough: "1.0.6", restart: "0.0.6", ...canonicalRestartSource }),
  ...Object.fromEntries(Object.entries(retiredSkillLineLabels).map(([name, label]) => [name, lineRestart(label)]))
});

// True when a skill's current version lies in its retired range and the restart applies.
export function restartTarget(name, version) {
  const restart = skillVersionRestarts[name];
  return restart && compareVersions(version, restart.retiredFrom) >= 0 && compareVersions(version, restart.retiredThrough) <= 0
    ? restart.restart : null;
}

function normalizedRepository(value) {
  try { return new URL(value).href; } catch { return null; }
}

// True only when both the earlier and the new import come from the restart's canonical source and package.
export function restartFromCanonicalSource(name, { repository, previousRepository, packageName, previousPackage }) {
  const restart = skillVersionRestarts[name];
  if (!restart) return false;
  const canonical = normalizedRepository(restart.repository);
  return normalizedRepository(repository) === canonical && normalizedRepository(previousRepository) === canonical &&
    packageName === restart.package && previousPackage === restart.package;
}

// Shared by the release history guard and the skill importer's version floors.
export function restartedBelowRetiredVersion(name, version, previousVersion) {
  const restart = skillVersionRestarts[name];
  return Boolean(restart) &&
    compareVersions(previousVersion, restart.retiredFrom) >= 0 && compareVersions(previousVersion, restart.retiredThrough) <= 0 &&
    compareVersions(version, restart.restart) >= 0 && compareVersions(version, restart.retiredFrom) < 0;
}

// True when a restarted lineage (at or above the restart, below the retired range) would move
// back onto a retired label. The importer knows only its previous receipt, so it refuses this.
export function retiredAfterRestart(name, version, previousVersion) {
  const restart = skillVersionRestarts[name];
  return Boolean(restart) &&
    compareVersions(previousVersion, restart.restart) >= 0 && compareVersions(previousVersion, restart.retiredFrom) < 0 &&
    compareVersions(version, restart.retiredFrom) >= 0 && compareVersions(version, restart.retiredThrough) <= 0;
}

export function assertSkillVersionTransition(current, previous) {
  if (!previous) return;
  validateSkillManifest(previous);
  for (const [name, row] of Object.entries(current.skills)) {
    const old = previous.skills[name];
    if (!old) continue;
    // A restarted lineage never moves back onto a retired label.
    if (retiredAfterRestart(name, row.version, old.version)) throw new Error(`${name}: retired skill label ${row.version} cannot follow restarted ${old.version}`);
    if (restartedBelowRetiredVersion(name, row.version, old.version)) continue;
    const order = compareVersions(row.version, old.version);
    const changed = stableJson(row.files) !== stableJson(old.files) || stableJson(row.requires) !== stableJson(old.requires) ||
      Object.keys(old.effective).some(product => row.effective[product] !== undefined && row.effective[product] !== old.effective[product]);
    if (order < 0 || (changed && order === 0)) throw new Error(`${name}: released skill ${old.version} requires a strictly newer version for changed content or guidance`);
  }
}

// Check live changes and committed CI candidates against every earlier identity.
// A removed skill or product variant retains its historical version floor and
// fingerprint when it returns, even after multiple intervening catalogs.
// `git` is the Git runner (promisified execFile by default; tests inject a fake).
export async function checkSkillReleaseHistory(manifest, base = root, { git = exec } = {}) {
  const shallow = await git("git", ["rev-parse", "--is-shallow-repository"], { cwd: base, encoding: "utf8" });
  if (shallow.stdout.trim() !== "false") throw new Error("Skill version verification requires complete Git history");
  const { stdout } = await git("git", ["log", "--format=%H", "HEAD", "--", skillManifestFile], { cwd: base, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  for (const commit of stdout.trim().split("\n").filter(Boolean)) {
    const { stdout: bytes } = await git("git", ["show", `${commit}:${skillManifestFile}`], { cwd: base, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (bytes !== stableJson(manifest)) assertSkillVersionTransition(manifest, JSON.parse(bytes));
  }
}
