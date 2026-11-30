"""Vitr runner `node-complete`: `node --test` where only a complete pass counts.

A target passes only when it ran at least one test and every test passed: a
failing, cancelled, skipped or TODO test, an empty run, or a missing, repeated or
contradictory summary fails the target.
"""

from __future__ import annotations

import os
import re
import subprocess

OUTPUT_TAIL = 4000
COUNTS = ("tests", "pass", "fail", "cancelled", "skipped", "todo")
# Any top-level summary line for a counted field, whatever its value; the value is checked apart.
SUMMARY = re.compile(r"^# (" + "|".join(COUNTS) + r")\b(.*)$", re.MULTILINE)
COUNT = re.compile(r"^ (0|[1-9][0-9]*)$")


def empty_file(output: str, target: str) -> bool:
    """A top-level result named after the target with no nested results: a file that declared
    no tests. Node 20 wraps every file in such a result, named by the target as given or by its
    absolute path, so nested results mean a real run."""
    name = re.escape(re.sub(r"^(?:\./)+", "", target))
    wrapper = re.search(r"^(?:not )?ok \d+ - (?:.*/)?" + name + r"$", output, re.MULTILINE)
    nested = re.search(r"^\s+(?:not )?ok \d+ - ", output, re.MULTILINE)
    return bool(wrapper) and not nested


def judge(returncode: int, output: str, target: str) -> tuple[str, dict[str, int], list[str]]:
    """The outcome of one node --test run from its exit code and TAP summary.

    Node reports a file that declares no tests as one passing test named after
    the file with nothing nested under it, which is an empty run.
    """
    counts: dict[str, int] = {}
    problems = []
    for name, rest in SUMMARY.findall(output):
        if name in counts:
            problems.append(f"the run printed more than one {name} summary")
        number = COUNT.match(rest)
        if not number:
            problems.append(f"the {name} summary is malformed")
            counts.setdefault(name, -1)
            continue
        counts[name] = int(number.group(1))
    missing = [name for name in COUNTS if name not in counts]
    if missing:
        problems.append("the run printed no complete summary (missing " + ", ".join(missing) + ")")
    else:
        if counts["tests"] == 0 or empty_file(output, target):
            problems.append("no tests ran")
        for name in ("fail", "cancelled", "skipped", "todo"):
            if counts[name]:
                problems.append(f"{counts[name]} {name}")
        if counts["pass"] != counts["tests"]:
            problems.append(f"{counts['pass']} of {counts['tests']} passed")
    if returncode != 0:
        problems.append(f"exit {returncode}")
    return ("failed" if problems else "passed"), counts, problems


def node_complete(config, target: str) -> dict:
    command = ["node", "--test", "--test-reporter=tap", target]
    # A parent node --test run sets NODE_TEST_CONTEXT, which would make this run report to
    # that parent instead of printing its own summary. An OSError (node missing) reaches
    # Vitr, which reports the test step as ERROR.
    environment = {key: value for key, value in os.environ.items() if key != "NODE_TEST_CONTEXT"}
    done = subprocess.run(command, cwd=config.root, capture_output=True, text=True, env=environment)
    output = done.stdout + done.stderr
    outcome, counts, problems = judge(done.returncode, output, target)
    return {"outcome": outcome, "exit": done.returncode, "counts": counts, "problems": problems,
            "output": output[-OUTPUT_TAIL:]}
