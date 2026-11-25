#!/usr/bin/env python3
"""Owner-local distributed-plugin publication; review refs remain available."""
from __future__ import annotations

import argparse
import json
import os
import re
import stat
import subprocess
import time
import uuid
from datetime import datetime
from pathlib import Path

try:
    from . import oracle_approval as o
    from . import shipment_state as shipment
    from . import publication_status as public_status
except ImportError:
    import oracle_approval as o
    import shipment_state as shipment
    import publication_status as public_status


def _source_receipt(root: Path, commit: str) -> tuple[dict, bytes]:
    if shipment.checkpoint_path(root).exists():
        receipt, raw = shipment.validated_receipt(root, commit)
        if "publication_scope" not in receipt:
            raise o.OracleApprovalError("Publication requires a current source/effect technical receipt")
        return receipt, raw
    else:
        # Historical releases retain their original accepted-state transport.
        o.verify_commit(root, commit)
        message = o._git(root, "show", "-s", "--format=%B", commit)
        digest = o._trailers(message)[o.TRAILER_KEYS[2]]
        raw = o._custody_read(root, o._technical_archive(root, digest))[1]
    if o._sha(raw) != digest:
        raise o.OracleApprovalError("Publication technical receipt digest changed")
    receipt = json.loads(raw)
    o._shape(receipt)
    tree = o._git(root, "show", "-s", "--format=%T", commit).strip()
    if receipt["candidate_tree"] != tree or "publication_scope" not in receipt:
        raise o.OracleApprovalError("Publication requires a current source/effect technical receipt")
    if receipt["authority_digests"] != o._authorities(root, tree):
        raise o.OracleApprovalError("Publication technical authorities changed")
    if receipt["validation_evidence"] != o._files(root, list(receipt["validation_evidence"])):
        raise o.OracleApprovalError("Publication technical evidence changed")
    rounds = o._read_rounds(o._series_directory(root, receipt["base_commit"]))
    matches = [row for row in rounds if row["candidate_tree"] == tree
               and row["outcome"] == "APPROVED"
               and o._sha(o._canonical(row["review"])) == receipt["review_digest"]]
    if not matches or matches[-1]["review"].get("review_status") != "COMPLETE":
        raise o.OracleApprovalError("Publication lacks the original complete technical decision")
    if matches[-1]["review"].get("protected_effects") != receipt["protected_effects"]:
        raise o.OracleApprovalError("Publication effects differ from the native technical decision")
    o._receipt_current_context(root, receipt, {}, validation_base=receipt["base_commit"])
    o._validate_api_version_assessment(receipt["api_version_assessment"], "APPROVED", root,
                                     receipt["validation_evidence"])
    return receipt, raw


def _remote_admission(root: Path, selected: dict, *, execute=subprocess.run, read=None,
                      wait_seconds=120, pause=time.sleep, monotonic=time.monotonic) -> dict:
    """Complete required remote admission during validation, preserving real failures.

    Ref heads come from git ls-remote over the owned push destination; the exact-source
    push-event Actions run and its required job come from unauthenticated public REST.
    """
    read = read or public_status.github_read
    url = public_status.push_url(root)
    branch = read("/branches/main")
    if not isinstance(branch, dict) or not isinstance(branch.get("protected"), bool):
        raise o.OracleApprovalError("Validation remote required-check policy is unavailable")
    release = "refs/heads/" + selected["release_ref"]
    deadline = monotonic() + wait_seconds
    while True:
        heads = public_status.remote_refs(root, url, ["refs/heads/main", release], execute=execute)
        if (heads.get(release) != selected["candidate_commit"]
                or heads.get("refs/heads/main") != selected["publication_scope"]["baseline_commit"]):
            raise o.OracleApprovalError("Validation remote admission has a different release source, ref or baseline")
        data = read("/actions/runs?event=push&head_sha=" + selected["candidate_commit"] + "&per_page=100")
        if not isinstance(data, dict) or not isinstance(data.get("workflow_runs"), list) or data.get("total_count", 0) > 100:
            raise o.OracleApprovalError("Validation Actions result set is malformed or incomplete")
        runs = [run for run in data["workflow_runs"] if isinstance(run, dict)
                and run.get("path") == ".github/workflows/publication-safety.yml"
                and run.get("head_sha") == selected["candidate_commit"] and run.get("head_branch") == selected["release_ref"]
                and run.get("event") == "push"
                and (run.get("repository") or {}).get("full_name") == public_status.REPOSITORY
                and (run.get("head_repository") or {}).get("full_name") == public_status.REPOSITORY]
        run = max(runs, key=lambda row: int(row["id"])) if runs else None
        if run is not None and run.get("status") == "completed":
            if run.get("conclusion") != "success":
                raise o.OracleApprovalError("Validation remote admission contains a failed required check: "
                                           + "verify-public-repository (" + str(run.get("conclusion")) + ")")
            break
        if monotonic() >= deadline:
            raise o.OracleReviewIncomplete("Validation remote admission remains pending; retain completed local command coverage")
        pause(min(2, max(0, deadline - monotonic())))
    identity = run["id"]
    if type(identity) is not int or identity <= 0:
        raise o.OracleApprovalError("Required Actions check lacks its repository-owned run identity")
    jobs = read("/actions/runs/" + str(identity) + "/jobs?filter=latest&per_page=100")
    rows = jobs.get("jobs") if isinstance(jobs, dict) else None
    if not isinstance(rows, list) or jobs.get("total_count") != len(rows):
        raise o.OracleApprovalError("Required Actions job evidence is incomplete")
    relevant = [job for job in rows if isinstance(job, dict) and job.get("name") == "verify-public-repository"]
    if len(relevant) != 1 or relevant[0].get("status") != "completed" or relevant[0].get("conclusion") != "success":
        raise o.OracleApprovalError("Required Actions run differs from the exact source/repository/workflow admission")
    return {"kind": "boc-remote-validation-admission-v2", "source_commit": selected["candidate_commit"],
            "source_tree": selected["candidate_tree"], "release_ref": selected["release_ref"],
            "baseline_commit": selected["publication_scope"]["baseline_commit"],
            "observation_sha256": o._sha(o._canonical({"heads": heads, "run": run, "jobs": jobs})),
            "branch_protected": branch["protected"], "branch_observation_sha256": o._sha(o._canonical(branch)),
            "required_workflow": ".github/workflows/publication-safety.yml", "required_job": "verify-public-repository",
            "run_ids": [identity]}


def _prepared_result(root: Path, path: Path, record: dict) -> dict:
    return dict(record, status="PREPARED", prepared_file=str(path), prepared_record=str(path),
                prepared_record_sha256=o._sha(o._pretty(record)),
                publish_argv=["python3", str(root / "tools/publication_admission.py"),
                              "publish", "--prepared", str(path)], environment={})


def _prepared_authority(root: Path, record: dict) -> None:
    """Consume the captured authority and current instruction before its effect."""
    if not record["plan"]["human_authority_required"]:
        return
    reference = record.get("publication_authority")
    if (not isinstance(reference, dict) or set(reference) != {"paths", "custody", "instructions"}
            or not isinstance(reference["paths"], list) or not reference["paths"]
            or any(not isinstance(path, str) or not path for path in reference["paths"])
            or len(set(reference["paths"])) != len(reference["paths"])
            or not isinstance(reference["custody"], dict)
            or any(o._custody_name(root, path) not in reference["custody"] for path in reference["paths"])
            or reference["custody"] != o._custody_files(root, list(reference["custody"]))
            or not isinstance(reference["instructions"], list)):
        raise o.OracleApprovalError("Prepared publication authority custody changed or is unavailable")
    for instruction in reference["instructions"]:
        if not isinstance(instruction, dict) or set(instruction) != {"host_message", "host_custody"}:
            raise o.OracleApprovalError("Prepared native instruction guard changed")
        decision, custody = _instruction_host_records(root, instruction["host_message"])
        if decision["decision"] != "Approved" or custody != instruction["host_custody"]:
            raise o.OracleApprovalError("Prepared native instruction changed or was refused")


def _seal_prepared_authority(root: Path, selected: dict, paths: list[str], request: dict) -> dict:
    """Seal fully verified authority once, during validation preparation."""
    admitted = o._custody_files(root, paths)
    if any(request["custody"].get(path) != fact for path, fact in admitted.items()):
        raise o.OracleApprovalError("Publication authority changed during preparation")
    sources, instructions = list(paths), []
    for path in paths:
        authority = json.loads(o._custody_read(root, path)[1])
        if (authority["plan"] != selected or authority["owner_evidence"] != o._files(root, list(authority["owner_evidence"]))
                or authority["native_evidence"] != o._files(root, list(authority["native_evidence"]))):
            raise o.OracleApprovalError("Admitted publication authority changed before sealing")
        sources += [*authority["owner_evidence"], *authority["native_evidence"],
                    str(Path(authority["native_result"]).parent / "outcome.json")]
        if authority["kind"] == "boc-direct-publication-authorization-v1":
            owner = json.loads(o._custody_read(root, next(iter(authority["owner_evidence"])))[1])
            instructions.append({"host_message": owner["host_message"],
                                 "host_custody": authority["instruction_binding"]["host_custody"]})
    return {"paths": paths, "custody": o._custody_files(root, list(dict.fromkeys(sources))),
            "instructions": instructions}


@o._metadata_owner
@o._timing_boundary('release_preparation_seconds')
def prepare(root: Path, candidate: str, release_ref: str, operation: str, *,
            authorization=None, refresh: bool = True, execute=subprocess.run, read=None) -> dict:
    """Finish validation/preflight and persist the exact Git publication inputs."""
    selected = plan(root, candidate, release_ref, operation, refresh=refresh)
    if selected.get("state") == "NO_CHANGES":
        return selected
    if __package__:
        from . import command_coverage
    else:
        import command_coverage
    target = selected["destination"]["ref"]
    expected = selected["publication_scope"]["baseline_commit"] if target == "refs/heads/main" else None
    url = public_status.push_url(root)
    if expected is not None and not public_status.is_ancestor(root, expected, selected["candidate_commit"]):
        raise o.OracleApprovalError("Publication candidate does not fast-forward the published main baseline")
    payload = {"kind": "boc-prepared-git-publication-v1", "plan": selected,
               "source_commit": selected["candidate_commit"], "source_tree": selected["candidate_tree"],
               "remote_url": selected["destination"]["remote_url"], "push_url": url, "target_ref": target,
               "expected_remote_commit": expected,
               "command": _publication_command(url, selected["candidate_commit"], target, expected)}
    if selected["human_authority_required"]:
        paths = list(dict.fromkeys(str(path) for path in _authorization_paths(authorization)))
        payload["authorization_request"] = {"paths": paths, "custody": o._custody_files(root, paths, allow_absent=True)}
    directory = o.receipt_path(root).parent / "publication-prepared"
    index = directory / "by-plan" / (o._sha(o._canonical(payload)) + ".json")
    if index.exists():
        reference = json.loads(o._custody_read(root, index)[1])
        path = Path(reference["path"])
        raw = o._custody_read(root, path)[1]
        record = json.loads(raw)
        bound = {key: value for key, value in record.items()
                 if key not in {"prepared_sha256", "remote_admission", "publication_authority", "history_checkpoint"}}
        if (path.parent != directory or o._sha(raw) != reference["sha256"] or bound != payload
                or path.name != record["prepared_sha256"] + ".json"
                or record["prepared_sha256"] != o._sha(o._canonical({key:value for key,value in record.items() if key != "prepared_sha256"}))):
            raise o.OracleApprovalError("Immutable prepared publication changed")
        _prepared_authority(root, record)
        return _prepared_result(root, path, record)
    admitted = _check_authorization(root, selected, authorization)
    if selected["human_authority_required"]:
        payload["publication_authority"] = _seal_prepared_authority(root, selected, admitted, payload["authorization_request"])
    if command_coverage.requirements(root, selected["candidate_tree"]):
        # CI waits for native approval. Push the complete exact-commit attestation
        # (approval plus every required command row) over SSH first; it also
        # uploads the candidate objects. Unchanged completed preparation is reused.
        public_status.publish_attestation(root, selected, command_coverage.attestation_rows(root, selected), execute=execute)
        # The release-ref push starts Actions; its first CI read sees the attestation.
        ref = "refs/heads/" + release_ref
        current = public_status.remote_refs(root, url, [ref], execute=execute).get(ref)
        if current != selected["candidate_commit"]:
            public_status.push_ref(root, url, selected["candidate_commit"], ref, current, execute=execute)
        payload["remote_admission"] = _remote_admission(root, selected, execute=execute, read=read)
    else:
        payload["remote_admission"] = None  # Synthetic repositories without the owner's release contract.
    _prepared_authority(root, payload)
    payload['history_checkpoint'] = o.validation_contract.prepared_history(root, payload['source_commit'], extra=(
        [('prepared expected remote main', expected)] if expected is not None else []))
    record = dict(payload, prepared_sha256=o._sha(o._canonical(payload)))
    path = directory / (record["prepared_sha256"] + ".json")
    if __package__:
        from . import oracle_lifecycle
    else:
        import oracle_lifecycle
    oracle_lifecycle._publish(o, root, path, record)
    oracle_lifecycle._publish(o, root, index, {"path": str(path), "sha256": o._sha(o._pretty(record))})
    return _prepared_result(root, path, record)


def _publication_command(url: str, commit: str, target: str, expected: str | None) -> list[str]:
    """Main moves only from its exact expected baseline; a release ref is an ordinary push."""
    if target == "refs/heads/main":
        return public_status.lease_command(url, commit, target, expected)
    return ["git", "push", url, commit + ":" + target]


def _prepared_record(root: Path, prepared: Path) -> tuple[dict, str, list[str]]:
    path = Path(prepared)
    if not path.is_absolute():
        path = root / path
    raw = o._custody_read(root, path)[1]
    record = json.loads(raw)
    payload = {key: value for key, value in record.items() if key != "prepared_sha256"}
    digest = o._sha(o._canonical(payload))
    directory = o.receipt_path(root).parent / "publication-prepared"
    if (path.parent != directory or path.name != digest + ".json" or raw != o._pretty(record)
            or record.get("kind") != "boc-prepared-git-publication-v1" or record.get("prepared_sha256") != digest
            or record.get("remote_url") != o.PUBLICATION_REMOTE
            or record.get("push_url", record.get("remote_url")) not in public_status.OWNED_REMOTES + (o.PUBLICATION_REMOTE,)
            or not re.fullmatch(r"[0-9a-f]{40}", record.get("source_commit", ""))
            or not re.fullmatch(r"refs/heads/(main|release/[0-9]+\.[0-9]+\.[0-9]+)", record.get("target_ref", ""))):
        raise o.OracleApprovalError("Publication requires its immutable owner-local prepared Git inputs")
    if "push_url" in record:
        expected = record.get("expected_remote_commit")
        if (record["target_ref"] == "refs/heads/main") != isinstance(expected, str) or (
                expected is not None and not re.fullmatch(r"[0-9a-f]{40}", expected)):
            raise o.OracleApprovalError("Prepared main publication lacks its exact expected remote baseline")
        command = _publication_command(record["push_url"], record["source_commit"], record["target_ref"], expected)
    else:  # Historical prepared records retain their original HTTPS command shape.
        command = ["git", "push", record["remote_url"], record["source_commit"] + ":" + record["target_ref"]]
    if record.get("command") != command:
        raise o.OracleApprovalError("Prepared publication Git command changed")
    # This parser is also the released-checkpoint consumer. Bind its live
    # canonical readback and exact literal mutation URL before either consumer.
    public_status.fetch_url(root)
    public_status.require_owned_transport(root, record.get("push_url", record["remote_url"]), push=True)
    return record, digest, command


@o._metadata_owner
@o._timing_boundary('publication_seconds')
def publish_prepared(root: Path, prepared: Path, *, execute=subprocess.run) -> dict:
    """Publish a captured validated SHA with Git only, independent of later authors."""
    started = time.monotonic()
    record, digest, command = _prepared_record(root, prepared)
    # The prepared candidate stays in the current history and still fast-forwards
    # both its recorded baseline and the fetched published main.
    expected = record.get("expected_remote_commit")
    extra = [("prepared expected remote main", expected)] if expected is not None else []
    try:
        retained = o.validation_contract.consume_prepared_history(root, record.get('history_checkpoint'),
                                                                   record['source_commit'], extra=extra)
    except (ValueError, KeyError, TypeError, OSError, o.OracleApprovalError):
        retained = False
    if not retained:
        o.validation_contract.require_history(root, record["source_commit"], extra=extra)
    shipment.publication_eligibility(root, record["source_commit"], record["source_tree"],
                                    record["plan"]["technical_receipt_sha256"])
    _prepared_authority(root, record)
    # A normal push rejects non-fast-forward movement and preserves server-side
    # protection. It publishes this captured SHA even while new authors work.
    def result(state, returncode):
        elapsed = time.monotonic() - started
        outcome = {"kind": "boc-git-publication-result-v1", "state": state, "status": state,
            "source_commit": record["source_commit"], "source_tree": record["source_tree"],
            "candidate_commit": record["source_commit"], "destination": record["plan"]["destination"],
            "prepared_sha256": digest, "elapsed_seconds": elapsed,
            "publication_sla_seconds": 10, "publication_sla_breached": elapsed >= 10,
            "returncode": returncode}
        if __package__:
            from . import oracle_lifecycle
        else:
            import oracle_lifecycle
        attempt = o.receipt_path(root).parent / "publication-attempts" / (uuid.uuid4().hex + ".json")
        try:
            oracle_lifecycle._publish(o, root, attempt, outcome)
        except Exception as exc:
            # The terminal Git result is already known. Preserve it even if
            # private journal cleanup fails after the remote effect completed.
            return dict(outcome, attempt_file=None, bookkeeping_error={"stage": "publication_attempt", "error": str(exc)})
        return dict(outcome, attempt_file=str(attempt))
    if "push_url" in record and public_status.push_url(root) != record["push_url"]:
        raise o.OracleApprovalError("Publication push destination changed after preparation")
    public_status.require_owned_transport(root, record.get("push_url", record["remote_url"]), push=True)
    try:
        execute(command, cwd=root, check=True)
    except (subprocess.CalledProcessError, OSError) as exc:
        exc.publication_result = result("FAILED", getattr(exc, "returncode", None))
        raise
    if "push_url" in record:
        # Read the exact remote ref back over the same destination before success.
        # A failed or mismatched readback still retains the durable attempt outcome.
        try:
            observed = public_status.remote_refs(root, record["push_url"], [record["target_ref"]], execute=execute)
            reason = None if observed.get(record["target_ref"]) == record["source_commit"] else "differs"
        except (o.OracleApprovalError, subprocess.CalledProcessError, OSError) as exc:
            reason = "unreadable: " + str(exc)
        if reason is not None:
            error = o.OracleApprovalError("Remote " + record["target_ref"] + " publication is unconfirmed ("
                                          + reason + "); read state before retrying")
            error.publication_result = result("UNCONFIRMED", 0)
            raise error
    return result("PUBLISHED", 0)


def plan(root: Path, candidate: str, release_ref: str, operation: str, *, refresh: bool = True) -> dict:
    if operation not in {"review-push", "main-promotion"}:
        raise o.OracleApprovalError("Unknown publication operation")
    # Owner direction (Cody): one version-named release branch, never IDE specific.
    if not re.fullmatch(r"release/[0-9]+\.[0-9]+\.[0-9]+", release_ref):
        raise o.OracleApprovalError("Publication requires the resolved release review ref")
    # Rewritten history is refused before any transport, then again on the
    # freshly fetched baseline, before every planned attestation, push or record.
    o.validation_contract.require_history(root, candidate)
    public_status.fetch_url(root)
    if refresh:
        o._git(root, "fetch", "origin")
    commit = o._git(root, "rev-parse", candidate + "^{commit}").strip()
    if refresh:
        o.validation_contract.require_history(root, commit)
    if (o._git(root, "branch", "--show-current").strip() != "main"
            or o._git(root, "rev-parse", "HEAD").strip() != commit
            or o._git(root, "status", "--porcelain=v1", "--untracked-files=all").strip()):
        raise o.OracleApprovalError("Publication requires the complete clean canonical-main candidate")
    if shipment.selection(root)["state"] == "NO_CHANGES":
        return {"kind": "boc-publication-plan-v1", "state": "NO_CHANGES", "candidate_commit": commit}
    receipt, raw = _source_receipt(root, commit)
    # The sealed exact-CL decision already assessed every effective receipt in
    # this immutable range. Only the fetched destination baseline can change.
    current = receipt["publication_scope"]
    if not shipment.checkpoint_path(root).exists():
        current = o._publication_scope(root, receipt["candidate_tree"])
    elif current["target_ref"] is not None and o._git(root, "rev-parse", "refs/remotes/origin/main^{commit}").strip() != current["baseline_commit"]:
        raise o.OracleApprovalError("Publication baseline changed; validate only the affected destination/range")
    if current["target_ref"] is None:
        raise o.OracleApprovalError("Publication baseline UNAVAILABLE: fetch origin/main and obtain a complete current range assessment")
    shipment.prepared_release(root, current["baseline_commit"], commit)
    # The just-committed receipt itself is outside the earlier HEAD range; it
    # adds no earlier effect. Preserve every earlier effective origin exactly.
    current = dict(current, prior_effects=[row for row in current["prior_effects"] if row["origin"] != o._sha(raw)])
    if current != receipt["publication_scope"] or current["remote_url"] not in public_status.OWNED_REMOTES:
        raise o.OracleApprovalError("Publication source range or target changed; obtain current technical review")
    o._protected_effects({"protected_effects": receipt["protected_effects"]}, current)
    result = {"kind": "boc-publication-plan-v1", "candidate_commit": commit,
              "candidate_tree": receipt["candidate_tree"], "technical_receipt_sha256": o._sha(raw),
              "publication_scope": current, "protected_effects": receipt["protected_effects"],
              "destination": {"remote_url": o.PUBLICATION_REMOTE,
                              "ref": "refs/heads/" + (release_ref if operation == "review-push" else "main")},
              "release_ref": release_ref, "operation": operation,
              "human_authority_required": operation == "main-promotion" and bool(receipt["protected_effects"]["active"])}
    return dict(result, plan_sha256=o._sha(o._canonical(result)))


def _authorization_paths(authorization) -> list[Path]:
    if authorization is None:
        return []
    return [authorization] if isinstance(authorization, Path) else list(authorization)


def _authorization_effects(root: Path, selected: dict, authorization: Path) -> set[str]:
    """An immutable exact-plan attempt contributes only its genuinely authorized subset."""
    raw = o._custody_read(root, authorization)[1]
    record = json.loads(raw)
    if record.get("kind") == "boc-direct-publication-authorization-v1":
        return _direct_authorization_effects(root, selected, record, raw)
    required = {"kind", "plan", "requested_effect_ids", "verdict", "review_status", "owner_evidence",
                "native_result", "native_evidence", "authorization_sha256"}
    if not isinstance(record, dict) or set(record) not in (required, required | {"authorization_request_sha256"}):
        raise o.OracleApprovalError("Publication authorization record has invalid fields")
    payload = {key: value for key, value in record.items() if key != "authorization_sha256"}
    requested = record.get("requested_effect_ids")
    active = {row["id"] for row in selected["protected_effects"]["active"]}
    if (raw != o._pretty(record) or record.get("kind") != "boc-publication-authorization-v1"
            or record.get("authorization_sha256") != o._sha(o._canonical(payload))
            or record.get("plan") != selected or record.get("verdict") != "APPROVED"
            or record.get("review_status") != "COMPLETE"
            or not isinstance(requested, list) or not requested or len(set(requested)) != len(requested)
            or not set(requested).issubset(active) or not record.get("owner_evidence")
            or record.get("owner_evidence") != o._files(root, list(record.get("owner_evidence", {})))):
        raise o.OracleApprovalError("Publication authority is stale, mismatched or lacks original evidence")
    evidence = record.get("native_evidence")
    if not isinstance(evidence, dict) or evidence != o._files(root, list(evidence)):
        raise o.OracleApprovalError("Publication authorization native evidence changed")
    result_path = Path(record["native_result"])
    if (result_path.name != "result.json" or result_path.parent.parent != o.receipt_path(root).parent / "runs"
            or not re.fullmatch(r"authorize-[0-9a-f]{32}", result_path.parent.name)):
        raise o.OracleApprovalError("Publication authority is outside the native authorization run")
    if "authorization_request_sha256" in record:
        request_path = result_path.parent / "authorization-request.json"
        if o._custody_name(root, request_path) not in evidence:
            raise o.OracleApprovalError("Publication authorization request lacks its original input proof")
        request = json.loads(o._custody_read(root, request_path)[1])
        if (record["authorization_request_sha256"] != o._sha(o._canonical(request))
                or request.get("plan") != selected or request.get("owner_evidence") != record["owner_evidence"]
                or request.get("requested_effect_ids") != requested):
            raise o.OracleApprovalError("Publication authorization request has a different plan/effect/evidence scope")
    result = json.loads(o._custody_read(root, result_path)[1])
    process = json.loads(o._custody_read(root, result_path.parent / "process.json")[1])
    model = json.loads(o._custody_read(root, result_path.parent / "model.json")[1])
    outcome = json.loads(o._custody_read(root, result_path.parent / "outcome.json")[1])
    inputs = json.loads(o._custody_read(root, result_path.parent / "authorization-inputs.json")[1])
    if (result.get("verdict") != "APPROVED" or result.get("review_status") != "COMPLETE"
            or result.get("plan_sha256") != selected["plan_sha256"]
            or set(result.get("authorized_effect_ids", [])) != set(requested)
            or process.get("exit_code") != 0 or model.get("reviewer_role") != "independent-oracle-approver"
            or outcome.get("outcome") != "APPROVED" or not outcome.get("reviewer_invoked")
            or inputs != {"plan": selected, "requested_effect_ids": requested,
                          "owner_evidence": record["owner_evidence"]}
            or any(o._custody_name(root, result_path.parent / name) not in evidence
                   for name in ("result.json", "process.json", "model.json", "request.txt", "authorization-inputs.json"))):
        raise o.OracleApprovalError("Publication lacks genuine complete scoped authorization")
    return set(requested)


def _covered_authorizations(root: Path, selected: dict, authorization) -> tuple[set[str], list[dict]]:
    covered, observations = set(), []
    for path in _authorization_paths(authorization):
        try:
            effects = _authorization_effects(root, selected, path)
            covered.update(effects)
            observations.append({"path": str(path), "authorized_effect_ids": sorted(effects)})
        except (o.OracleApprovalError, OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
            # Preserve stale/rejected attempts as observations. A later genuine
            # exact authorization can supply the missing scope independently.
            observations.append({"path": str(path), "error": str(exc)})
    return covered, observations


def _check_authorization(root: Path, selected: dict, authorization) -> list[str]:
    if not selected["human_authority_required"]:
        return []
    covered, observations = _covered_authorizations(root, selected, authorization)
    missing = {row["id"] for row in selected["protected_effects"]["active"]} - covered
    if missing:
        detail = "; ".join(item["error"] for item in observations if "error" in item)
        raise o.OracleApprovalError("Protected product publication requires scoped deployment authority for "
                                    + ", ".join(sorted(missing)) + (": " + detail if detail else ""))
    return [item["path"] for item in observations if "authorized_effect_ids" in item]


def _authorization_request(root: Path, candidate: str, release_ref: str, owner_path: str, *, authorization=None, effect_ids=None) -> dict:
    selected = plan(root, candidate, release_ref, "main-promotion")
    if selected.get("state") == "NO_CHANGES":
        return {"candidate_input": candidate, "release_ref_input": release_ref, "plan": selected,
                "owner_evidence": None, "prior_authorizations": [],
                "selected_effect_ids": None if effect_ids is None else sorted(set(effect_ids)),
                "requested_effect_ids": []}
    prior = o._custody_files(root, [str(path) for path in _authorization_paths(authorization)], allow_absent=True)
    owner = o._files(root, [owner_path])
    covered, _ = _covered_authorizations(root, selected, authorization) if selected.get("state") != "NO_CHANGES" else (set(), [])
    active = {row["id"] for row in selected.get("protected_effects", {}).get("active", [])}
    chosen = active if effect_ids is None else set(effect_ids)
    if not chosen.issubset(active):
        raise o.OracleApprovalError("Publication authorization selects an unknown current effect")
    return {"candidate_input": candidate, "release_ref_input": release_ref, "plan": selected,
            "owner_evidence": owner, "prior_authorizations": prior,
            "selected_effect_ids": None if effect_ids is None else sorted(chosen),
            "requested_effect_ids": sorted(chosen - covered)}


def _authorization_result(root: Path, request: dict, result: dict) -> None:
    if result.get("authorization_request_sha256") != o._sha(o._canonical(request)):
        raise o.OracleApprovalError("Observed publication authorization belongs to a different request")
    if request["plan"].get("state") == "NO_CHANGES":
        if {key: value for key, value in result.items() if key != "authorization_request_sha256"} != request["plan"]:
            raise o.OracleApprovalError("Observed publication selection changed")
    elif (result.get("requested_effect_ids") != request["requested_effect_ids"]
          or result.get("plan") != request["plan"] or result.get("owner_evidence") != request["owner_evidence"]):
        raise o.OracleApprovalError("Observed publication authority changed its plan/effect/evidence scope")


def _host_sessions_root() -> Path:
    return Path.home() / ".codex" / "sessions"


def _claude_sessions_root() -> Path:
    return Path.home() / ".claude" / "projects"


CLAUDE_HOST = "claude-code"
_AFFIRMATIVE = {"approved", "approve", "i approve", "yes", "yes, both", "yes both", "yes, approved", "yes approved"}
_WRAPPERS = ("<system-reminder", "<task-notification", "[system notification", "[subagent hand-back]",
             "<command-", "<local-command", "<user-prompt-submit-hook", "<send_user_message")


def _claude_text(entry: dict) -> list[str]:
    content = (entry.get("message") or {}).get("content")
    if not isinstance(content, list):
        return []
    return [block.get("text", "") for block in content if isinstance(block, dict) and block.get("type") == "text"]


def _claude_human_answer(entry: dict, session: str) -> str | None:
    """The exact text of a main-chain, same-session, human-typed user message, else None."""
    message = entry.get("message") or {}
    text = message.get("content")
    if (entry.get("type") != "user" or entry.get("isSidechain") is not False or entry.get("isMeta")
            or entry.get("sessionId") != session or message.get("role") != "user" or not isinstance(text, str)
            or (entry.get("origin") or {}).get("kind") != "human" or entry.get("turnOrigin") != "human"
            or "toolUseResult" in entry or "sourceToolAssistantUUID" in entry):
        return None
    if any(marker in text.lower() for marker in _WRAPPERS):
        return None
    return text


def _claude_withdrawal(text: str) -> bool:
    """The explicit withdrawal protocol: a later direct human reply beginning "Hold publication".

    Like the Codex route, which honours only structured replies, free-text conversation is
    never interpreted; the question tells the human exactly how to withdraw.
    """
    return " ".join(text.lower().split()).startswith("hold publication")


def _claude_decision(text: str) -> str:
    normalized = " ".join(text.strip().lower().rstrip(".!").split())
    return "Approved" if normalized in _AFFIRMATIVE else "Hold publication"


CLAUDE_RELEASE_HOST = "claude-code-release-instruction"
# The owner's release instructions ("approved", "ship it" and "send it" are synonymous, AGENTS.md).
_RELEASE_INSTRUCTIONS = {"approved", "ship it", "send it"}


def _claude_release_records(root: Path, host: dict) -> tuple[dict, dict]:
    """Read the owner's direct release instruction from a Claude Code session transcript.

    AGENTS.md binds the actual "approved"/"ship it"/"send it" instruction to the prepared
    release and its described effects with no further approval question.
    """
    required = {"host", "session_file", "session_id", "instruction_uuid", "records"}
    if (not isinstance(host, dict) or set(host) != required or host["host"] != CLAUDE_RELEASE_HOST
            or not re.fullmatch(r"[0-9a-f-]{36}", host["session_id"])):
        raise o.OracleApprovalError("Invalid direct Claude Code release instruction")
    entries, _later, custody = _claude_journal_range(root, host)
    if len(entries) != 1 or entries[0].get("uuid") != host["instruction_uuid"]:
        raise o.OracleApprovalError("Instruction range is not exactly the owner's release instruction")
    text = _claude_human_answer(entries[0], host["session_id"])
    if text is None or not isinstance(entries[0].get("timestamp"), str):
        raise o.OracleApprovalError("Claude Code release instruction is not a direct human-typed main-chain user message")
    normalized = " ".join(text.strip().lower().rstrip(".!").split())
    if normalized not in _RELEASE_INSTRUCTIONS:
        raise o.OracleApprovalError("Claude Code message is not an owner release instruction")
    return {"decision": "Approved", "instruction_timestamp": entries[0]["timestamp"]}, custody


def _claude_journal_range(root: Path, host: dict) -> tuple[list, list, dict]:
    """Read an exact byte range and its later suffix from a unique owned Claude Code transcript."""
    path = Path(host["session_file"])
    home = _claude_sessions_root()
    if (not path.is_absolute() or ".." in path.parts or not path.is_relative_to(home)
            or path.name != host["session_id"] + ".jsonl"
            or list(home.rglob(host["session_id"] + ".jsonl")) != [path]):
        raise o.OracleApprovalError("Instruction source is outside its unique Claude Code session journal")
    before = o._custody_read(root, path, content=False)[0]
    if before["source"].get("links"):
        raise o.OracleApprovalError("Instruction journal has a linked route")
    parent = []
    o._owner_source_walk(Path(path.anchor), str(path.parent).lstrip(os.sep), content=False,
                         directory_fd=parent, custody=True)
    descriptor = None
    try:
        descriptor = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent[0])
        original = os.fstat(descriptor)
        identity = lambda value: (value.st_dev, value.st_ino, value.st_mode, value.st_uid)
        if not stat.S_ISREG(original.st_mode) or original.st_uid != os.getuid():
            raise o.OracleApprovalError("Instruction journal is not an owned regular file")
        row = host["records"]
        if (not isinstance(row, dict) or set(row) != {"offset", "length", "sha256"}
                or type(row["offset"]) is not int or type(row["length"]) is not int
                or row["offset"] < 0 or not 0 < row["length"] <= 4_000_000):
            raise o.OracleApprovalError("Invalid Claude Code instruction byte range")
        raw = os.pread(descriptor, row["length"], row["offset"])
        if (len(raw) != row["length"] or not raw.endswith(b"\n")
                or row["offset"] and os.pread(descriptor, 1, row["offset"] - 1) != b"\n"
                or o._sha(raw) != row["sha256"]):
            raise o.OracleApprovalError("Native instruction bytes changed or are incomplete")
        entries = [json.loads(line) for line in raw.splitlines()]
        later = []
        with os.fdopen(os.dup(descriptor), "rb") as suffix:
            suffix.seek(row["offset"] + row["length"])
            while suffix.tell() < original.st_size:
                line = suffix.readline(4_000_001)
                if len(line) > 4_000_000:
                    raise o.OracleApprovalError("Native instruction suffix exceeds its bounded record size")
                if line.strip():
                    later.append(json.loads(line))
        if (identity(os.fstat(descriptor)) != identity(original)
                or identity(os.stat(path.name, dir_fd=parent[0], follow_symlinks=False)) != identity(original)
                or o._custody_read(root, path, content=False)[0] != before):
            raise o.OracleApprovalError("Native instruction route changed during consumption")
        custody = {"route": before, "identity": list(identity(original)), "records": row}
    finally:
        if descriptor is not None:
            os.close(descriptor)
        if parent:
            os.close(parent[0])
    return entries, later, custody


def _claude_host_records(root: Path, host: dict) -> tuple[dict, dict]:
    """Read a Claude Code session transcript as a native host journal (append-safe)."""
    required = {"host", "session_file", "session_id", "question_uuid", "answer_uuid", "question_text", "records"}
    if (not isinstance(host, dict) or set(host) != required or host["host"] != CLAUDE_HOST
            or not re.fullmatch(r"[0-9a-f-]{36}", host["session_id"])
            or not isinstance(host["question_text"], str) or not host["question_text"]):
        raise o.OracleApprovalError("Invalid direct Claude Code user instruction")
    entries, later, custody = _claude_journal_range(root, host)
    # The range is exactly: the question entry, non-message entries only, the answer entry.
    question, answer, between = entries[0], entries[-1], entries[1:-1]
    session = host["session_id"]
    if (len(entries) < 2 or question.get("type") != "assistant" or question.get("isSidechain") is not False
            or question.get("sessionId") != session or question.get("uuid") != host["question_uuid"]
            or host["question_text"] not in "\n".join(_claude_text(question)).splitlines()
            or answer.get("uuid") != host["answer_uuid"] or not isinstance(question.get("timestamp"), str)
            or any(item.get("type") in {"user", "assistant"} for item in between)):
        raise o.OracleApprovalError("Instruction lacks the exact Claude Code question followed by the next message")
    text = _claude_human_answer(answer, session)
    if text is None:
        raise o.OracleApprovalError("Claude Code answer is not a direct human-typed main-chain user message")
    chain = {item.get("uuid"): item for item in between if isinstance(item.get("uuid"), str)}
    cursor, seen = answer.get("parentUuid"), set()
    while cursor != question["uuid"]:
        if cursor not in chain or cursor in seen:
            raise o.OracleApprovalError("Claude Code answer does not descend from the exact question")
        seen.add(cursor)
        cursor = chain[cursor].get("parentUuid")
    parents = {item["uuid"]: item.get("parentUuid") for item in [*entries, *later]
               if isinstance(item, dict) and isinstance(item.get("uuid"), str)}
    for item in later:
        # A rewritten answer, or any later human reply that branches from the question
        # (directly or through later non-message entries) without the answer, supersedes it.
        if item.get("uuid") == host["answer_uuid"] and item != answer:
            raise o.OracleApprovalError("Native user instruction was superseded")
        reply = None if item.get("uuid") == host["answer_uuid"] else _claude_human_answer(item, session)
        if reply is None:
            continue
        if _claude_withdrawal(reply):
            raise o.OracleApprovalError("Native user instruction was superseded by a later direct human withdrawal")
        cursor, seen = item.get("parentUuid"), set()
        while isinstance(cursor, str) and cursor not in seen and cursor != host["answer_uuid"]:
            if cursor == question["uuid"]:
                raise o.OracleApprovalError("Native user instruction was superseded")
            seen.add(cursor)
            cursor = parents.get(cursor)
    return {"decision": _claude_decision(text), "question_timestamp": question["timestamp"]}, custody


def _instruction_host_records(root: Path, host: dict) -> tuple[dict, dict]:
    """Read only selected native host records; ordinary journal append is safe."""
    if isinstance(host, dict) and host.get("host") == CLAUDE_HOST:
        return _claude_host_records(root, host)
    if isinstance(host, dict) and host.get("host") == CLAUDE_RELEASE_HOST:
        return _claude_release_records(root, host)
    required = {"session_file", "thread_id", "question_call_id", "question_index", "question_text",
                "approved_answer", "user_message_id", "turn_id", "records"}
    if (not isinstance(host, dict) or set(host) != required or host["approved_answer"] != "Approved"
            or not re.fullmatch(r"[0-9a-f-]{36}", host["thread_id"])
            or type(host["question_index"]) is not int or host["question_index"] < 0):
        raise o.OracleApprovalError("Invalid direct native user instruction")
    path = Path(host["session_file"])
    home = _host_sessions_root()
    if (not path.is_absolute() or ".." in path.parts or not path.is_relative_to(home)
            or list(home.rglob("*" + host["thread_id"] + ".jsonl")) != [path]):
        raise o.OracleApprovalError("Instruction source is outside its unique native host journal")
    before = o._custody_read(root, path, content=False)[0]
    if before["source"].get("links"):
        raise o.OracleApprovalError("Instruction journal has a linked route")
    parent = []
    o._owner_source_walk(Path(path.anchor), str(path.parent).lstrip(os.sep), content=False,
                         directory_fd=parent, custody=True)
    records, descriptor = {}, None
    try:
        descriptor = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent[0])
        original = os.fstat(descriptor)
        identity = lambda value: (value.st_dev, value.st_ino, value.st_mode, value.st_uid)
        if not stat.S_ISREG(original.st_mode) or original.st_uid != os.getuid():
            raise o.OracleApprovalError("Instruction journal is not an owned regular file")
        selections = host["records"]
        if not isinstance(selections, dict) or set(selections) != {"meta", "question", "acceptance", "answer"}:
            raise o.OracleApprovalError("Instruction lacks original host record ranges")
        end = 0
        for name in ("meta", "question", "acceptance", "answer"):
            row = selections[name]
            if (not isinstance(row, dict) or set(row) != {"offset", "length", "sha256"}
                    or type(row["offset"]) is not int or type(row["length"]) is not int
                    or row["offset"] < end or not 0 < row["length"] <= 65536
                    or name == "meta" and row["offset"] != 0):
                raise o.OracleApprovalError("Invalid native instruction byte range")
            raw = os.pread(descriptor, row["length"], row["offset"])
            if (len(raw) != row["length"] or not raw.endswith(b"\n") or raw.count(b"\n") != 1
                    or row["offset"] and os.pread(descriptor, 1, row["offset"] - 1) != b"\n"
                    or o._sha(raw) != row["sha256"]):
                raise o.OracleApprovalError("Native instruction bytes changed or are incomplete")
            records[name] = json.loads(raw)
            end = row["offset"] + row["length"]
        later = []
        with os.fdopen(os.dup(descriptor), "rb") as suffix:
            suffix.seek(end)
            while suffix.tell() < original.st_size:
                line = suffix.readline(1_000_001)
                if len(line) > 1_000_000:
                    raise o.OracleApprovalError("Native instruction suffix exceeds its bounded record size")
                if not any(value.encode() in line for value in (host["question_call_id"], host["user_message_id"])):
                    continue
                event = json.loads(line); payload = event.get("payload", {})
                if (event.get("type") == "event_msg" and payload.get("type") == "item_completed"
                        and payload.get("item", {}).get("type") == "UserMessage"):
                    later.append(payload["item"])
        if (identity(os.fstat(descriptor)) != identity(original)
                or identity(os.stat(path.name, dir_fd=parent[0], follow_symlinks=False)) != identity(original)
                or o._custody_read(root, path, content=False)[0] != before):
            raise o.OracleApprovalError("Native instruction route changed during consumption")
        custody = {"route": before, "identity": list(identity(original)), "records": selections}
    finally:
        if descriptor is not None:
            os.close(descriptor)
        os.close(parent[0])
    meta, question, accepted, answer = (records[name] for name in ("meta", "question", "acceptance", "answer"))
    source = meta.get("payload", {})
    call, response, user = (item.get("payload", {}) for item in (question, accepted, answer))
    if (meta.get("type") != "session_meta" or source.get("id") != host["thread_id"]
            or source.get("thread_source") != "user" or source.get("source") != "vscode"
            or source.get("originator") != "Codex Desktop"
            or question.get("type") != "response_item" or call.get("type") != "function_call"
            or call.get("name") != "request_user_input_async" or call.get("call_id") != host["question_call_id"]
            or accepted.get("type") != "response_item" or response.get("type") != "function_call_output"
            or response.get("call_id") != host["question_call_id"] or json.loads(response.get("output", "null")) != {"accepted": True}
            or answer.get("type") != "event_msg" or user.get("type") != "item_completed"
            or user.get("thread_id") != host["thread_id"] or user.get("turn_id") != host["turn_id"]
            or user.get("item", {}).get("type") != "UserMessage" or user["item"].get("id") != host["user_message_id"]
            or not question["ordinal"] < accepted["ordinal"] < answer["ordinal"]):
        raise o.OracleApprovalError("Instruction lacks the original native question and direct UserMessage")
    questions = json.loads(call.get("arguments", "{}"))["questions"]
    chosen = questions[host["question_index"]]
    if chosen.get("title") != host["question_text"] or chosen.get("options") != ["Approved", "Hold publication"]:
        raise o.OracleApprovalError("Native prepared question differs from the bound instruction")
    content = user["item"].get("content", [])
    if len(content) != 1 or content[0].get("type") != "text":
        raise o.OracleApprovalError("Direct user instruction content is unavailable")
    text = content[0].get("text", "").strip()
    opening, closing = "<send_user_message_question_reply>", "</send_user_message_question_reply>"
    if not text.startswith(opening) or not text.endswith(closing):
        raise o.OracleApprovalError("Derived prose is not a native user question reply")
    replies = json.loads(text[len(opening):-len(closing)])
    if (not isinstance(replies, list) or len(replies) != 1 or set(replies[0]) != {"questionItemId", "question", "answer"}
            or json.loads(replies[0]["questionItemId"]) != ["request_user_input_async", host["question_call_id"], host["question_index"]]
            or replies[0]["question"] != host["question_text"]
            or replies[0]["answer"] not in {"Approved", "Hold publication"}):
        raise o.OracleApprovalError("Native user reply has a different question, call or decision")
    for item in later:
        contents = item.get("content", [])
        changed = "".join(row.get("text", "") for row in contents).strip()
        if item.get("id") == host["user_message_id"] and changed != text:
            raise o.OracleApprovalError("Native user instruction was superseded")
        if changed.startswith(opening) and changed.endswith(closing):
            for reply in json.loads(changed[len(opening):-len(closing)]):
                if reply.get("questionItemId") == replies[0]["questionItemId"] and reply != replies[0]:
                    raise o.OracleApprovalError("Native user instruction was superseded")
    return {"decision": replies[0]["answer"], "question_timestamp": question["timestamp"]}, custody


def _claude_question(root: Path, approved: dict, identities: list[str]) -> str:
    """One exact question naming every binding a human must see."""
    version = json.loads(o._git_bytes(root, "show", approved["candidate_commit"] + ":package.json"))["version"]
    active = sorted(row["id"] for row in approved["protected_effects"]["active"] if row["id"] in identities)
    return (f"Do you approve publishing BOS Operations Center {version} to main from {approved['release_ref']} "
            f"at commit {approved['candidate_commit']} (tree {approved['candidate_tree']}, plan "
            f"{approved['plan_sha256']}) with protected effects {', '.join(active)}? Reply Approved or Hold publication; "
            "a later Hold publication reply withdraws approval.")


def _instruction_question(root: Path, approved: dict, identities: list[str], pr: int | None) -> str:
    version = json.loads(o._git_bytes(root, "show", approved["candidate_commit"] + ":package.json"))["version"]
    if pr is None:
        # SSH publication has no pull request: name the exact verified release ref and commit.
        effects = sorted((row for row in approved["protected_effects"]["active"] if row["id"] in identities), key=lambda row: row["id"])
        return (f"May I publish {version} from {approved['release_ref']} at {approved['candidate_commit']} "
                f"(tree {approved['candidate_tree']}) to main with these exact protected effects: "
                + o._canonical(effects).decode() + "? This decision covers repository publication; service deployment remains separate.")
    url = "https://github.com/" + public_status.REPOSITORY + "/pull/" + str(pr)
    if identities == ["codex-invalid-refresh-handoff-removal"]:
        return (f"May I include the additional OAuth contract change in the {version} repository publication from PR #{pr} ({url})? "
                "Rejected refreshes would require HTTP 400 invalid_grant with no access, refresh or ID token fields, "
                "replacing the temporary Codex handoff response. Technical review and required checks passed. "
                "This decision covers repository publication; service deployment remains separate.")
    effects = sorted((row for row in approved["protected_effects"]["active"] if row["id"] in identities), key=lambda row: row["id"])
    return (f"May I publish {version} from PR #{pr} ({url}) with these exact protected effects: "
            + o._canonical(effects).decode() + "? This decision covers repository publication; service deployment remains separate.")


def _instruction_binding_contents(root: Path, selected: dict, owner_path: str, requested: list[str]) -> dict:
    instruction = json.loads(o._custody_read(root, owner_path)[1])
    if (not isinstance(instruction, dict) or set(instruction) != {"kind", "prepared_plan", "prepared_review", "effect_ids", "host_message"}
            or instruction["kind"] != "boc-direct-publication-instruction-input-v1"
            or not isinstance(instruction["effect_ids"], list) or not instruction["effect_ids"]
            or len(set(instruction["effect_ids"])) != len(instruction["effect_ids"])
            or not set(requested).issubset(instruction["effect_ids"])):
        raise o.OracleApprovalError("Publication requires exact native direct-human instruction evidence")
    reference = instruction["prepared_plan"]
    if not isinstance(reference, dict) or set(reference) != {"path", "sha256"}:
        raise o.OracleApprovalError("Instruction lacks its original prepared plan")
    plan_fact, raw = o._custody_read(root, reference["path"])
    approved = json.loads(raw)
    if (o._sha(raw) != reference["sha256"] or approved.get("plan_sha256") != o._sha(o._canonical(
            {key: value for key, value in approved.items() if key != "plan_sha256"}))):
        raise o.OracleApprovalError("Original prepared instruction plan changed")
    origin_raw = o._custody_read(root, o._technical_archive(root, approved["technical_receipt_sha256"]))[1]
    origin = json.loads(origin_raw)
    o._shape(origin); o._archived_origin(root, origin)
    if (o._sha(origin_raw) != approved["technical_receipt_sha256"]
            or origin["candidate_tree"] != approved["candidate_tree"]
            or origin["publication_scope"] != approved["publication_scope"]
            or origin["protected_effects"] != approved["protected_effects"]
            or o._git(root, "rev-parse", approved["candidate_commit"] + "^{tree}").strip() != approved["candidate_tree"]
            or approved.get("operation") != "main-promotion" or not approved.get("human_authority_required")
            or any(approved.get(key) != selected.get(key) for key in ("kind", "destination", "release_ref", "operation"))
            or approved["destination"] != {"remote_url": o.PUBLICATION_REMOTE, "ref": "refs/heads/main"}):
        raise o.OracleApprovalError("Instruction has a different original technical scope or publication destination")
    if subprocess.run(["git", "merge-base", "--is-ancestor", approved["candidate_commit"], selected["candidate_commit"]],
                      cwd=root, capture_output=True).returncode:
        raise o.OracleApprovalError("Instruction candidate is outside the reviewed publication history")
    def effects(plan):
        # Prose reporting permission status can change; the actual boundary and
        # every consumed contract/source identity remain exact.
        return {row["id"]: {**{key: value for key, value in row.items() if key not in {"description", "paths", "inputs"}},
                            "paths": sorted(row["paths"]), "inputs": sorted(row["inputs"], key=lambda item: item["path"])}
                for row in plan["protected_effects"]["active"]}
    original, current = effects(approved), effects(selected)
    if any(identity not in original or current.get(identity) != original[identity] for identity in instruction["effect_ids"]):
        raise o.OracleApprovalError("Instruction's protected effect or consumed source changed")
    assets = ("clients", "products", "source", "contracts", "scripts", "package.json", "package-lock.json",
              "package-manifest.json", "skill-release-manifest.json")
    if o._git(root, "diff", "--name-only", approved["candidate_commit"], selected["candidate_commit"], "--", *assets).strip():
        raise o.OracleApprovalError("Prepared product assets changed after the instruction question")
    review_reference = instruction["prepared_review"]
    if not isinstance(review_reference, dict) or set(review_reference) != {"path", "sha256"}:
        raise o.OracleApprovalError("Instruction lacks the pre-question native PR preparation")
    review_path = Path(review_reference["path"])
    captured, _, _ = _prepared_record(root, review_path)
    review_fact, review_raw = o._custody_read(root, review_path)
    admission = captured.get("remote_admission") or {}
    if (o._sha(review_raw) != review_reference["sha256"] or captured["source_commit"] != approved["candidate_commit"]
            or captured["source_tree"] != approved["candidate_tree"]
            or captured["plan"]["technical_receipt_sha256"] != approved["technical_receipt_sha256"]
            or captured["plan"]["operation"] != "review-push" or captured["plan"]["release_ref"] != approved["release_ref"]
            or admission.get("source_commit") != approved["candidate_commit"] or admission.get("source_tree") != approved["candidate_tree"]
            or not (admission.get("kind") == "boc-remote-validation-admission-v2"
                    and admission.get("release_ref") == approved["release_ref"] and "pr" not in admission
                    or type(admission.get("pr")) is int and admission["pr"] > 0)):
        raise o.OracleApprovalError("Native question has a different prepared PR, release or effect scope")
    host = instruction["host_message"]
    release_instruction = isinstance(host, dict) and host.get("host") == CLAUDE_RELEASE_HOST
    if not release_instruction and host["question_text"] != (
            _claude_question(root, approved, instruction["effect_ids"])
            if isinstance(host, dict) and host.get("host") == CLAUDE_HOST
            else _instruction_question(root, approved, instruction["effect_ids"], admission.get("pr"))):
        raise o.OracleApprovalError("Native question has a different prepared PR, release or effect scope")
    decision, custody = _instruction_host_records(root, host)
    if release_instruction:
        # The owner's release instruction covers the prepared release, including later repair
        # and revalidation; it must postdate the published baseline it releases from.
        baseline = approved["publication_scope"]["baseline_commit"]
        baseline_time = int(o._git(root, "show", "-s", "--format=%ct", baseline).strip())
        given = datetime.fromisoformat(decision["instruction_timestamp"].replace("Z", "+00:00")).timestamp()
        if given <= baseline_time:
            raise o.OracleApprovalError("Release instruction predates the published baseline it would release from")
    else:
        question_time = datetime.fromisoformat(decision["question_timestamp"].replace("Z", "+00:00")).timestamp()
        if max(Path(reference["path"]).stat().st_mtime, review_path.stat().st_mtime) > question_time:
            raise o.OracleApprovalError("Instruction plan was not prepared before its native question")
    return {"decision": decision["decision"], "approved_plan_sha256": approved["plan_sha256"],
            "prepared_plan_custody": plan_fact, "prepared_review_custody": review_fact, "host_custody": custody,
            "effect_ids": instruction["effect_ids"]}


def _instruction_binding(root: Path, selected: dict, owner_path: str, requested: list[str]) -> dict:
    try:
        return _instruction_binding_contents(root, selected, owner_path, requested)
    except (KeyError, TypeError, IndexError, AttributeError, ValueError, OverflowError) as exc:
        raise o.OracleApprovalError("Native direct-human instruction fields are malformed") from exc


def _direct_authorization_effects(root: Path, selected: dict, record: dict, raw: bytes) -> set[str]:
    required = {"kind", "plan", "requested_effect_ids", "verdict", "review_status", "owner_evidence",
                "native_result", "native_evidence", "authorization_request_sha256", "instruction_binding", "authorization_sha256"}
    requested, owner = record.get("requested_effect_ids"), record.get("owner_evidence")
    if (set(record) != required or raw != o._pretty(record)
            or record["authorization_sha256"] != o._sha(o._canonical({k:v for k,v in record.items() if k != "authorization_sha256"}))
            or record["plan"] != selected or record["verdict"] != "APPROVED" or record["review_status"] != "COMPLETE"
            or not isinstance(requested, list) or not requested or len(set(requested)) != len(requested)
            or not set(requested).issubset({row["id"] for row in selected["protected_effects"]["active"]})
            or not isinstance(owner, dict) or len(owner) != 1 or owner != o._files(root, list(owner))):
        raise o.OracleApprovalError("Direct publication authority is stale, mismatched or lacks original evidence")
    binding = _instruction_binding(root, selected, next(iter(owner)), requested)
    evidence, path = record["native_evidence"], Path(record["native_result"])
    names = ("result.json", "authorization-inputs.json", "authorization-request.json", "instruction-binding.json")
    if (binding != record["instruction_binding"] or binding["decision"] != "Approved"
            or path.name != "result.json" or path.parent.parent != o.receipt_path(root).parent / "runs"
            or not re.fullmatch(r"authorize-[0-9a-f]{32}", path.parent.name)
            or not isinstance(evidence, dict) or evidence != o._files(root, list(evidence))
            or any(o._custody_name(root, path.parent / name) not in evidence for name in names)):
        raise o.OracleApprovalError("Direct publication instruction custody changed")
    result = json.loads(o._custody_read(root, path)[1])
    request = json.loads(o._custody_read(root, path.parent / "authorization-request.json")[1])
    outcome = json.loads(o._custody_read(root, path.parent / "outcome.json")[1])
    if (result != {"authority_source": "native-direct-user-instruction", "decision": "Approved",
                   "plan_sha256": selected["plan_sha256"], "authorized_effect_ids": requested}
            or record["authorization_request_sha256"] != o._sha(o._canonical(request))
            or request["plan"] != selected or request["owner_evidence"] != owner or request["requested_effect_ids"] != requested
            or outcome.get("outcome") != "APPROVED" or outcome.get("reviewer_invoked")):
        raise o.OracleApprovalError("Publication lacks its genuine native user-instruction binding")
    return set(requested)


@o._serialized_review(request_binding=_authorization_request, result_validator=_authorization_result)
def authorize(root: Path, candidate: str, release_ref: str, owner_path: str, *, authorization=None, effect_ids=None) -> dict:
    request_binding = _authorization_request(root, candidate, release_ref, owner_path,
                                             authorization=authorization, effect_ids=effect_ids)
    request_digest = o._sha(o._canonical(request_binding))
    selected = request_binding["plan"]
    if selected.get("state") == "NO_CHANGES":
        return dict(selected, authorization_request_sha256=request_digest)
    covered, observations = _covered_authorizations(root, selected, authorization)
    active = {row["id"] for row in selected["protected_effects"]["active"]}
    chosen = active if effect_ids is None else set(effect_ids)
    if not chosen.issubset(active):
        raise o.OracleApprovalError("Publication authorization selects an unknown current effect")
    requested = sorted(chosen - covered)
    if not requested:
        return {"verdict": "APPROVED", "review_status": "COMPLETE", "requested_effect_ids": [],
                "plan": selected, "owner_evidence": request_binding["owner_evidence"],
                "authorization_request_sha256": request_digest,
                "summary": "All selected current effects already have exact authority", "prior_attempts": observations}
    owner = o._files(root, [owner_path])
    original = o._custody_read(root, o._technical_archive(root, selected["technical_receipt_sha256"]))[1]
    request = {"plan": selected, "requested_effect_ids": requested, "owner_evidence": owner}
    o._atomic_write(o._RUN.get() / "authorization-inputs.json", o._pretty(request))
    o._atomic_write(o._RUN.get() / "authorization-request.json", o._pretty(request_binding))
    binding = _instruction_binding(root, selected, owner_path, requested)
    result = {"authority_source": "native-direct-user-instruction", "decision": binding["decision"],
              "plan_sha256": selected["plan_sha256"],
              "authorized_effect_ids": requested if binding["decision"] == "Approved" else []}
    o._atomic_write(o._RUN.get() / "instruction-binding.json", o._pretty(binding))
    o._atomic_write(o._RUN.get() / "result.json", o._pretty(result))
    if (_authorization_request(root, candidate, release_ref, owner_path, authorization=authorization, effect_ids=effect_ids) != request_binding
            or plan(root, candidate, release_ref, "main-promotion") != selected or owner != o._files(root, [owner_path])):
        raise o.OracleApprovalError("Publication authorization inputs changed")
    if o._custody_read(root, o._technical_archive(root, selected["technical_receipt_sha256"]))[1] != original:
        raise o.OracleApprovalError("Original technical receipt changed during authority assessment")
    run = o._RUN.get()
    if _instruction_binding(root, selected, owner_path, requested) != binding:
        raise o.OracleApprovalError("Native user instruction changed during binding")
    payload = {"kind": "boc-direct-publication-authorization-v1", "plan": selected,
               "authorization_request_sha256": request_digest,
               "requested_effect_ids": requested, "verdict": "APPROVED" if binding["decision"] == "Approved" else "REJECTED",
               "review_status": "COMPLETE", "owner_evidence": owner, "instruction_binding": binding,
               "native_result": str(run / "result.json"),
               "native_evidence": o._files(root, [str(run / name) for name in ("result.json", "instruction-binding.json", "authorization-inputs.json", "authorization-request.json")])}
    record = dict(payload, authorization_sha256=o._sha(o._canonical(payload)))
    path = o.receipt_path(root).parent / "publication" / (record["authorization_sha256"] + ".json")
    # Every completed attempt has a separate immutable content-addressed record;
    # execution failures also retain their native run and actual outcome.
    o._atomic_write(path, o._pretty(record))
    if binding["decision"] != "Approved":
        raise o.OracleCandidateRejected("Publication instruction is Hold publication")
    return dict(record, path=str(path), prior_attempts=observations)


def publish(root: Path, candidate: str, release_ref: str, operation: str, *,
            authorization=None, execute=subprocess.run, read=None, refresh: bool = True) -> dict:
    """Direct SSH Git publication: review push or exact-baseline main fast-forward."""
    selected = plan(root, candidate, release_ref, operation, refresh=refresh)
    if selected.get("state") == "NO_CHANGES":
        return selected
    _check_authorization(root, selected, authorization)
    url = public_status.push_url(root)
    if operation == "review-push":
        # CI reads the exact-commit approval attestation before the ref update.
        public_status.publish_attestation(root, selected, execute=execute)
        ref = "refs/heads/" + release_ref
        current = public_status.remote_refs(root, url, [ref], execute=execute).get(ref)
        if current != selected["candidate_commit"]:
            public_status.push_ref(root, url, selected["candidate_commit"], ref, current, execute=execute)
        return selected
    baseline = selected["publication_scope"]["baseline_commit"]
    if public_status.remote_refs(root, url, ["refs/heads/main"], execute=execute).get("refs/heads/main") != baseline:
        raise o.OracleApprovalError("Publication remote main moved from the validated baseline")
    # Main promotion always requires the exact release ref and its successful exact-source CI.
    _remote_admission(root, selected, execute=execute, read=read)
    # Recheck immediately before the product effect.
    if plan(root, candidate, release_ref, operation, refresh=refresh) != selected:
        raise o.OracleApprovalError("Publication plan changed before promotion")
    _check_authorization(root, selected, authorization)
    public_status.push_ref(root, url, selected["candidate_commit"], "refs/heads/main", baseline, execute=execute)
    if shipment.checkpoint_path(root).exists():
        shipment.record_released(root, selected["candidate_commit"], selected["candidate_commit"])
    return selected


def question(root: Path, candidate: str, release_ref: str, prepared_review: Path, output: Path, *,
             refresh: bool = True) -> dict:
    """Write the exact main-promotion plan and question record, then return the question."""
    selected = plan(root, candidate, release_ref, "main-promotion", refresh=refresh)
    if selected.get("state") == "NO_CHANGES" or not selected["human_authority_required"]:
        raise o.OracleApprovalError("This main promotion has no protected effect requiring a question")
    review, _, _ = _prepared_record(root, prepared_review)
    if (review["source_commit"] != selected["candidate_commit"] or review["plan"]["operation"] != "review-push"
            or review["plan"]["release_ref"] != release_ref
            or (review.get("remote_admission") or {}).get("kind") != "boc-remote-validation-admission-v2"):
        raise o.OracleApprovalError("Question requires the exact admitted review-push preparation")
    output.mkdir(parents=True, exist_ok=True)
    plan_path = output / ("main-plan-" + selected["plan_sha256"] + ".json")
    plan_path.write_bytes(o._pretty(selected))
    effects = sorted(row["id"] for row in selected["protected_effects"]["active"])
    text = _claude_question(root, selected, effects)
    record = {"kind": "boc-claude-publication-question-v1", "question_text": text, "effect_ids": effects,
              "prepared_plan": {"path": str(plan_path), "sha256": o._sha(plan_path.read_bytes())},
              "prepared_review": {"path": str(prepared_review), "sha256": o._sha(Path(prepared_review).read_bytes())}}
    path = output / ("question-" + selected["plan_sha256"] + ".json")
    path.write_bytes(o._pretty(record))
    return dict(record, question_file=str(path))


def instruction(root: Path, question_file: Path, session_file: Path, output: Path, *,
                instruction_uuid: str | None = None) -> dict:
    """Bind the human answer that directly follows the exact question in a Claude Code transcript,
    or, with instruction_uuid, the owner's direct release instruction message."""
    asked = json.loads(Path(question_file).read_bytes())
    if asked.get("kind") != "boc-claude-publication-question-v1":
        raise o.OracleApprovalError("Instruction requires a generated publication question record")
    raw = Path(session_file).read_bytes()
    offsets, position = [], 0
    for line in raw.splitlines(keepends=True):
        offsets.append((position, line)); position += len(line)
    if instruction_uuid is not None:
        found = [(start, line) for start, line in offsets if json.loads(line).get("uuid") == instruction_uuid]
        if len(found) != 1:
            raise o.OracleApprovalError("The release instruction was not found exactly once in the session transcript")
        start, line = found[0]
        host = {"host": CLAUDE_RELEASE_HOST, "session_file": str(Path(session_file).absolute()),
                "session_id": Path(session_file).stem, "instruction_uuid": instruction_uuid,
                "records": {"offset": start, "length": len(line), "sha256": o._sha(line)}}
        decision, _ = _claude_release_records(root, host)
        value = {"kind": "boc-direct-publication-instruction-input-v1", "prepared_plan": asked["prepared_plan"],
                 "prepared_review": asked["prepared_review"], "effect_ids": asked["effect_ids"], "host_message": host}
        Path(output).parent.mkdir(parents=True, exist_ok=True)
        Path(output).write_bytes(o._pretty(value))
        return {"instruction_file": str(output), "decision": decision["decision"], "instruction_uuid": instruction_uuid}
    found = None
    for index, (start, line) in enumerate(offsets):
        entry = json.loads(line)
        if entry.get("type") == "assistant" and asked["question_text"] in "\n".join(_claude_text(entry)).splitlines():
            found = index
    if found is None:
        raise o.OracleApprovalError("The exact question was not found in the session transcript")
    following = next((index for index in range(found + 1, len(offsets))
                      if json.loads(offsets[index][1]).get("type") in {"user", "assistant"}), None)
    if following is None:
        raise o.OracleApprovalError("No answer follows the exact question yet")
    start, end = offsets[found][0], offsets[following][0] + len(offsets[following][1])
    question_entry, answer_entry = json.loads(offsets[found][1]), json.loads(offsets[following][1])
    host = {"host": CLAUDE_HOST, "session_file": str(Path(session_file).absolute()),
            "session_id": Path(session_file).stem, "question_uuid": question_entry.get("uuid"),
            "answer_uuid": answer_entry.get("uuid"), "question_text": asked["question_text"],
            "records": {"offset": start, "length": end - start, "sha256": o._sha(raw[start:end])}}
    decision, _ = _claude_host_records(root, host)
    value = {"kind": "boc-direct-publication-instruction-input-v1", "prepared_plan": asked["prepared_plan"],
             "prepared_review": asked["prepared_review"], "effect_ids": asked["effect_ids"], "host_message": host}
    Path(output).parent.mkdir(parents=True, exist_ok=True)
    Path(output).write_bytes(o._pretty(value))
    return {"instruction_file": str(output), "decision": decision["decision"], "question_uuid": host["question_uuid"],
            "answer_uuid": host["answer_uuid"]}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["plan", "prepare", "publish", "push", "authorize", "merge", "question", "instruction"])
    parser.add_argument("--candidate", default="HEAD")
    parser.add_argument("--release-ref")
    parser.add_argument("--prepared", type=Path)
    parser.add_argument("--operation", choices=["review-push", "main-promotion"], default="main-promotion")
    parser.add_argument("--authorization", type=Path, action="append", default=[])
    parser.add_argument("--owner-evidence")
    parser.add_argument("--effect-id", action="append", default=None)
    parser.add_argument("--question", type=Path)
    parser.add_argument("--session-file", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--instruction-uuid")
    args = parser.parse_args(argv)
    root = o.repository_root()
    try:
        if args.command == "instruction":
            if not (args.question and args.session_file and args.output):
                raise o.OracleApprovalError("instruction requires --question, --session-file and --output")
            print(json.dumps(instruction(root, args.question, args.session_file, args.output,
                                         instruction_uuid=args.instruction_uuid), indent=2, sort_keys=True))
            return 0
        if args.command in {"publish", "push", "merge"}:
            if args.prepared is None:
                raise o.OracleApprovalError("Complete validation with prepare, then publish --prepared <record>")
            result = publish_prepared(root, args.prepared)
        elif not args.release_ref:
            raise o.OracleApprovalError("Validation preparation requires the resolved release ref")
        elif args.command == "question":
            if not (args.prepared and args.output):
                raise o.OracleApprovalError("question requires --prepared <review-push record> and --output <directory>")
            result = question(root, args.candidate, args.release_ref, args.prepared, args.output)
        elif args.command == "plan":
            result = plan(root, args.candidate, args.release_ref, args.operation)
        elif args.command == "prepare":
            result = prepare(root, args.candidate, args.release_ref, args.operation,
                             authorization=args.authorization)
        elif args.command == "authorize":
            if not args.owner_evidence:
                raise o.OracleApprovalError("Scoped direct-human evidence is required for publication authorization")
            result = authorize(root, args.candidate, args.release_ref, args.owner_evidence,
                               authorization=args.authorization, effect_ids=args.effect_id)
        print(json.dumps(result, indent=2, sort_keys=True))
        return 0
    except (o.OracleApprovalError, OSError, ValueError, subprocess.CalledProcessError) as exc:
        if hasattr(exc, "publication_result"):
            print(json.dumps(exc.publication_result, indent=2, sort_keys=True))
        print(str(exc), file=o.sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
