"""X11 helpers shared by smoke.sh's private editor sessions."""
import os
from pathlib import Path
import subprocess
import time


def private_editor():
    home = Path.home().resolve()
    app_path = Path(os.environ["FOLBY_BIN"]).resolve()
    if (
        home.parent.parent != Path("/tmp")
        or not home.parent.name.startswith("folby-smoke.")
        or home.name != "home"
        or app_path != home.parent / "unpacked/usr/bin/folby"
        or Path(os.environ["XDG_DATA_HOME"]).resolve() != home / "data"
        or not os.getenv("DISPLAY")
        or not os.getenv("DBUS_SESSION_BUS_ADDRESS")
    ):
        raise SystemExit("Run through the isolated smoke.sh session.")
    return home, app_path


def dense_document(expanded):
    # The transport threshold uses UTF-16 units after BOM and EOL decoding.
    # Keep the heading count fixed across the two fixture sizes.
    extra = " A quiet morning on the lake, reflected in the pine trees. 🌿" if expanded else ""
    section = "## 云与光\n\n在水上的清晨，**松树**下有一条小路。" + extra + "\n\n"
    text = "# 纸上笔记\n\nLinux smoke test\n" + section * 14000
    units = len(text.encode("utf-16-le")) // 2
    if expanded and units <= 1024 * 1024:
        raise AssertionError("Expected a document above the binary transfer threshold")
    return ("\ufeff" + text.replace("\n", "\r\n")).encode(), units


def command(*args, check=True):
    return subprocess.run(
        args, timeout=12, check=check, text=True, stdout=subprocess.PIPE
    ).stdout.strip()


def keys(*names):
    command("xdotool", "key", "--clearmodifiers", *names)


def wait_until(predicate, name, timeout=8):
    stop = time.monotonic() + timeout
    while time.monotonic() < stop:
        result = predicate()
        if result:
            return result
        time.sleep(0.04)
    raise TimeoutError(name)


def pinyin(letters):
    for letter in letters:
        keys(letter)
        time.sleep(0.07)
    time.sleep(0.3)


def paste(text):
    # Keep ownership while the editor fetches text from X11. Reap xclip
    # ourselves instead of leaving a background child on each iteration.
    with subprocess.Popen(
        ["xclip", "-selection", "clipboard", "-quiet"],
        stdin=subprocess.PIPE, stderr=subprocess.DEVNULL,
    ) as owner:
        try:
            owner.stdin.write(text.encode())
            owner.stdin.close()
            time.sleep(0.12)
            keys("ctrl+v")
            time.sleep(0.35)
        finally:
            owner.terminate()
