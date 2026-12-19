#!/usr/bin/env python3
"""Release a Vitr-reviewed candidate of canonical main.

status        where canonical main stands against origin/main.
prepare       the candidate is clean canonical main, fast-forwards the fetched
              origin/main, advances only the last component of the release version consistently in every
              canonical and generated copy, carries an approved Vitr receipt for its
              code and passes the package, privacy, public-path and publication-history
              checks over the range; the exact candidate is then pushed to
              refs/heads/release/<package.json version>, and the prepared record binds
              the baseline and the destination repository. With --build-evidence the
              build's own release check stands in for the receipt: the checkout's HEAD
              is the candidate (a build agent's checkout is detached there), and the
              record carries the evidence's digest, check verdict and problems.
publish       once the publication-safety.yml push run for that commit on that
              release branch completes with success, main is fast-forwarded to the
              candidate with a lease on the prepared baseline and read back.

The release reads no specification. Vitr settles protected effects in the sealed
specification at proposal time (owner direction, Cody, 2026-12-05: "Specs should not
stop the release specs are given at proposal time"); Vitr issues a specification it
will approve, and an unapproved specification is a defect, so no range specification,
protected effect or owner record holds a release.

Build evidence (production-utilities Vault/docs/architecture.md, "Plugin publication on agents"):
the build host writes `pu-plugin-build-evidence/1` from its own records (the admitted submission,
its host contract and its one release check's `vitr check` result) and hands it to prepare. Its
kind, commit and project identify it and must match; anything else it reports (a REJECTED or
missing check, a malformed field, a check over another base) is recorded in the release record and
printed with the release, never treated as approval, and never stops it: builds report failed
checks after release (owner direction, Cody: builds and releases have no gates).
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
HEX64 = re.compile(r"^[0-9a-f]{64}$")
EVIDENCE_KIND = "pu-plugin-build-evidence/1"
PROJECT = "bosops"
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
# The review classifications current Vitr records: protected effects and authentication impact.
CLASSIFICATION_VALUES = {"authentication": ("none", "authentication")}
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


class ReleaseError(Exception):
    pass


# The Git command every Git call runs. Tests replace it with their in-process fake of Git's
# command interface; tests and tools never create another repository (owner direction, Cody,
# 2026-12-10: "you should have exactly 1 code line on this machine").
GIT: list[str] = ["git"]


# Git -----------------------------------------------------------------------

def git(root: Path, *args: str) -> str:
    done = subprocess.run([*GIT, "-C", str(root), *args], capture_output=True, text=True)
    if done.returncode != 0:
        raise ReleaseError(f"git {' '.join(args)} failed: {done.stderr.strip()}")
    return done.stdout.strip()


def ancestor(root: Path, older: str, newer: str) -> bool:
    return subprocess.run([*GIT, "-C", str(root), "merge-base", "--is-ancestor", older, newer],
                          capture_output=True).returncode == 0


def symbolic_head(root: Path) -> str | None:
    """The branch HEAD names, or None for a detached HEAD."""
    done = subprocess.run([*GIT, "-C", str(root), "symbolic-ref", "--quiet", "HEAD"], capture_output=True, text=True)
    return done.stdout.strip() if done.returncode == 0 else None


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


def advances_last_component(published: str, target: str) -> None:
    """Versioning is deterministic: a release keeps published main's first two components
    and advances the last one."""
    before, after = parse_version(published), parse_version(target)
    if after[:2] != before[:2] or after[2] <= before[2]:
        raise ReleaseError(f"Release {target} must advance only the last component of published {published}")


def release_versions(root: Path, baseline: str, candidate: str) -> dict:
    """The candidate's release version advances and every canonical and generated copy agrees."""
    package = show_json(root, candidate, "package.json")
    version = package.get("version")
    manifest = show_json(root, candidate, "package-manifest.json")
    published = show_json(root, baseline, "package.json")["version"]
    advances_last_component(published, version)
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
    return {"version": version, "published_version": published}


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


def protected_effects(root: Path) -> tuple[str, ...]:
    """The protected effects the project's vitr.toml declares, read by Vitr's own code."""
    return tuple(json.loads(vitr_python(root, PROTECTED)))


def read_records(paths) -> list[dict]:
    records = []
    for path in paths:
        try:
            records.append(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
    return records


def approved_receipt(root: Path, digest: str) -> dict:
    """The newest approved Vitr receipt for this code (by its recorded time), with its matching
    approving review record. The release reads no specification."""
    found = []
    for receipt in read_records(sorted((root / ".vitr" / "receipts").glob("*.json"))):
        if receipt.get("kind") == "vitr-receipt/1" and receipt.get("code_sha256") == digest:
            if not all(isinstance(receipt.get(key), str) and receipt[key] for key in ("spec", "request_sha256", "commit")):
                raise ReleaseError("The Vitr receipt for this code is malformed")
            found.append(receipt)
    if not found:
        raise ReleaseError(f"No approved Vitr receipt covers this candidate's code ({digest}); run tools/vitr review")
    receipt = max(enumerate(found), key=lambda item: (str(item[1].get("time") or ""), item[0]))[1]
    protected = protected_effects(root)
    runs = read_records(sorted((root / ".vitr" / "runs").glob("*/run.json")))
    approving = [r for r in runs if r.get("step") == "review" and r.get("status") == "COMPLETE"
                 and r.get("verdict") == "APPROVED" and r.get("request_sha256") == receipt["request_sha256"]
                 and r.get("spec") == receipt["spec"] and r.get("code_sha256") == receipt["code_sha256"]
                 and r.get("commit") == receipt["commit"]
                 and valid_classifications(r.get("classifications"), protected)]
    if not approving:
        raise ReleaseError("The approving review's run record or classifications are missing or do not "
                           "match the receipt's specification, code and request")
    return receipt


def valid_classifications(value, protected: tuple[str, ...]) -> bool:
    if not isinstance(value, dict):
        return False
    effects = value.get("protected_effects")
    return (all(value.get(key) in allowed for key, allowed in CLASSIFICATION_VALUES.items())
            and isinstance(effects, list) and all(effect in protected for effect in effects))


# Build evidence ------------------------------------------------------------

def build_evidence(path: Path, candidate: str, baseline: str) -> dict:
    """The build's release-check evidence for this candidate, as the release records it.

    Kind, commit and project identify the evidence and a mismatch is refused. Every other field is
    checked and each defect is added to the recorded problems beside the host's own; a REJECTED,
    failed, missing or malformed check is recorded as such and never stops the release. The host
    binds the submission and host contract to its admitted build when it writes the evidence; the
    release records both so the build's report names them."""
    try:
        raw = path.read_bytes()
        value = json.loads(raw)
    except (OSError, ValueError) as error:
        raise ReleaseError(f"The build evidence {path} is not readable JSON: {error}") from None
    if not isinstance(value, dict) or value.get("kind") != EVIDENCE_KIND:
        raise ReleaseError(f"The build evidence is not {EVIDENCE_KIND}")
    if value.get("commit") != candidate:
        raise ReleaseError("The build evidence names another commit than the candidate")
    if value.get("project") != PROJECT:
        raise ReleaseError(f"The build evidence names another project than {PROJECT}")
    host = value.get("problems")
    problems = [item for item in host if isinstance(item, str)] if isinstance(host, list) else []
    if not isinstance(host, list) or len(problems) != len(host):
        problems.append("The build evidence problems are not a list of messages")
    submission, contract = value.get("submission"), value.get("host_contract_sha256")
    if not (isinstance(submission, str) and HEX64.match(submission)):
        problems.append("The build evidence names no submission")
        submission = None
    if not (isinstance(contract, str) and HEX64.match(contract)):
        problems.append("The build evidence names no host contract")
        contract = None
    check, verdict = value.get("release_check"), None
    if not isinstance(check, dict):
        problems.append("The build evidence carries no release check")
    else:
        if check.get("status") != "SUCCESS" or check.get("exit_code") != 0:
            problems.append(f"The release check ended {check.get('status')} (exit {check.get('exit_code')})")
        verdict = check.get("verdict") if isinstance(check.get("verdict"), str) else None
        if verdict is None:
            problems.append("The release check has no verdict")
        elif verdict != "APPROVED":
            problems.append(f"The release check verdict is {verdict}")
        if check.get("base") != baseline:
            problems.append("The release check ran over another base than published main")
        found = check.get("check_problems")
        if not isinstance(found, list) or not isinstance(check.get("specs"), list):
            problems.append("The release check result is malformed")
        else:
            problems.extend(f"Release check: {item}" for item in found)
    # The check counts as approved only when its verdict is APPROVED and nothing at all is reported;
    # the verdict itself is kept as the check printed it.
    return {"path": str(path), "sha256": hashlib.sha256(raw).hexdigest(), "submission": submission,
            "host_contract_sha256": contract, "verdict": verdict, "approved": verdict == "APPROVED" and not problems,
            "problems": problems}


# Safety checks -------------------------------------------------------------

def safety_checks(root: Path, baseline: str, candidate: str) -> list[str]:
    """Package parity, customer-data privacy, the public path allowlist and the publication
    range delta (the candidate content of every added or changed path: credentials, customer
    content, paths, binaries and archives), before anything is pushed."""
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
    urls = subprocess.run([*GIT, "-C", str(root), "config", "--get-all", f"remote.{REMOTE}.url"],
                          capture_output=True, text=True).stdout.split()
    pushes = subprocess.run([*GIT, "-C", str(root), "config", "--get-all", f"remote.{REMOTE}.pushurl"],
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


def prepare(root: Path, candidate: str, evidence_path: Path | None = None) -> dict:
    if not HEX40.match(candidate):
        raise ReleaseError("--candidate must be a full 40-character commit")
    if evidence_path is None and symbolic_head(root) != "refs/heads/main":
        raise ReleaseError("Release from the canonical main checkout")
    if git(root, "status", "--porcelain=v1", "--untracked-files=all"):
        raise ReleaseError("The working tree is not clean; commit every change first")
    if git(root, "rev-parse", "HEAD") != candidate:
        raise ReleaseError("The candidate is not the current main commit" if evidence_path is None
                           else "The checkout's HEAD is not the candidate")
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
    evidence = build_evidence(evidence_path, candidate, baseline) if evidence_path is not None else None
    digest = code_digest(root, candidate)
    if evidence is not None:
        # The build's own release check is the evidence for its code; its outcome is recorded.
        review = {"build_evidence": {key: evidence[key] for key in
                                     ("sha256", "submission", "host_contract_sha256", "verdict", "approved", "problems")}}
    else:
        # Non-code changes leave the reviewed code, and so its receipt, unaffected.
        receipt = None if digest == code_digest(root, baseline) else approved_receipt(root, digest)
        review = {"receipt": receipt and receipt.get("request_sha256")}
    checks = safety_checks(root, baseline, candidate)
    if not existing:
        git(root, "push", "--quiet", REMOTE, f"{candidate}:refs/heads/{branch}")
    record = {"kind": "boc-release/1", "candidate": candidate, "baseline": baseline, "branch": branch,
              **versions, "code_sha256": digest, **review,
              "safety_checks": checks, "destination": target, "prepared": utc_now()}
    if evidence is not None and evidence["problems"]:
        # Reported with the release; the build carries them to the change's feedback items.
        print("release: the build evidence reports problems, recorded with the release:\n  "
              + "\n  ".join(evidence["problems"]), file=sys.stderr)
    path = record_path(root, candidate)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    return record


def publish(root: Path, candidate: str, deadline_seconds: int, interval: float) -> dict:
    path = record_path(root, candidate)
    if not HEX40.match(candidate) or not path.is_file():
        raise ReleaseError("No prepared release for this candidate; run release:prepare first")
    record = json.loads(path.read_text(encoding="utf-8"))
    if record.get("candidate") != candidate or destination(root) != record.get("destination"):
        raise ReleaseError("The release destination changed since preparation; prepare again")
    repository = record["destination"]["repository"]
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
    record.update(published=utc_now(), run=latest.get("html_url"), main=remote[0])
    path.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    return record


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Release a Vitr-reviewed candidate of canonical main.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("status", help="where main stands against origin/main")
    first = commands.add_parser("prepare", help="check versions and the receipt, push the release branch")
    first.add_argument("--candidate", required=True)
    first.add_argument("--build-evidence", type=Path, help="the build's pu-plugin-build-evidence/1 file, "
                       "in place of the implementer's receipt; HEAD must be the candidate")
    second = commands.add_parser("publish", help="wait for CI, then fast-forward main")
    second.add_argument("--candidate", required=True)
    second.add_argument("--deadline", type=int, default=1800, help="seconds to wait for CI")
    second.add_argument("--interval", type=float, default=15.0, help="seconds between status reads")
    args = parser.parse_args(argv)
    try:
        root = Path(git(Path.cwd(), "rev-parse", "--show-toplevel"))
        if args.command == "status":
            result = status(root)
        elif args.command == "prepare":
            result = prepare(root, args.candidate, args.build_evidence)
        else:
            result = publish(root, args.candidate, args.deadline, args.interval)
    except (ReleaseError, OSError, ValueError, KeyError) as error:
        print(f"release: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
