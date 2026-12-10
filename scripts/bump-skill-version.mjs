import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { nextVersion } from "./bump-release-version.mjs";
import { listProducts, root, transformProductSkillGuidance } from "./lib/package-model.mjs";
import { canonicalSkillRecords, restartTarget } from "./lib/skill-release.mjs";
import { readSkillMetadata, writeSkillMetadata } from "./lib/skill-metadata.mjs";

// Each skill's dependencies, including those its generated product guidance pins.
async function skillGraph(base) {
  const skills = await canonicalSkillRecords(base);
  const products = (await listProducts(base)).map(row => row.manifest).filter(row => row.release_status !== "disabled");
  const dependencies = new Map(skills.map(row => [row.name, new Set(Object.keys(row.requires))]));
  for (const row of skills) for (const product of products.filter(product => product.includes.includes(row.path.slice("source/".length)))) {
    for (const dependency of Object.keys(readSkillMetadata(transformProductSkillGuidance(product, row.name, row.text)).requires)) dependencies.get(row.name).add(dependency);
  }
  return { skills, dependencies };
}

// Every skill that depends, directly or transitively, on one of the given skills.
function reverseDependents(skills, dependencies, changed) {
  const affected = new Set();
  let grew;
  do {
    grew = false;
    for (const row of skills) if (!affected.has(row.name) && [...dependencies.get(row.name)].some(dependency => changed.has(dependency) || affected.has(dependency))) { affected.add(row.name); grew = true; }
  } while (grew);
  return affected;
}

async function writeVersions(skills, versions) {
  const edits = [];
  for (const row of skills) {
    const requires = Object.fromEntries(Object.entries(row.requires).map(([dependency, version]) => [dependency, versions[dependency] ?? version]));
    if (!versions[row.name] && JSON.stringify(requires) === JSON.stringify(row.requires)) continue;
    const path = join(row.sourcePath, "SKILL.md");
    edits.push([path, writeSkillMetadata(await readFile(path, "utf8"), { version: versions[row.name] ?? row.version, requires })]);
  }
  for (const [path, bytes] of edits) await writeFile(path, bytes);
}

// A skill release advances only the last component of the skill and of every reverse dependent.
export async function bumpSkillVersion(name, base = root) {
  const { skills, dependencies } = await skillGraph(base);
  if (!skills.some(row => row.name === name)) throw new Error(`Unknown canonical skill: ${name}`);
  const affected = new Set([name, ...reverseDependents(skills, dependencies, new Set([name]))]);
  const versions = Object.fromEntries(skills.filter(row => affected.has(row.name)).map(row => [row.name, nextVersion(row.version)]));
  await writeVersions(skills, versions);
  return versions;
}

// The 2026-12-10 restart: every skill inside its retired 1.0.x range moves to its 0.0.N
// restart, every pin follows its dependency's final version, and each other skill whose
// pins or generated guidance thereby change advances its last component once.
// A second run finds no retired label and changes nothing.
export async function restartSkillVersions(base = root) {
  const { skills, dependencies } = await skillGraph(base);
  const restarted = Object.fromEntries(skills.map(row => [row.name, restartTarget(row.name, row.version)]).filter(([, version]) => version));
  const advanced = [...reverseDependents(skills, dependencies, new Set(Object.keys(restarted)))].filter(name => !restarted[name]);
  const versions = { ...restarted, ...Object.fromEntries(skills.filter(row => advanced.includes(row.name)).map(row => [row.name, nextVersion(row.version)])) };
  await writeVersions(skills, versions);
  return versions;
}

// The skill:version command: exactly one skill name, or --restart; no increment choice.
export async function skillVersionCommand(args, base = root) {
  if (args.length !== 1) throw new Error("npm run skill:version takes exactly one skill name; it advances only the last version component.");
  return args[0] === "--restart" ? restartSkillVersions(base) : bumpSkillVersion(args[0], base);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try { console.log(JSON.stringify(await skillVersionCommand(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
