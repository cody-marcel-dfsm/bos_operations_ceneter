// The notification host's install source as published history, without a second repository:
// the canonical checkout's own files are read in place (read-only) and committed into an
// in-process fake Git world mounted at the checkout, which the installer receives as its runner.
import { readFileSync, readdirSync, lstatSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { FakeGitWorld } from "./fake-git.mjs";

export const project = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/u, "");
export const hostSourcePaths = ["source/host-runtime/bos-journey-notifications", "source/host-runtime/bos-shared-cache",
  "source/platform/bos-workflow-orchestrator/scripts", "source/platform/bos-app-discovery/scripts",
  "source/platform/bos-external-dependency-adapter/scripts", "source/platform/submit-feedback/scripts", "source/platform/ada/scripts",
  "scripts/install-notification-host.mjs", "package.json"];

function canonicalFiles() {
  const files = {};
  const add = path => {
    const absolute = join(project, path), info = lstatSync(absolute);
    if (info.isDirectory()) { for (const name of readdirSync(absolute)) add(`${path}/${name}`); return; }
    if (!info.isFile()) return;
    files[relative(project, absolute)] = { bytes: readFileSync(absolute), mode: info.mode & 0o111 ? "100755" : "100644" };
  };
  for (const path of hostSourcePaths) add(path);
  return files;
}

// Returns { world, repository, runGit, revision, publish, commitAgain }.
export function hostSourceHistory() {
  const world = new FakeGitWorld();
  const repository = world.repository("canonical", { root: project });
  const revision = repository.commit({ files: canonicalFiles(), message: "Synthetic source fixture" });
  return {
    world, repository, revision, runGit: world.execSync,
    // Mark a revision as published on the fetched normal remote.
    publish: commit => repository.updateRef("refs/remotes/origin/main", commit),
    // A later published revision of the same canonical bytes (an upgrade target).
    commitAgain: message => repository.commit({ files: canonicalFiles(), message }),
    version: JSON.parse(readFileSync(join(project, "package.json"), "utf8")).version
  };
}
