"""Runs tools/ship.py's main with its Git runner replaced by an in-process fake.

argv: <tools folder> <state.json> <ship arguments...>. The state models the one checkout ship
reads: its branch, clean or dirty status, HEAD and its tree, the origin/main a fetch yields,
whether HEAD contains it, origin's URL and HEAD's message. Every Git call is appended to the
state's "calls"; no repository is read or created. The bundle step returns stub bytes that
advertise refs/heads/candidate at HEAD.
"""

import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, sys.argv[1])
import ship  # noqa: E402

STATE = Path(sys.argv[2])
state = json.loads(STATE.read_text(encoding="utf-8"))
state.setdefault("calls", [])


def answer(args):
    args = list(args)
    head, fetched = state["head"], state["origin_main"]
    if args == ["rev-parse", "--show-toplevel"]:
        return 0, state["toplevel"]
    if args == ["rev-parse", "--abbrev-ref", "HEAD"]:
        return 0, state["branch"]
    if args[:1] == ["status"]:
        return 0, "?? dirty.txt\n" if state["dirty"] else ""
    if args[:1] == ["fetch"]:
        return 0, ""
    if args == ["rev-parse", "--verify", "HEAD^{commit}"]:
        return 0, head
    if args == ["rev-parse", "--verify", "refs/remotes/origin/main^{commit}"]:
        return 0, fetched
    if args == ["merge-base", "--is-ancestor", fetched, head]:
        return (0 if state["contains_origin"] else 1), ""
    if args == ["remote", "get-url", "origin"]:
        return 0, state["origin_url"]
    if args == ["log", "-1", "--format=%B", head]:
        return 0, state["subject"] + "\n"
    if args == ["log", "-1", "--format=%s", head]:
        return 0, state["subject"]
    if args == ["rev-parse", head + "^{tree}"]:
        return 0, state["tree"]
    return 128, f"fatal: the fake does not model git {' '.join(args)}"


def run_git(repo, args, *, input=None, text=True, check=True):
    state["calls"].append(list(args))
    code, out = answer(args)
    done = subprocess.CompletedProcess(["git", *args], code, out if text else out.encode(),
                                       "" if code == 0 else out)
    if check and code:
        raise subprocess.CalledProcessError(code, done.args, done.stdout, done.stderr)
    return done


def bundle(repo, commit, base):
    state["calls"].append(["bundle", commit, base])
    return f"# v2 git bundle\n{commit} refs/heads/candidate\n\nPACK-stub".encode()


ship.run_git = run_git
ship.bundle = bundle
try:
    code = ship.main(sys.argv[3:])
finally:
    STATE.write_text(json.dumps(state), encoding="utf-8")
raise SystemExit(code)
