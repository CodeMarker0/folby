"""Native IBus / Fcitx5 validation. Invoke only via the isolated smoke.sh session."""
import os
from pathlib import Path
import shutil
import subprocess
import time

from desktop import command, keys, pinyin, private_editor, wait_until

FCITX = os.getenv("FOLBY_SMOKE_IME") == "fcitx5"


def save(document, expected):
    keys("ctrl+s")
    wait_until(
        lambda: document.read_bytes() == expected.encode("utf-8"),
        f"Expected {expected!r} after saving {document.name}",
    )


def boundary_selection(window):
    # After the source-mode check we can move across literal Markdown markers.
    # Open a fresh document to keep the undo history independent of setup.
    document = Path.home() / "标记边界.md"
    original = "起 **词语**，终"
    document.write_text(original, encoding="utf-8")
    command(os.environ["FOLBY_BIN"], str(document))
    wait_until(
        lambda: document.name in command("xdotool", "getwindowname", window),
        "open boundary document",
    )
    command("xdotool", "windowfocus", "--sync", window)
    time.sleep(0.5)
    keys("ctrl+Home")
    keys(*(["shift+Right"] * 5))
    keys("ctrl+c")
    time.sleep(0.25)
    selected = command("xclip", "-selection", "clipboard", "-o")
    if selected != original[:5]:
        raise AssertionError(f"Wrong Markdown selection: {selected!r}")
    pinyin("nihao")
    keys("space")
    time.sleep(0.45)
    save(document, "你好" + original[5:])
    keys("ctrl+z")
    time.sleep(0.35)
    save(document, original)
    print("PASS: exact Markdown boundary replacement and undo")


def focus_editor(app):
    window = wait_until(
        lambda: command("xdotool", "search", "--onlyvisible", "--pid", str(app.pid), check=False),
        "visible editor window", 45,
    ).splitlines()[0]
    command("xdotool", "windowfocus", "--sync", window)
    time.sleep(0.5)
    keys("ctrl+e")
    time.sleep(0.25)
    keys("ctrl+e")
    time.sleep(0.25)
    keys("ctrl+End")
    if FCITX:
        command("fcitx5-remote", "-s", "pinyin", check=False)
        time.sleep(0.4)
        command("fcitx5-remote", "-o", check=False)
    else:
        # IBus 1.5 can return non-zero even when the engine was switched.
        command("ibus", "engine", "libpinyin", check=False)
        wait_until(lambda: command("ibus", "engine", check=False) == "libpinyin", "libpinyin")
    time.sleep(0.6)
    return window


def exercise(app, document, initial):
    window = focus_editor(app)
    pinyin("nihao")
    if file := os.getenv("FOLBY_SMOKE_SCREENSHOT"):
        from PIL import ImageGrab

        geometry = command("xdotool", "getwindowgeometry", "--shell", window)
        values = dict(line.split("=", 1) for line in geometry.splitlines())
        x, y, width, height = (int(values[k]) for k in ("X", "Y", "WIDTH", "HEIGHT"))
        ImageGrab.grab((x, y, x + width, y + height)).save(file)
    keys("space")
    time.sleep(0.4)
    after_commit = initial + "你好"
    save(document, after_commit)
    print("PASS: real Pinyin candidate commit in live mode")

    # A no-op save alone cannot establish that a cancelled selection survived.
    # Add a visible suffix after cancellation and verify the entire file.
    keys("shift+Left", "shift+Left")
    keys("ctrl+c")
    time.sleep(0.2)
    if command("xclip", "-selection", "clipboard", "-o") != "你好":
        raise AssertionError("The selected text did not match the committed characters")
    pinyin("shi")
    keys("Escape")
    time.sleep(0.35)
    keys("ctrl+End")
    subprocess.run(["xclip", "-selection", "clipboard"], input="！".encode(), check=True)
    keys("ctrl+v")
    time.sleep(0.35)
    after_cancel = after_commit + "！"
    save(document, after_cancel)
    print("PASS: Escape preserves the selected characters through the next edit")

    # A private profile gives a fresh candidate list. Ranking can
    # vary between dictionary releases, so require a single Han character.
    for mode in ("live", "source"):
        if mode == "source":
            keys("ctrl+e")
            time.sleep(0.5)
        keys("ctrl+a")
        pinyin("shi")
        keys("2")
        time.sleep(0.5)
        keys("ctrl+s")
        wait_until(lambda: document.read_text() != after_cancel, "candidate replacement")
        selected = document.read_text()
        if len(selected) != 1 or not "\u3400" <= selected <= "\u9fff":
            raise AssertionError(f"Candidate #2 was not committed correctly: {selected!r}")
        keys("ctrl+z")
        time.sleep(0.4)
        save(document, after_cancel)
        print(f"PASS: {mode} candidate #2 ({selected}) and one-step undo across Markdown")
    boundary_selection(window)


def start_engine():
    tools = ("fcitx5", "fcitx5-remote") if FCITX else ("ibus", "ibus-daemon")
    for tool in tools:
        if not shutil.which(tool):
            raise SystemExit(f"Missing {tool} and its Pinyin engine")
    if FCITX:
        config = Path(os.environ["XDG_CONFIG_HOME"]).resolve()
        if config.parent != Path.home():
            raise SystemExit("Use a private config directory")
        profile = config / "fcitx5/profile"
        profile.parent.mkdir(parents=True, exist_ok=True)
        profile.write_text(
            "[Groups/0]\nName=Default\nDefault Layout=us\nDefaultIM=pinyin\n"
            "[Groups/0/Items/0]\nName=keyboard-us\nLayout=\n"
            "[Groups/0/Items/1]\nName=pinyin\nLayout=\n[GroupOrder]\n0=Default\n",
            encoding="utf-8",
        )
        subprocess.run(["fcitx5", "-d", "-u", "classicui"], check=True, timeout=12)
        time.sleep(1)
        return
    subprocess.run(
        ["ibus-daemon", "--daemonize", "--xim", "--cache=none",
         "--config=/usr/libexec/ibus-memconf", "--emoji-extension=disable"],
        check=True, timeout=12,
    )
    time.sleep(0.8)
    wait_until(lambda: "libpinyin" in command("ibus", "list-engine", check=False),
               "libpinyin engine registration")
    print(command("ibus", "version"))


def main():
    # Never start or switch the user's regular input method.
    home, app_path = private_editor()
    start_engine()
    try:
        initial = "# 湖畔来信\n\n远处有一只小船，穿过**松树的倒影**。\n\n我向船上挥了挥手，轻声说：“"
        document = home / "湖畔来信.md"
        document.write_text(initial, encoding="utf-8")
        app = subprocess.Popen([app_path, document], cwd=home)
        try:
            if duration := os.environ.get("FOLBY_SMOKE_DURATION"):
                from endurance import endurance

                endurance(app, focus_editor(app), document, int(duration))
            else:
                exercise(app, document, initial)
        finally:
            app.terminate()
            try:
                app.wait(timeout=6)
            except subprocess.TimeoutExpired:
                app.kill()
                app.wait()
    finally:
        if FCITX:
            command("fcitx5-remote", "-e", check=False)
        else:
            command("ibus", "exit", check=False)


if __name__ == "__main__":
    main()
