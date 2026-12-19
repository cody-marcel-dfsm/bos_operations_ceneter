#!/usr/bin/env python3
"""Ship canonical main's committed HEAD to Operations Center's build on the build host.

ship      on clean canonical main whose HEAD contains the fetched origin/main, submit HEAD to
          the build service and observe the build to its terminal status.
--resume  observe an existing ticket again: GET first, as the host requires after a lost
          response; only a 404 (the host never recorded the upload) re-sends the ticket's
          stored, byte-identical request under the same id.

The build runs Operations Center's categories and then its own release:prepare and
release:publish on the code line, where the implementation's Vitr receipt already is. Nothing
here uploads review material. The observation deadline is this client's waiting limit only; the host keeps
the build's SLA clock from its original admission.

Wire contract: the build host's published client, admission host-owned-deterministic-source-v1.
The configuration (~/.config/bos-build/client.json: endpoint, certificate_sha256, token) is the
machine's existing build client enrollment; the token never leaves the authenticated request.
"""

from __future__ import annotations

import argparse
import hashlib
import math
import http.client
import json
import os
import re
import socket
import ssl
import subprocess
import sys
import threading
import time
import urllib.parse
import uuid
from pathlib import Path

ADMISSION = "host-owned-deterministic-source-v1"
IN_PROGRESS = ("QUEUED", "PENDING", "RUNNING", "ADMITTING")
CONFIG = Path.home() / ".config/bos-build/client.json"
TICKETS = Path.home() / ".config/bos-build/tickets"
MAX_REQUEST = 65536
MAX_RESPONSE = 16 * 1024 * 1024
# A bearer token is one run of visible ASCII: anything else is refused before any connection.
TOKEN = re.compile(r"[\x21-\x7e]+")


class ShipError(Exception):
    pass


class HTTPStatus(ShipError):
    def __init__(self, status: int, body: str):
        super().__init__(f"Build service HTTP {status}: {body[:2000]}")
        self.status = status


def run_git(repo: Path, args, *, input=None, text: bool = True, check: bool = True) -> subprocess.CompletedProcess:
    """Every Git command ship runs goes through this one runner, against the one checkout."""
    return subprocess.run(["git", "--no-replace-objects", "-C", str(repo), *args], check=check, input=input,
                          capture_output=True, text=text, timeout=600)


def git(repo: Path, *args: str) -> str:
    return run_git(repo, args).stdout.strip()


def resolve(host: str, port: int, deadline: float) -> list:
    """Name resolution bounded by the absolute monotonic deadline.

    getaddrinfo honours no socket timeout, so it runs on a daemon thread and the exchange stops
    waiting for it at the deadline."""
    found: dict = {}

    def lookup():
        try:
            found["addresses"] = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except OSError as error:
            found["error"] = error
    worker = threading.Thread(target=lookup, daemon=True)
    worker.start()
    worker.join(max(0.0, deadline - time.monotonic()))
    if worker.is_alive():
        raise ShipError("Build service request deadline passed while resolving the host")
    if "error" in found:
        raise ShipError(f"Build service unreachable: {type(found['error']).__name__}")
    return found["addresses"]


class Client:
    def __init__(self, config: dict):
        if set(config) - {"endpoint", "certificate_sha256", "token"} or not all(
                isinstance(config.get(key), str) and config[key] for key in ("endpoint", "certificate_sha256", "token")):
            raise ShipError("The build client configuration needs endpoint, certificate_sha256 and token")
        if not TOKEN.fullmatch(config["token"]):
            raise ShipError("The build client token is malformed")
        try:
            url = urllib.parse.urlsplit(config["endpoint"])
            port = url.port  # Parsed here, so a malformed port never reaches a later error's text.
        except ValueError:
            raise ShipError("The build endpoint must be an HTTPS origin") from None
        if (url.scheme != "https" or not url.hostname or url.path not in ("", "/") or url.username or url.query
                or url.fragment or port == 0):
            raise ShipError("The build endpoint must be an HTTPS origin")
        self.config, self.url = config, url

    def redact(self, value):
        """A decoded host value with the token removed wherever the host repeats it.

        It runs after decoding, so no escape in the host's encoding can carry the token past it.
        """
        token = self.config["token"]
        if isinstance(value, str):
            return value.replace(token, "[token]")
        if isinstance(value, list):
            return [self.redact(item) for item in value]
        if isinstance(value, dict):
            return {self.redact(key): self.redact(item) for key, item in value.items()}
        return value

    def request(self, path: str, body=None, headers=None, deadline: float | None = None) -> dict:
        """One authenticated exchange, ended outright at the absolute monotonic deadline when one is given."""
        end = time.monotonic() + 600.0 if deadline is None else min(time.monotonic() + 600.0, deadline)
        if end - time.monotonic() <= 0:
            raise ShipError("Build service request deadline passed before it started")
        port = self.url.port or 443
        addresses = resolve(self.url.hostname, port, end)
        remaining = end - time.monotonic()
        if remaining <= 0:
            raise ShipError("Build service request deadline passed while resolving the host")
        # The pinned certificate is checked BEFORE the bearer token is sent, on every connection.
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        connection = http.client.HTTPSConnection(self.url.hostname, port, context=context, timeout=remaining)
        # A socket timeout only bounds silence; the watchdog ends the whole exchange at the deadline,
        # however steadily the host keeps sending.
        # The transport is held here from connect onwards: a Connection: close response drops the
        # connection's own reference while its body is still being read.
        transport = []

        def cut():
            for sock in transport:
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass  # Already closed: the exchange is over either way.
        watchdog = threading.Timer(remaining, cut)
        watchdog.daemon = True
        watchdog.start()
        try:
            # Connect to the resolved addresses, so the deadline covers resolution, connection and TLS.
            raw = None
            for family, kind, protocol, _name, address in addresses:
                candidate = socket.socket(family, kind, protocol)
                transport.append(candidate)
                candidate.settimeout(max(0.001, end - time.monotonic()))
                try:
                    candidate.connect(address)
                    raw = candidate
                    break
                except OSError:
                    candidate.close()
                    if time.monotonic() >= end:
                        raise
            if raw is None:
                raise ConnectionError("no build service address accepted the connection")
            # The handshake runs on the wrapped socket the watchdog already holds, so the deadline
            # interrupts it like any other read.
            secure = context.wrap_socket(raw, server_hostname=self.url.hostname, do_handshake_on_connect=False)
            transport.append(secure)
            secure.settimeout(max(0.001, end - time.monotonic()))
            secure.do_handshake()
            connection.sock = secure
            actual = hashlib.sha256(connection.sock.getpeercert(binary_form=True)).hexdigest()
            if actual != self.config["certificate_sha256"]:
                raise ShipError("The build host's certificate does not match the configured pin; nothing was sent")
            connection.request("POST" if body is not None else "GET", path, body=body,
                               headers={"Authorization": "Bearer " + self.config["token"], **(headers or {})})
            response = connection.getresponse()
            data = response.read(MAX_RESPONSE + 1)
        except (OSError, http.client.HTTPException, ValueError) as error:
            # Only the error's type is reported: its text can carry request headers.
            raise ShipError(f"Build service unreachable: {type(error).__name__}") from None
        finally:
            watchdog.cancel()
            connection.close()
        if len(data) > MAX_RESPONSE:
            raise ShipError("Build service response too large")
        # No redirect is followed: any non-200 answer is reported as it is.
        if response.status != 200:
            text = data.decode(errors="replace")
            try:
                text = json.dumps(self.redact(json.loads(text)))
            except ValueError:
                text = self.redact(text)
            raise HTTPStatus(response.status, text)
        try:
            return self.redact(json.loads(data.decode("utf-8")))
        except ValueError:
            raise ShipError("Build service returned a response that is not JSON") from None


def load_config(path: Path) -> Client:
    try:
        return Client(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError, AttributeError) as error:
        raise ShipError(f"No usable build client configuration at {path}: {type(error).__name__}") from None


def candidate(repo: Path) -> str:
    """Canonical main's HEAD, clean and containing the freshly fetched origin/main."""
    if git(repo, "rev-parse", "--abbrev-ref", "HEAD") != "main":
        raise ShipError("ship runs on canonical main")
    if git(repo, "status", "--porcelain=v1", "--untracked-files=all"):
        raise ShipError("Commit every change first: the working tree is not clean")
    git(repo, "fetch", "--quiet", "origin", "main")
    head = git(repo, "rev-parse", "--verify", "HEAD^{commit}")
    baseline = git(repo, "rev-parse", "--verify", "refs/remotes/origin/main^{commit}")
    if run_git(repo, ("merge-base", "--is-ancestor", baseline, head), check=False).returncode != 0:
        raise ShipError("HEAD lacks the fetched origin/main; integrate origin/main, test and review, then ship")
    return head


def project(info: dict, origin: str) -> tuple[str, dict]:
    if info.get("admission") != ADMISSION or "build" not in (info.get("purposes") or []):
        raise ShipError("The build host does not advertise " + ADMISSION + " builds")
    lines = info.get("projects")
    if not isinstance(lines, dict):
        raise ShipError("The build host lists no enrolled projects")
    found = [(name, line) for name, line in sorted(lines.items())
             if isinstance(line, dict) and origin in (line.get("allowed_source_urls") or [])]
    if len(found) != 1:
        raise ShipError("This repository's origin is " + ("enrolled more than once" if found else "not enrolled")
                        + " on the build host")
    return found[0]


def request_bytes(text: str, title: str) -> bytes:
    session = next((os.environ[name] for name in ("CLAUDE_SESSION_ID", "CODEX_SESSION_ID", "BOS_WORK_SESSION")
                    if os.environ.get(name)), "work-" + uuid.uuid4().hex)
    header = json.dumps({"title": title[:120], "host": socket.gethostname().split(".")[0], "session": session})
    value = ("Build-Context: " + header + "\n").encode() + text.encode("utf-8")
    if not 1 <= len(value) <= MAX_REQUEST:
        raise ShipError(f"The build request must be 1..{MAX_REQUEST} UTF-8 bytes")
    return value


def sync_directory(path: Path) -> None:
    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def write_ticket(path: Path, ticket: dict) -> None:
    """Write the ticket and make its name durable, with every directory this call created."""
    created = []
    folder = path.parent
    while not folder.exists():
        created.append(folder)
        folder = folder.parent
    path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as stream:
        json.dump(ticket, stream, indent=2)
        stream.flush()
        os.fsync(stream.fileno())
    for directory in [path.parent, *(entry.parent for entry in created)]:
        sync_directory(directory)


def bundle(repo: Path, commit: str, base: str) -> bytes:
    """A v2 Git bundle of `commit` advertised as refs/heads/candidate, written from the one checkout.

    It holds what `git bundle create` would for that ref: every object `commit` reaches except
    those the host's base's parent already reaches, when that commit is here; otherwise all of
    them. No ref, index or object of the checkout changes, and no other repository is made."""
    revisions = [commit]
    try:
        run_git(repo, ("cat-file", "-e", base + "^{commit}"))
        revisions.append("^" + git(repo, "rev-parse", "--verify", base + "^"))
    except subprocess.CalledProcessError:
        pass  # A complete bundle when the host's base, or its parent, is not here.
    listed = git(repo, "rev-list", "--boundary", *revisions).splitlines()
    prerequisites = [line[1:] for line in listed if line.startswith("-")]
    header = "# v2 git bundle\n"
    for sha in prerequisites:
        header += f"-{sha} {git(repo, 'log', '-1', '--format=%s', sha)}\n"
    header += f"{commit} refs/heads/candidate\n\n"
    pack = run_git(repo, ("pack-objects", "--stdout", "--thin", "--delta-base-offset", "--revs", "--quiet"),
                   input="".join(f"{revision}\n" for revision in revisions).encode(), text=False).stdout
    return header.encode() + pack


def upload(client: Client, repo: Path, ticket: dict, base: str, deadline: float | None = None) -> dict:
    """POST the ticket's metadata line and a bundle of refs/heads/candidate at its commit."""
    metadata = {key: value for key, value in ticket.items() if key not in ("request_text", "path")}
    payload = (json.dumps(dict(metadata, request=ticket["request_text"])).encode() + b"\n"
               + bundle(repo, ticket["commit"], base))
    return client.request("/v1/builds/" + ticket["id"], payload,
                          {"Content-Length": str(len(payload)), "Content-Type": "application/octet-stream"},
                          deadline=deadline)


def bound(result: dict, ticket: dict) -> dict:
    # Commit and tree are always present; id and request digest are checked whenever the host returns them.
    if (result.get("commit") != ticket["commit"] or result.get("tree") != ticket["tree"]
            or any(key in result and result[key] != ticket[key] for key in ("id", "request_sha256"))):
        raise ShipError("The build result does not belong to this ticket")
    return result


class Observation:
    """One observation deadline: every status read and its response fit inside it."""

    def __init__(self, client: Client, ticket: dict, seconds: float):
        self.client, self.ticket, self.seconds = client, ticket, seconds
        self.deadline = time.monotonic() + seconds

    def expired(self, status: str) -> ShipError:
        return ShipError(f"The build is still {status} after {self.seconds:g} s; the ticket is kept: "
                         "resume with npm run ship -- --resume " + self.ticket["path"])

    def read(self, last: str = "unobserved") -> dict:
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise self.expired(last)
        try:
            result = self.client.request("/v1/builds/" + self.ticket["id"], deadline=self.deadline)
        except ShipError:
            if time.monotonic() >= self.deadline:
                raise self.expired(last) from None  # The read ran out with the deadline.
            raise
        # A result that arrives after the deadline is not accepted, whatever it says.
        if time.monotonic() > self.deadline:
            raise self.expired(last)
        return bound(result, self.ticket)


def observe(watch: Observation, interval: float, out, first: dict | None = None) -> dict:
    """Follow the ticket's build to a terminal status within the observation deadline."""
    result = first if first is not None else watch.read()
    while True:
        print(json.dumps(result), file=out, flush=True)
        if result.get("status") not in IN_PROGRESS:
            return result
        if time.monotonic() + interval > watch.deadline:
            raise watch.expired(result.get("status"))
        time.sleep(interval)
        result = watch.read(result.get("status"))


def ship(repo: Path, client: Client, request_text: str, tickets: Path, deadline: float, interval: float, out) -> dict:
    commit = candidate(repo)
    origin = git(repo, "remote", "get-url", "origin")
    info = client.request("/v1/info")
    name, line = project(info, origin)
    request = request_bytes(request_text or git(repo, "log", "-1", "--format=%B", commit),
                            git(repo, "log", "-1", "--format=%s", commit))
    ticket = {"id": uuid.uuid4().hex, "endpoint": client.config["endpoint"], "commit": commit,
              "tree": git(repo, "rev-parse", commit + "^{tree}"), "purpose": "build", "implementation_proposal": None,
              "admission": ADMISSION, "request_sha256": hashlib.sha256(request).hexdigest(), "project": name,
              "request_text": request.decode("utf-8")}
    path = tickets / (commit + "-" + ticket["id"] + ".json")
    # Written before anything is uploaded, so an uncertain upload is always resumable.
    write_ticket(path, ticket)
    ticket["path"] = str(path)
    print(json.dumps({"ticket": str(path), "project": name, "commit": commit}), file=out, flush=True)
    try:
        upload(client, repo, ticket, line.get("base", ""))
    except HTTPStatus as error:
        if error.status != 503:
            raise
        # The host may have accepted it; its status is the answer.
    return observe(Observation(client, ticket, deadline), interval, out)


def resume(repo: Path, client: Client, path: Path, deadline: float, interval: float, out) -> dict:
    ticket = json.loads(path.read_text(encoding="utf-8"))
    if ticket.get("endpoint") != client.config["endpoint"]:
        raise ShipError("The ticket belongs to another build endpoint")
    if hashlib.sha256(ticket["request_text"].encode("utf-8")).hexdigest() != ticket["request_sha256"]:
        raise ShipError("The ticket's stored request does not match its digest")
    ticket["path"] = str(path)
    watch = Observation(client, ticket, deadline)
    try:
        # The first verified status is the answer when it is terminal, and the start otherwise.
        return observe(watch, interval, out, watch.read())
    except HTTPStatus as error:
        if error.status != 404:
            raise
    # The host never recorded the upload: re-send the identical request under the same id, inside
    # the same observation deadline.
    try:
        info = client.request("/v1/info", deadline=watch.deadline)
        _name, line = project(info, git(repo, "remote", "get-url", "origin"))
        upload(client, repo, ticket, line.get("base", ""), deadline=watch.deadline)
    except ShipError:
        if time.monotonic() >= watch.deadline:
            raise watch.expired("not recorded") from None
        raise
    return observe(watch, interval, out)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Ship canonical main's HEAD to Operations Center's build.")
    parser.add_argument("--resume", metavar="TICKET", help="observe (and if unknown to the host, re-send) a kept ticket")
    parser.add_argument("--request-file", help="what this change is for; defaults to HEAD's commit message")
    parser.add_argument("--config", default=os.environ.get("BOSOPS_BUILD_CONFIG", str(CONFIG)))
    parser.add_argument("--tickets", default=os.environ.get("BOSOPS_BUILD_TICKETS", str(TICKETS)))
    parser.add_argument("--deadline", type=float, default=1800.0, help="seconds to observe the build")
    parser.add_argument("--interval", type=float, default=15.0, help="seconds between status reads")
    args = parser.parse_args(argv)
    for name in ("deadline", "interval"):
        value = getattr(args, name)
        if not math.isfinite(value) or value <= 0:
            parser.error(f"--{name} must be a finite number of seconds above zero")
    os.umask(0o077)
    try:
        repo = Path(git(Path.cwd(), "rev-parse", "--show-toplevel"))
        client = load_config(Path(args.config))
        if args.resume:
            result = resume(repo, client, Path(args.resume), args.deadline, args.interval, sys.stdout)
        else:
            text = Path(args.request_file).read_text(encoding="utf-8") if args.request_file else ""
            result = ship(repo, client, text, Path(args.tickets), args.deadline, args.interval, sys.stdout)
    except (ShipError, OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(f"ship: {error}", file=sys.stderr)
        return 1
    if result.get("status") != "SUCCESS":
        print(f"ship: the build ended {result.get('status')}" + (f" ({result['job']} #{result.get('number')})"
              if result.get("job") else ""), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
