import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { advancesLastComponent, bumpReleaseVersion, nextVersion } from "../scripts/bump-release-version.mjs";
import { temporaryDirectory } from "./helpers/temporary-directory.mjs";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

async function pathExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

test("release versions advance only the last component, with no increment choice", () => {
  assert.equal(nextVersion.length, 1);
  assert.equal(nextVersion("0.0.245"), "0.0.246");
  assert.equal(nextVersion("0.4.27"), "0.4.28");
  assert.equal(nextVersion("1.0.9"), "1.0.10");
  for (const choice of ["patch", "minor", "major", "0.6.0", "1.0.0"]) assert.equal(nextVersion("0.0.245", choice), "0.0.246");
  for (const invalid of ["0.0", "v0.0.1", "0.0.01", "", undefined]) assert.throws(() => nextVersion(invalid), /Invalid current release version/);
  assert.equal(advancesLastComponent("0.0.245", "0.0.246"), true);
  assert.equal(advancesLastComponent("0.0.245", "0.0.250"), true);
  for (const candidate of ["0.0.245", "0.0.244", "0.1.0", "1.0.0", "0.1.246", "x"]) {
    assert.equal(advancesLastComponent("0.0.245", candidate), false, candidate);
  }
});

test("the release bump CLI takes no arguments and refuses every increment choice before any change", async t => {
  const root = await temporaryDirectory(t, "bos-release-arguments-");
  await mkdir(join(root, "scripts"));
  await writeFile(join(root, "scripts/bump-release-version.mjs"), await readFile(join(repositoryRoot, "scripts/bump-release-version.mjs")));
  await writeJson(join(root, "package.json"), { type: "module", version: "0.0.245" });
  const original = await readFile(join(root, "package.json"), "utf8");
  for (const args of [["patch"], ["minor"], ["major"], ["0.1.0"], ["1.0.0"], ["--release-line", "client-zero-minor-line"]]) {
    assert.throws(() => execFileSync(process.execPath, ["scripts/bump-release-version.mjs", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" }),
      /takes no arguments; it advances only the last version component/, args.join(" "));
  }
  assert.equal(await readFile(join(root, "package.json"), "utf8"), original);
});

test("no executable script or tool increments a public API contract version", async () => {
  const files = execFileSync("git", ["ls-files", "scripts", "tools"], { cwd: repositoryRoot, encoding: "utf8" })
    .split("\n").filter(path => /\.(mjs|js|cjs|py|sh)$/.test(path));
  assert.ok(files.includes("scripts/bump-release-version.mjs") && files.includes("tools/release.py"));
  for (const path of files) {
    const text = await readFile(join(repositoryRoot, path), "utf8");
    assert.doesNotMatch(text, /(api|schema|contract)[_-]?version\s*(\+\+|\+=|=[^\n;]*version\)?\s*\+\s*1\b)/i, path);
    assert.doesNotMatch(text, /\/api\/v\$\{|\/v\$\{[^}]*\+/, path);
  }
  // The pattern catches a version increment and leaves argument parsing alone.
  const increments = /(api|schema|contract)[_-]?version\s*(\+\+|\+=|=[^\n;]*version\)?\s*\+\s*1\b)/i;
  for (const sample of ["apiVersion++", "contract_version += 1", "schemaVersion = Number(schemaVersion) + 1"]) assert.match(sample, increments, sample);
  assert.doesNotMatch("externalContractVersion = args[++index];", increments);
  // The discovery contract keeps its declared API version.
  const contract = await readFile(join(repositoryRoot, "source/platform/bos-app-discovery/references/discovery-contract.md"), "utf8");
  assert.match(contract, /`lead-director-journey-registration\/v1` API/);
  assert.match(contract, /exact `\/api\/v1\/` registration route/);
});

test("unchanged delivered checkout runs no release build and creates no version", async t => {
  const root = await temporaryDirectory(t, "bos-release-no-changes-");
  await mkdir(join(root, "scripts"));
  await mkdir(join(root, "tools"));
  await writeFile(join(root, ".gitignore"), "__pycache__/\n");
  const nativeModules = (await readdir(join(repositoryRoot, "tools")))
    .filter((name) => name.endsWith(".py")).map((name) => `tools/${name}`);
  for (const path of ["scripts/bump-release-version.mjs", "scripts/release.mjs", ...nativeModules]) {
    await writeFile(join(root, path), await readFile(join(repositoryRoot, path)));
  }
  await writeJson(join(root, "package.json"), { type: "module", version: "0.4.27", scripts: {
    release: "node scripts/release.mjs",
    "release:check": "node -e \"require('fs').writeFileSync('unexpected-build', 'ran')\""
  } });
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q");
  git("config", "user.name", "Synthetic Release");
  git("config", "user.email", "release@example.invalid");
  git("add", ".");
  git("commit", "-qm", "already published");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const original = await readFile(join(root, "package.json"), "utf8");
  assert.match(execFileSync("node", ["scripts/bump-release-version.mjs"], { cwd: root, encoding: "utf8" }), /NO_CHANGES/);
  assert.match(execFileSync("npm", ["run", "release"], { cwd: root, encoding: "utf8" }), /NO_CHANGES/);
  assert.equal(await readFile(join(root, "package.json"), "utf8"), original);
  assert.equal(await pathExists(join(root, "unexpected-build")), false);
  assert.equal(git("status", "--porcelain=v1", "--untracked-files=all"), "");
  git("update-ref", "-d", "refs/remotes/origin/main");
  for (const command of [["node", ["scripts/bump-release-version.mjs"]], ["npm", ["run", "release"]]]) {
    assert.throws(() => execFileSync(command[0], command[1], { cwd: root, encoding: "utf8", stdio: "pipe" }),
      /baseline UNAVAILABLE/);
  }
  assert.equal(await readFile(join(root, "package.json"), "utf8"), original);
  assert.equal(await pathExists(join(root, "unexpected-build")), false);
});

test("real repository contains every release-required version and documentation marker", async () => {
  const repositoryPackage = JSON.parse(
    await readFile(join(repositoryRoot, "package.json"), "utf8")
  );
  const packageManifest = JSON.parse(
    await readFile(join(repositoryRoot, "package-manifest.json"), "utf8")
  );
  const current = repositoryPackage.version;

  assert.equal(packageManifest.version, current, "package manifest must match the repository release");

  const productRoot = join(repositoryRoot, "products");
  const productNames = await readdir(productRoot);
  for (const name of productNames) {
    const product = JSON.parse(
      await readFile(join(productRoot, name, "product.json"), "utf8")
    );
    if (product.release_status === "active") {
      assert.equal(product.version, current, `${name} must match the repository release`);
    }
  }

  const requiredMarkers = [
    {
      path: join(repositoryRoot, "README.md"),
      marker: `Current source package release: \`${current}\`. If \``
    }
  ];
  if (await pathExists(join(repositoryRoot, "Vault", "docs"))) {
    requiredMarkers.push(
      {
        path: join(repositoryRoot, "Vault", "docs", "bos-product-licensing-user-experience.md"),
        marker: `Current BOS Operations Center release: \`${current}\`.`
      },
      {
        path: join(repositoryRoot, "Vault", "docs", "marketplace-submission-assets.md"),
        marker: `Current BOS marketplace package release: \`${current}\`.`
      }
    );
  }

  for (const { path, marker } of requiredMarkers) {
    if (path !== join(repositoryRoot, "README.md") && !await pathExists(path)) continue;
    const content = await readFile(path, "utf8");
    const matches = content.split(marker).length - 1;
    assert.equal(matches, 1, `${path} must contain exactly one required release marker`);
  }
});

test("release bump updates canonical active versions and current-release documentation", async t => {
  const root = await temporaryDirectory(t, "bos-release-version-");
  await mkdir(join(root, "products", "bos"), { recursive: true });
  await mkdir(join(root, "products", "education-center"), { recursive: true });
  await mkdir(join(root, "products", "video-ads"), { recursive: true });
  await mkdir(join(root, "Vault", "docs"), { recursive: true });
  await writeJson(join(root, "package.json"), { name: "bos", version: "0.4.27" });
  await writeJson(join(root, "package-lock.json"), { version: "0.4.27", packages: { "": { version: "0.4.27" }, "node_modules/example": { version: "1.0.0" } } });
  await writeJson(join(root, "package-manifest.json"), { version: "0.4.27" });
  await writeJson(join(root, "products", "bos", "product.json"), {
    name: "bos", version: "0.4.27", release_status: "active"
  });
  await writeJson(join(root, "products", "education-center", "product.json"), {
    name: "education-center", version: "0.4.27", release_status: "active"
  });
  await writeJson(join(root, "products", "video-ads", "product.json"), {
    name: "video-ads", version: "0.1.3", release_status: "disabled"
  });
  await writeFile(
    join(root, "README.md"),
    "Current source package release: `0.4.27`. If `0.4.26` is installed,\nupgrade.\n"
  );
  await writeFile(
    join(root, "Vault", "docs", "bos-product-licensing-user-experience.md"),
    "Current BOS Operations Center release: `0.4.27`.\n"
  );
  await writeFile(
    join(root, "Vault", "docs", "marketplace-submission-assets.md"),
    "Current BOS marketplace package release: `0.4.27`.\n"
  );

  const result = await bumpReleaseVersion({ root });

  assert.deepEqual(result, {
    previous: "0.4.27",
    version: "0.4.28",
    activeProducts: ["bos", "education-center"]
  });
  assert.equal(JSON.parse(await readFile(join(root, "package.json"))).version, "0.4.28");
  const lock = JSON.parse(await readFile(join(root, "package-lock.json")));
  assert.equal(lock.version, "0.4.28");
  assert.equal(lock.packages[""].version, "0.4.28");
  assert.equal(lock.packages["node_modules/example"].version, "1.0.0");
  assert.equal(
    JSON.parse(await readFile(join(root, "products", "education-center", "product.json"))).version,
    "0.4.28"
  );
  assert.equal(
    JSON.parse(await readFile(join(root, "products", "video-ads", "product.json"))).version,
    "0.1.3"
  );
  assert.match(await readFile(join(root, "README.md"), "utf8"), /release: `0\.4\.28`\. If `0\.4\.27`/);
  assert.match(
    await readFile(join(root, "Vault", "docs", "bos-product-licensing-user-experience.md"), "utf8"),
    /Current BOS Operations Center release: `0\.4\.28`\./
  );
  assert.match(
    await readFile(join(root, "Vault", "docs", "marketplace-submission-assets.md"), "utf8"),
    /Current BOS marketplace package release: `0\.4\.28`\./
  );
});

test("an already-prepared release must advance only the last component of published main", async t => {
  const root = await temporaryDirectory(t, "bos-release-prepared-");
  for (const name of ["scripts", "tools", "products/bos", "products/education-center", "source/component"]) {
    await mkdir(join(root, name), { recursive: true });
  }
  for (const name of (await readdir(join(repositoryRoot, "tools"))).filter(name => name.endsWith(".py"))) {
    await writeFile(join(root, "tools", name), await readFile(join(repositoryRoot, "tools", name)));
  }
  await writeFile(join(root, "scripts/bump-release-version.mjs"), await readFile(join(repositoryRoot, "scripts/bump-release-version.mjs")));
  await writeFile(join(root, ".gitignore"), "__pycache__/\n");
  const setVersion = async version => {
    await writeJson(join(root, "package.json"), { name: "bos-operations-center", version });
    await writeJson(join(root, "package-lock.json"), { version, packages: { "": { version } } });
    await writeJson(join(root, "package-manifest.json"), { package: "bos-operations-center", version });
    for (const name of ["bos", "education-center"]) {
      await writeJson(join(root, "products", name, "product.json"), { name, version, release_status: "active" });
    }
  };
  await setVersion("0.0.211");
  await writeFile(join(root, "README.md"), "Current source package release: `0.0.211`. If `0.0.210` is installed,\nupgrade.\n");
  const component = '---\nname: component\ndescription: Synthetic independently versioned component.\nmetadata:\n  version: "1.0.9"\n  requires: "{}"\n---\n';
  await writeFile(join(root, "source/component/SKILL.md"), component);
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q");
  git("config", "user.name", "Synthetic Release");
  git("config", "user.email", "release@example.invalid");
  git("add", ".");
  git("commit", "-qm", "published");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  await writeFile(join(root, "source/component/SKILL.md"), component + "Changed.\n");
  git("commit", "-qam", "unpublished change");
  const bump = () => execFileSync(process.execPath, ["scripts/bump-release-version.mjs"], { cwd: root, encoding: "utf8", stdio: "pipe" });
  assert.match(bump(), /Bumped release 0\.0\.211 -> 0\.0\.212/);
  assert.match(await readFile(join(root, "README.md"), "utf8"), /release: `0\.0\.212`\. If `0\.0\.211`/);
  assert.match(bump(), /Release 0\.0\.212 is already prepared/);
  assert.equal(JSON.parse(await readFile(join(root, "package.json"), "utf8")).version, "0.0.212");
  for (const args of [["patch"], ["minor"], ["--release-line", "any"]]) {
    assert.throws(() => execFileSync(process.execPath, ["scripts/bump-release-version.mjs", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" }), /takes no arguments/);
  }
  assert.equal(JSON.parse(await readFile(join(root, "package.json"), "utf8")).version, "0.0.212");
  // A prepared version that changes another component cannot pass as prepared.
  for (const version of ["0.1.0", "1.0.0", "0.1.212"]) {
    await setVersion(version);
    assert.throws(bump, /must advance only the last component of published 0\.0\.211/, version);
  }
  assert.equal(await readFile(join(root, "source/component/SKILL.md"), "utf8"), component + "Changed.\n");
});

for (const present of [[], ["licensing"], ["marketplace"]]) {
  test(`release bump works without private maintainer documents (${present.join(",") || "none"})`, async t => {
    const root = await temporaryDirectory(t, "bos-public-release-");
    await mkdir(join(root, "products/bos"), { recursive: true });
    await mkdir(join(root, "Vault/docs"), { recursive: true });
    await writeJson(join(root, "package.json"), { version: "1.2.3" });
    await writeJson(join(root, "package-manifest.json"), { version: "1.2.3" });
    await writeJson(join(root, "products/bos/product.json"), { name: "bos", version: "1.2.3", release_status: "active" });
    await writeFile(join(root, "README.md"), "Current source package release: `1.2.3`. If `1.2.2` is installed,");
    const docs = {
      licensing: ["bos-product-licensing-user-experience.md", "Current BOS Operations Center release: `1.2.3`."],
      marketplace: ["marketplace-submission-assets.md", "Current BOS marketplace package release: `1.2.3`."]
    };
    for (const name of present) await writeFile(join(root, "Vault/docs", docs[name][0]), docs[name][1]);
    assert.equal((await bumpReleaseVersion({ root })).version, "1.2.4");
    assert.equal(JSON.parse(await readFile(join(root, "package.json"))).version, "1.2.4");
    for (const [name, [file]] of Object.entries(docs)) {
      const path = join(root, "Vault/docs", file);
      if (present.includes(name)) assert.match(await readFile(path, "utf8"), /1\.2\.4/);
      else assert.equal(await pathExists(path), false, "must not fabricate private documents");
    }
  });
}

test("malformed existing private notes fail before any release file changes", async t => {
  const root = await temporaryDirectory(t, "bos-release-invalid-note-");
  await mkdir(join(root, "products/bos"), { recursive: true });
  await mkdir(join(root, "Vault/docs"), { recursive: true });
  await writeJson(join(root, "package.json"), { version: "1.2.3" });
  await writeJson(join(root, "package-manifest.json"), { version: "1.2.3" });
  await writeJson(join(root, "products/bos/product.json"), { name: "bos", version: "1.2.3", release_status: "active" });
  const readme = "Current source package release: `1.2.3`. If `1.2.2` is installed,";
  await writeFile(join(root, "README.md"), readme);
  const note = join(root, "Vault/docs/bos-product-licensing-user-experience.md");
  await writeFile(note, "An existing note without its version marker.");
  await assert.rejects(bumpReleaseVersion({ root }), /expected exactly one release marker/);
  assert.equal(JSON.parse(await readFile(join(root, "package.json"))).version, "1.2.3");
  assert.equal(await readFile(join(root, "README.md"), "utf8"), readme);
  assert.equal(await readFile(note, "utf8"), "An existing note without its version marker.");
});

test("a release with committed work runs the deterministic release check and no model step", async t => {
  const root = await temporaryDirectory(t, "bos-release-deterministic-");
  await mkdir(join(root, "scripts"));
  await mkdir(join(root, "tools"));
  await writeFile(join(root, "scripts/release.mjs"), await readFile(join(repositoryRoot, "scripts/release.mjs")));
  await writeFile(join(root, "tools/release.py"), 'print(\'{"state":"PREPARE"}\')\n');
  await writeFile(join(root, "tools/vitr"), '#!/bin/sh\necho "model step must not occur" >&2\nexit 1\n', { mode: 0o755 });
  await writeJson(join(root, "package.json"), { type: "module", scripts: {
    "release:check": "node -e \"require('fs').writeFileSync('deterministic-check-ran', 'passed')\""
  } });
  execFileSync(process.execPath, ["scripts/release.mjs"], { cwd: root, encoding: "utf8" });
  assert.equal(await readFile(join(root, "deterministic-check-ran"), "utf8"), "passed");
});
