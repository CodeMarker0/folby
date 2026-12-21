"""Interrupt the private test child after its draft is durable, then verify restart."""
from contextlib import contextmanager
import json
import os
import subprocess
import time

from desktop import command, dense_document, keys, paste, private_editor, wait_until


@contextmanager
def editor(home, executable, *paths):
    app = subprocess.Popen([executable, *paths], cwd=home)
    try:
        window = wait_until(
            lambda: command("xdotool", "search", "--onlyvisible", "--pid", str(app.pid), check=False),
            "visible editor window", 45,
        ).splitlines()[0]
        command("xdotool", "windowfocus", "--sync", window)
        time.sleep(0.7)
        yield app
    finally:
        if app.poll() is None:
            app.terminate()
            try:
                app.wait(timeout=6)
            except subprocess.TimeoutExpired:
                app.kill()
                app.wait()


def main():
    mode = os.environ["FOLBY_SMOKE_RECOVERY"]
    if mode not in {"restart", "conflict"}:
        raise SystemExit("FOLBY_SMOKE_RECOVERY must be restart or conflict")
    home, executable = private_editor()
    profile = home / "data/studio.folby.writer"
    path = home / "中断恢复 test.md"
    original = "\ufeff# 纸上笔记\r\n\r\nLinux smoke test\r\n".encode()
    if os.environ.get("FOLBY_SMOKE_BINARY") == "1":
        original, units = dense_document(True)
        print(f"Large recovery fixture: {units} UTF-16 units, {len(original)} bytes")
    suffix = "🌱 未保存的记录\n読み書き"
    intended = original + suffix.replace("\n", "\r\n").encode()
    normalized = intended.decode("utf-8-sig").replace("\r\n", "\n")
    path.write_bytes(original)

    def drafts():
        return list(profile.rglob("draft-*.json"))

    def matches():
        files = drafts()
        if len(files) != 1:
            return False
        draft = json.loads(files[0].read_text(encoding="utf-8"))
        return draft["text"] == normalized and draft["path"] == str(path)

    with editor(home, executable, path) as app:
        # The document itself must own keyboard focus immediately after
        # launch, before clicking the canvas or toggling the source view.
        keys("ctrl+End")
        paste(suffix)
        wait_until(matches, "on-disk draft", 15)
        if path.read_bytes() != original:
            raise AssertionError("Draft creation changed the saved file")
        # This PID is exclusively the child launched from the unpacked
        # package in smoke.sh's private HOME, D-Bus and X server.
        app.kill()
        app.wait(timeout=6)
    time.sleep(0.6)
    external = original + b"External change"
    if mode == "conflict":
        path.write_bytes(external)
    with editor(home, executable):
        keys("ctrl+e")
        time.sleep(0.4)
        keys("ctrl+a", "ctrl+c")
        time.sleep(0.3)
        if command("xclip", "-selection", "clipboard", "-o") != normalized:
            raise AssertionError("The editor did not restore the original draft")
        keys("ctrl+s")
        if mode == "conflict":
            time.sleep(0.7)
            keys("Escape")
            time.sleep(0.4)
            if path.read_bytes() != external or not matches():
                raise AssertionError("A conflicting file or its recovery data changed")
            print("PASS: interrupted edit, external file change, conflict dismissal preserves both")
        else:
            wait_until(lambda: path.read_bytes() == intended, "restored document with BOM and CRLF")
            wait_until(lambda: not drafts(), "obsolete draft removal")
            print("PASS: interrupted edit, restored draft, exact saved bytes, draft removal")


if __name__ == "__main__":
    main()
