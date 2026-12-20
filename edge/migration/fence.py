"""Private subprocess of window.mts. stdout is a sensitive pipe, not a log."""
import base64
import hashlib
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile


def stopped():
    if socket.gethostname().split(".")[0] != "scry-prod":
        raise RuntimeError("wrong source host")
    for unit in ["scry-watch", "scry", "litestream"]:
        result = subprocess.run(
            ["systemctl", "show", unit + ".service", "-p", "LoadState",
             "-p", "ActiveState", "-p", "Result", "-p", "MainPID"],
            capture_output=True, check=True, text=True, timeout=4,
        )
        fields = dict(line.split("=", 1) for line in result.stdout.splitlines())
        if fields != dict(LoadState="loaded", ActiveState="inactive",
                          Result="success", MainPID="0"):
            raise RuntimeError("service not cleanly drained")


def fence(path, production):
    if production:
        stopped()
    path = path.resolve(strict=True)
    identity = path.stat()
    url = path.as_uri()
    # Reserve the only writer slot. No SQL changes. A separate reader includes
    # already committed WAL frames. Never use immutable=1 on the live source.
    guard = sqlite3.connect(url + "?mode=rw", uri=True, timeout=0)
    guard.execute("BEGIN IMMEDIATE")
    reader = sqlite3.connect(url + "?mode=ro", uri=True, timeout=0)
    reader.executescript("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")
    challenge = sqlite3.connect(url + "?mode=rw", uri=True, timeout=0)

    def check():
        if production:
            stopped()
        if not guard.in_transaction or not os.path.samestat(identity, path.stat()):
            raise RuntimeError("source changed")
        try:
            challenge.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as error:
            if error.sqlite_errorcode == sqlite3.SQLITE_BUSY:
                return
            raise
        challenge.rollback()
        raise RuntimeError("second writer admitted")

    try:
        check()
        if reader.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise RuntimeError("source integrity")
        if reader.execute("PRAGMA foreign_key_check").fetchone():
            raise RuntimeError("foreign key violation")
        for table, pending in [
            ("reservations", "1"), ("interaction_context", "1"),
            ("subscription_attempts", "status='pending'"),
            ("topups", "status IN ('pending','refund_due')"),
            ("drafts", "status='drafting'"),
            ("study_goals", "remaining>0 OR state='working'"),
            ("feedback_events", "status='pending'"),
        ]:
            if reader.execute(f"SELECT 1 FROM {table} WHERE {pending} LIMIT 1").fetchone():
                raise RuntimeError("outstanding work: " + table)
        if reader.execute("SELECT 1 FROM sqlite_master WHERE name='question_splits'").fetchone():
            if reader.execute("SELECT 1 FROM question_splits WHERE state IN ('queued','checking','waiting') LIMIT 1").fetchone():
                raise RuntimeError("outstanding question jobs")
        with tempfile.TemporaryDirectory(dir="/dev/shm" if production else None) as tmp:
            file = Path(tmp) / "snapshot"
            copy = sqlite3.connect(file)
            reader.backup(copy)
            copy.close()
            data = file.read_bytes()
        check()
        checksum = hashlib.sha256(data).hexdigest()
        print(json.dumps({"digest": checksum, "content": base64.b64encode(data).decode()}), flush=True)
        del data
        for line in sys.stdin:
            if line.strip() != "probe":
                break
            check()
            print(json.dumps({"held": checksum}), flush=True)
    finally:
        challenge.close()
        reader.close()
        guard.rollback()
        guard.close()


if __name__ == "__main__":
    os.umask(0o077)
    if sys.stdout.isatty() or sys.version_info < (3, 11):
        sys.exit("requires a private pipe and Python 3.11+")
    try:
        if sys.argv[1:] == ["--production"]:
            fence(Path("/srv/scry/data/scry.db"), True)
        elif len(sys.argv) == 3 and sys.argv[1] == "--local":
            fence(Path(sys.argv[2]), False)
        else:
            sys.exit("invalid fence invocation")
    except (RuntimeError, sqlite3.Error, OSError, subprocess.SubprocessError) as err:
        sys.exit(str(err) if isinstance(err, RuntimeError) else "source fence failed")
