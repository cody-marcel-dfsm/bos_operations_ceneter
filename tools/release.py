#!/usr/bin/env python3
"""Release a Vitr-reviewed candidate of canonical main.

status        where canonical main stands against origin/main.
version-plan  the release version a bump may take (ordinary advance or a declared
              release-line transition); used by scripts/bump-release-version.mjs.
prepare       the candidate is clean canonical main, fast-forwards the fetched
              origin/main, advances the release version consistently in every
              canonical and generated copy, carries an approved Vitr receipt for its
              code and passes the package, privacy, public-path and publication-history
              checks over the range; the exact candidate is then pushed to
              refs/heads/release/<package.json version>, and the prepared record binds
              the baseline, the destination repository and the range's protected effects.
publish       once the publication-safety.yml push run for that commit on that
              release branch completes with success, main is fast-forwarded to the
              candidate with a lease on the prepared baseline and read back.

A range with protected effects (listed by any version of any specification in
the range, or classified by any completed review of one) is prepared like any
other; publishing it needs --owner-instruction with the owner's verbatim
instruction covering those effects, which publish records apart from the receipt.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

HEX40 = re.compile(r"^[0-9a-f]{40}$")
VERSION = re.compile(r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$")
WORKFLOW = "publication-safety.yml"
REMOTE = "origin"
BASELINE = "refs/remotes/origin/main"
CLIENT_PACKAGES = {"codex": "clients/codex/plugins", "claude": "clients/claude/plugins",
                   "copilot": "clients/copilot/products", "gemini": "clients/gemini/extensions",
                   "muse": "clients/muse/plugins"}
# Host-visible manifests each generated package carries its version in.
HOST_MANIFESTS = {"codex": (".codex-plugin/plugin.json",), "claude": (".claude-plugin/plugin.json",),
                  "gemini": ("gemini-extension.json",), "muse": (".muse-plugin/plugin.json",)}
CLASSIFICATION_VALUES = {"api_version": ("none", "change"), "authentication": ("none", "authentication")}
DIGEST = (
    "import sys\n"
    "from pathlib import Path\n"
    "from vitr import config, gitio\n"
    "root = Path(sys.argv[1]); c = config.load(root)\n"
    "code = gitio.code_paths(gitio.tree(root, sys.argv[2]), c.code_include, c.code_exclude)\n"
    "print(gitio.code_digest(code))\n"
)
PROTECTED = ("import json,sys\nfrom pathlib import Path\nfrom vitr import config\n"
             "print(json.dumps(config.load(Path(sys.argv[1])).protected_effects))\n")
SPECS = "import sys\nfrom pathlib import Path\nfrom vitr import config\nprint(config.load(Path(sys.argv[1])).specs)\n"


class ReleaseError(Exception):
    pass


# Git -----------------------------------------------------------------------

def git(root: Path, *args: str) -> str:
    done = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True)
    if done.returncode != 0:
        raise ReleaseError(f"git {' '.join(args)} failed: {done.stderr.strip()}")
    return done.stdout.strip()


def ancestor(root: Path, older: str, newer: str) -> bool:
    return subprocess.run(["git", "-C", str(root), "merge-base", "--is-ancestor", older, newer],
                          capture_output=True).returncode == 0


def show_json(root: Path, commit: str, path: str) -> dict:
    try:
        return json.loads(git(root, "show", f"{commit}:{path}"))
    except ValueError as error:
        raise ReleaseError(f"{path} at {commit[:12]} is not readable JSON: {error}") from None


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# Versions ------------------------------------------------------------------

def parse_version(value) -> tuple[int, int, int]:
    match = VERSION.match(value) if isinstance(value, str) else None
    if not match:
        raise ReleaseError(f"Release version must be canonical x.y.z: {value!r}")
    return tuple(int(part) for part in match.groups())


def transitions(manifest: dict, package_name) -> list[dict]:
    rows = manifest.get("release_line_transitions", [])
    if not isinstance(rows, list) or len(rows) > 32:
        raise ReleaseError("release_line_transitions must be a bounded list")
    if rows and manifest.get("package") != package_name:
        raise ReleaseError("Release-line transitions name a different package")
    seen, destinations = set(), set()
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"id", "from_commit", "from_version", "to_version"}:
            raise ReleaseError("A release-line transition has an invalid shape")
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", str(row["id"])) or not HEX40.match(str(row["from_commit"])):
            raise ReleaseError("A release-line transition has an invalid id or predecessor commit")
        previous, target = parse_version(row["from_version"]), parse_version(row["to_version"])
        if target[:2] != (0, 0) or previous[:2] == (0, 0) or target >= previous:
            raise ReleaseError("A release-line transition must enter the 0.0.x package line from a higher line")
        if row["id"] in seen or row["to_version"] in destinations:
            raise ReleaseError("A release-line transition id or destination is duplicated")
        seen.add(row["id"])
        destinations.add(row["to_version"])
    return rows


def advancement(manifest: dict, package_name, baseline: str, published: str, target: str,
                transition_id: str | None = None, root: Path | None = None) -> dict | None:
    """None for an ordinary advance; for a line change, the exact transition the published
    baseline's manifest declares from its own published version, whose predecessor commit
    is that baseline or one of its ancestors."""
    rows = transitions(manifest, package_name)
    if transition_id is None and parse_version(target) > parse_version(published):
        return None
    matches = [row for row in rows if row["from_version"] == published and row["to_version"] == target
               and (transition_id is None or row["id"] == transition_id)
               and (row["from_commit"] == baseline or (root is not None and ancestor(root, row["from_commit"], baseline)))]
    if len(matches) != 1:
        raise ReleaseError(f"Release {target} must be greater than published {published} "
                           "or be its exact declared release-line transition")
    return dict(matches[0])


def version_plan(root: Path, transition_id: str | None, target_version: str | None) -> dict:
    baseline = git(root, "rev-parse", f"{BASELINE}^{{commit}}")
    if not ancestor(root, baseline, "HEAD"):
        raise ReleaseError("Integrate origin/main before planning a release version")
    package = json.loads((root / "package.json").read_text(encoding="utf-8"))
    manifest = json.loads((root / "package-manifest.json").read_text(encoding="utf-8"))
    parse_version(package["version"])
    if manifest.get("version") != package["version"]:
        raise ReleaseError("package.json and package-manifest.json versions differ")
    # Only the published baseline declares release-line transitions; a candidate never
    # admits its own lower release line.
    manifest = show_json(root, baseline, "package-manifest.json")
    if transition_id is not None:
        rows = [row for row in transitions(manifest, package.get("name")) if row["id"] == transition_id]
        if len(rows) != 1:
            raise ReleaseError("Unknown declared release-line transition")
        if target_version is not None and target_version != rows[0]["to_version"]:
            raise ReleaseError("The target version differs from the declared transition")
        target_version = rows[0]["to_version"]
    if target_version is None:
        raise ReleaseError("A target version or release-line transition is required")
    published = show_json(root, baseline, "package.json")["version"]
    transition = advancement(manifest, package.get("name"), baseline, published, target_version, transition_id, root)
    return {"current_version": package["version"], "version": target_version, "published_commit": baseline,
            "published_version": published, "release_line_transition": transition}


def release_versions(root: Path, baseline: str, candidate: str) -> dict:
    """The candidate's release version advances and every canonical and generated copy agrees."""
    package = show_json(root, candidate, "package.json")
    version = package.get("version")
    manifest = show_json(root, candidate, "package-manifest.json")
    published = show_json(root, baseline, "package.json")["version"]
    transition = advancement(show_json(root, baseline, "package-manifest.json"), package.get("name"),
                             baseline, published, version, root=root)
    if manifest.get("version") != version:
        raise ReleaseError("package-manifest.json does not carry the release version")
    lock = show_json(root, candidate, "package-lock.json")
    if lock.get("version") != version or (lock.get("packages") or {}).get("", {}).get("version") != version:
        raise ReleaseError("package-lock.json does not carry the release version")
    if show_json(root, candidate, "skill-release-manifest.json").get("release") != version:
        raise ReleaseError("skill-release-manifest.json does not carry the release version")
    active = []
    for path in git(root, "ls-tree", "-r", "--name-only", candidate, "--", "products").splitlines():
        if path.endswith("/product.json"):
            product = show_json(root, candidate, path)
            if product.get("release_status") == "active":
                if product.get("version") != version:
                    raise ReleaseError(f"{path} does not carry the release version")
                active.append(product["name"])
    if not active:
        raise ReleaseError("No active products")
    for client, prefix in CLIENT_PACKAGES.items():
        for name in active:
            generated = show_json(root, candidate, f"{prefix}/{name}/.bos-product.json")
            if generated.get("name") != name or generated.get("client") != client or generated.get("version") != version:
                raise ReleaseError(f"The generated {client} package for {name} does not carry the release version")
            for manifest_path in HOST_MANIFESTS.get(client, ()):
                if show_json(root, candidate, f"{prefix}/{name}/{manifest_path}").get("version") != version:
                    raise ReleaseError(f"{prefix}/{name}/{manifest_path} does not carry the release version")
    return {"version": version, "published_version": published, "release_line_transition": transition}


# Vitr ----------------------------------------------------------------------

def vitr_python(root: Path, program: str, *args: str) -> str:
    """Run a program with Vitr's own code, from the venv tools/vitr installs."""
    if subprocess.run([str(root / "tools" / "vitr"), "--version"], capture_output=True).returncode != 0:
        raise ReleaseError("tools/vitr could not install or start Vitr")
    python = root / ".vitr" / "venv" / "bin" / "python"
    done = subprocess.run([str(python), "-I", "-c", program, str(root), *args], capture_output=True, text=True)
    if done.returncode != 0:
        raise ReleaseError(f"Vitr could not read the project: {done.stderr.strip()}")
    return done.stdout.strip()


def code_digest(root: Path, commit: str) -> str:
    """A commit's code digest, computed by Vitr's own code."""
    return vitr_python(root, DIGEST, commit)


def read_records(paths) -> list[dict]:
    records = []
    for path in paths:
        try:
            records.append(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
    return records


def approved_receipt(root: Path, digest: str, seals) -> dict:
    """The approved Vitr receipt for this code, preferring one of the range's specifications."""
    found = []
    for receipt in read_records(sorted((root / ".vitr" / "receipts").glob("*.json"))):
        if receipt.get("kind") == "vitr-receipt/1" and receipt.get("code_sha256") == digest:
            if not all(isinstance(receipt.get(key), str) and receipt[key] for key in ("spec", "request_sha256", "commit")):
                raise ReleaseError("The Vitr receipt for this code is malformed")
            found.append(receipt)
    if not found:
        raise ReleaseError(f"No approved Vitr receipt covers this candidate's code ({digest}); run tools/vitr review")
    in_range = [receipt for receipt in found if receipt["spec"] in seals]
    return (in_range or found)[-1]


def valid_classifications(value, protected: tuple[str, ...]) -> bool:
    if not isinstance(value, dict):
        return False
    effects = value.get("protected_effects")
    return (all(value.get(key) in allowed for key, allowed in CLASSIFICATION_VALUES.items())
            and isinstance(effects, list) and all(effect in protected for effect in effects))


def range_specs(root: Path, baseline: str, candidate: str) -> dict[str, dict]:
    """Every version of every specification any commit in the range added or changed,
    including versions later revised or deleted, keyed by seal."""
    directory = vitr_python(root, SPECS).rstrip("/") + "/"
    found: dict[str, dict] = {}
    for commit in git(root, "rev-list", "--reverse", f"{baseline}..{candidate}").splitlines():
        changed = git(root, "diff-tree", "--no-commit-id", "--name-only", "--no-renames", "-r", "-m",
                      "--diff-filter=AM", commit, "--", directory).splitlines()
        for path in dict.fromkeys(changed):
            if path.endswith(".json"):
                spec = show_json(root, commit, path)
                found[str(spec.get("seal"))] = {"path": path, "commit": commit, "spec": spec}
    return found


def protected_effects(root: Path, specs: dict[str, dict], receipt: dict | None) -> dict[str, list[str]]:
    """Every protected effect in the range: those any range specification version lists and
    those any completed review of one classified. Effects never retire within a range."""
    protected = tuple(json.loads(vitr_python(root, PROTECTED)))
    effects: dict[str, set[str]] = {}
    for seal, entry in specs.items():
        listed = (entry["spec"].get("classifications") or {}).get("protected_effects") or []
        if listed:
            effects.setdefault(f"{entry['path']} at {entry['commit'][:12]}", set()).update(listed)
    runs = [record for record in read_records(sorted((root / ".vitr" / "runs").glob("*/run.json")))
            if record.get("step") == "review" and record.get("status") == "COMPLETE"]
    if receipt is not None:
        if receipt.get("spec") not in specs:
            raise ReleaseError("The receipt's specification is not one the release range carries")
        approving = [r for r in runs if r.get("request_sha256") == receipt["request_sha256"]
                     and r.get("verdict") == "APPROVED" and r.get("spec") == receipt["spec"]
                     and r.get("code_sha256") == receipt["code_sha256"] and r.get("commit") == receipt["commit"]
                     and valid_classifications(r.get("classifications"), protected)]
        if not approving:
            raise ReleaseError("The approving review's run record or classifications are missing or do not "
                               "match the receipt's specification, code and request")
    for record in runs:
        if record.get("spec") in specs:
            classifications = record.get("classifications")
            if not valid_classifications(classifications, protected):
                raise ReleaseError(f"Review {record.get('run')} has no valid classifications")
            listed = classifications.get("protected_effects") or []
            if listed:
                effects.setdefault(f"review {record.get('run')}", set()).update(listed)
    return {source: sorted(names) for source, names in effects.items()}


def owner_instruction_record(path: Path, candidate: str, destination: str, effects: dict[str, list[str]]) -> dict:
    """The owner's verbatim instruction, given for this candidate and destination, covering every effect."""
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ReleaseError(f"The owner instruction file is not readable JSON: {error}") from None
    if not isinstance(document, dict) or document.get("kind") != "boc-owner-instruction/1":
        raise ReleaseError("The owner instruction must be a boc-owner-instruction/1 record")
    text = document.get("instruction")
    if not isinstance(text, str) or not text.strip():
        raise ReleaseError("The owner instruction record has no verbatim instruction")
    if document.get("candidate") != candidate:
        raise ReleaseError("The owner instruction was given for a different candidate")
    if document.get("destination") != destination:
        raise ReleaseError(f"The owner instruction names a different destination than {destination}")
    required = {name for names in effects.values() for name in names}
    covered = document.get("effects")
    if not isinstance(covered, list) or not required <= set(covered):
        raise ReleaseError("The owner instruction does not cover: "
                           + ", ".join(sorted(required - set(covered if isinstance(covered, list) else []))))
    return {"instruction": text, "effects": sorted(set(covered)), "candidate": candidate, "destination": destination,
            "sha256": hashlib.sha256(text.encode()).hexdigest(), "source": str(path)}


# Safety checks -------------------------------------------------------------

def safety_checks(root: Path, baseline: str, candidate: str) -> list[str]:
    """Package parity, customer-data privacy, the public path allowlist and every blob of the
    publication range (credentials, customer content, removed files), before anything is pushed."""
    environment = dict(os.environ, BOC_PUBLICATION_BASE=baseline, BOC_PUBLICATION_SOURCE=candidate)
    ran = []
    for script in ("check", "check:privacy", "check:publication", "check:history"):
        done = subprocess.run(["npm", "run", "--silent", script], cwd=root, env=environment,
                              capture_output=True, text=True)
        if done.returncode != 0:
            raise ReleaseError(f"npm run {script} failed; nothing was pushed:\n{(done.stdout + done.stderr)[-2000:]}")
        ran.append(script)
    return ran


# CI status -----------------------------------------------------------------

def destination(root: Path) -> dict:
    """The repository the release goes to: origin's one configured URL, fetch and push alike."""
    urls = subprocess.run(["git", "-C", str(root), "config", "--get-all", f"remote.{REMOTE}.url"],
                          capture_output=True, text=True).stdout.split()
    pushes = subprocess.run(["git", "-C", str(root), "config", "--get-all", f"remote.{REMOTE}.pushurl"],
                            capture_output=True, text=True).stdout.split()
    if len(urls) != 1 or any(push != urls[0] for push in pushes):
        raise ReleaseError(f"{REMOTE} must have exactly one URL and no different push URL")
    match = re.match(r"^(?:git@github\.com:|ssh://git@github\.com/|https://github\.com/)([^/]+/[^/]+?)(?:\.git)?/?$", urls[0])
    if not match:
        raise ReleaseError(f"{REMOTE} is not a GitHub repository: {urls[0]}")
    return {"url": urls[0], "repository": match.group(1)}


def github_repository(root: Path) -> str:
    return destination(root)["repository"]


def workflow_runs(repository: str, candidate: str, branch: str) -> list[dict]:
    """Unauthenticated public REST read of the push runs for one commit on one branch."""
    base = os.environ.get("RELEASE_GITHUB_API", "https://api.github.com").rstrip("/")
    url = (f"{base}/repos/{repository}/actions/workflows/{WORKFLOW}/runs"
           f"?event=push&head_sha={candidate}&branch={branch}&per_page=20")
    request = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json",
                                                   "User-Agent": "bos-operations-center-release"})
    with urllib.request.urlopen(request, timeout=30) as response:
        body = json.load(response)
    return [run for run in body.get("workflow_runs", [])
            if run.get("head_sha") == candidate and run.get("head_branch") == branch and run.get("event") == "push"
            and (run.get("repository") or {}).get("full_name") == repository]


# Commands ------------------------------------------------------------------

def record_path(root: Path, candidate: str) -> Path:
    return root / ".vitr" / "releases" / f"{candidate}.json"


def status(root: Path) -> dict:
    commit = git(root, "rev-parse", "HEAD")
    result = {"kind": "boc-release-status/1", "candidate_commit": commit}
    try:
        baseline = git(root, "rev-parse", f"{BASELINE}^{{commit}}")
    except ReleaseError:
        return dict(result, state="BASELINE_UNAVAILABLE", reason="Publication baseline UNAVAILABLE: fetch origin/main before releasing")
    result["published_baseline"] = baseline
    if git(root, "status", "--porcelain=v1", "--untracked-files=all"):
        return dict(result, state="PREPARE", reason="Uncommitted work remains; commit it")
    if ancestor(root, commit, baseline):
        return dict(result, state="NO_CHANGES", reason="The candidate is already published main")
    if not ancestor(root, baseline, commit):
        return dict(result, state="INTEGRATE", reason="Integrate origin/main first")
    return dict(result, state="PREPARE", reason="Committed work awaits release")


def prepare(root: Path, candidate: str) -> dict:
    if not HEX40.match(candidate):
        raise ReleaseError("--candidate must be a full 40-character commit")
    if git(root, "symbolic-ref", "--quiet", "HEAD") != "refs/heads/main":
        raise ReleaseError("Release from the canonical main checkout")
    if git(root, "status", "--porcelain=v1", "--untracked-files=all"):
        raise ReleaseError("The working tree is not clean; commit every change first")
    if git(root, "rev-parse", "HEAD") != candidate:
        raise ReleaseError("The candidate is not the current main commit")
    target = destination(root)
    git(root, "fetch", "--quiet", REMOTE, f"+refs/heads/main:{BASELINE}")
    baseline = git(root, "rev-parse", BASELINE)
    if baseline == candidate:
        raise ReleaseError("The candidate is already published main")
    if not ancestor(root, baseline, candidate):
        raise ReleaseError("The candidate does not fast-forward origin/main; integrate origin/main first")
    versions = release_versions(root, baseline, candidate)
    branch = f"release/{versions['version']}"
    existing = git(root, "ls-remote", REMOTE, f"refs/heads/{branch}").split()
    if existing and existing[0] != candidate:
        raise ReleaseError(f"{branch} already exists at {existing[0]}; release a new version")
    digest = code_digest(root, candidate)
    # Non-code changes leave the reviewed code, and so its receipt, unaffected.
    specs = range_specs(root, baseline, candidate)
    receipt = None if digest == code_digest(root, baseline) else approved_receipt(root, digest, specs)
    effects = protected_effects(root, specs, receipt)
    checks = safety_checks(root, baseline, candidate)
    if not existing:
        git(root, "push", "--quiet", REMOTE, f"{candidate}:refs/heads/{branch}")
    record = {"kind": "boc-release/1", "candidate": candidate, "baseline": baseline, "branch": branch,
              **versions, "code_sha256": digest, "receipt": receipt and receipt.get("request_sha256"),
              "safety_checks": checks, "destination": target,
              "protected_effects": effects, "owner_instruction": None, "prepared": utc_now()}
    path = record_path(root, candidate)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    return record


def publish(root: Path, candidate: str, deadline_seconds: int, interval: float,
            owner_instruction: Path | None = None) -> dict:
    path = record_path(root, candidate)
    if not HEX40.match(candidate) or not path.is_file():
        raise ReleaseError("No prepared release for this candidate; run release:prepare first")
    record = json.loads(path.read_text(encoding="utf-8"))
    if record.get("candidate") != candidate or destination(root) != record.get("destination"):
        raise ReleaseError("The release destination changed since preparation; prepare again")
    repository = record["destination"]["repository"]
    effects = record.get("protected_effects") or {}
    instruction = None
    if effects:
        if owner_instruction is None:
            listed = "; ".join(f"{source}: {', '.join(names)}" for source, names in effects.items())
            raise ReleaseError("Protected effects need --owner-instruction with the owner's verbatim "
                               f"instruction covering them: {listed}")
        instruction = owner_instruction_record(owner_instruction, candidate, f"{repository}:refs/heads/main", effects)
    deadline = time.monotonic() + deadline_seconds
    while True:
        try:
            runs, reason = workflow_runs(repository, candidate, record["branch"]), "no completed run yet"
        except (urllib.error.URLError, OSError, ValueError) as error:
            runs, reason = [], f"status read failed: {error}"
        if runs:
            # The newest run (and its newest attempt) decides; an older success never
            # stands in for a later run that is still going or did not succeed.
            latest = max(runs, key=lambda run: (run.get("id", 0), run.get("run_attempt", 1)))
            if latest.get("status") == "completed":
                if latest.get("conclusion") != "success":
                    raise ReleaseError(f"{WORKFLOW} concluded {latest.get('conclusion')} for {candidate}: "
                                       f"{latest.get('html_url')}")
                break
            reason = f"the newest run is {latest.get('status')}"
        if time.monotonic() >= deadline:
            raise ReleaseError(f"{WORKFLOW} did not succeed for {candidate} within {deadline_seconds} s ({reason})")
        time.sleep(interval)
    git(root, "push", "--quiet", f"--force-with-lease=refs/heads/main:{record['baseline']}",
        REMOTE, f"{candidate}:refs/heads/main")
    remote = git(root, "ls-remote", REMOTE, "refs/heads/main").split()
    if not remote or remote[0] != candidate:
        raise ReleaseError(f"Remote main reads back {remote[:1]}, not {candidate}")
    git(root, "fetch", "--quiet", REMOTE, f"+refs/heads/main:{BASELINE}")
    record.update(published=utc_now(), run=latest.get("html_url"), main=remote[0], owner_instruction=instruction)
    path.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    return record


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Release a Vitr-reviewed candidate of canonical main.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("status", help="where main stands against origin/main")
    plan = commands.add_parser("version-plan", help="the release version a bump may take")
    plan.add_argument("--transition")
    plan.add_argument("--target-version")
    first = commands.add_parser("prepare", help="check versions and the receipt, push the release branch")
    first.add_argument("--candidate", required=True)
    second = commands.add_parser("publish", help="wait for CI, then fast-forward main")
    second.add_argument("--candidate", required=True)
    second.add_argument("--owner-instruction", type=Path)
    second.add_argument("--deadline", type=int, default=1800, help="seconds to wait for CI")
    second.add_argument("--interval", type=float, default=15.0, help="seconds between status reads")
    args = parser.parse_args(argv)
    try:
        root = Path(git(Path.cwd(), "rev-parse", "--show-toplevel"))
        if args.command == "status":
            result = status(root)
        elif args.command == "version-plan":
            result = version_plan(root, args.transition, args.target_version)
        elif args.command == "prepare":
            result = prepare(root, args.candidate)
        else:
            result = publish(root, args.candidate, args.deadline, args.interval, args.owner_instruction)
    except (ReleaseError, OSError, ValueError, KeyError) as error:
        print(f"release: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
