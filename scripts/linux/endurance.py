"""Run only in smoke.sh's private desktop. All edited files are fixtures."""
import hashlib
import json
import math
import os
from pathlib import Path
import statistics
import time

from desktop import command, dense_document, keys, paste, pinyin, wait_until


def process_tree(root):
    pending = [str(root)]
    seen = set()
    web = set()
    pss = anon = handles = web_anon = 0
    while pending:
        pid = pending.pop()
        if pid in seen:
            continue
        seen.add(pid)
        proc = Path("/proc") / pid
        for children in proc.glob("task/*/children"):
            pending.extend(children.read_text().split())
        renderer = "WebKitWeb" in (proc / "comm").read_text()
        for line in (proc / "smaps_rollup").read_text().splitlines():
            if line.startswith("Pss:"):
                pss += int(line.split()[1])
            if line.startswith("Pss_Anon:"):
                anon += int(line.split()[1])
                if renderer:
                    web_anon += int(line.split()[1])
        handles += len(list((proc / "fd").iterdir()))
        if renderer:
            web.add(pid)
    if not web:
        raise AssertionError("Missing WebKitWebProcess")
    return {
        "web": sorted(web),
        "processes": len(seen),
        "fds": handles,
        "pss_mib": round(pss / 1024, 1),
        "anonymous_mib": round(anon / 1024, 1),
        "renderer_anonymous_mib": round(web_anon / 1024, 1),
    }


def save(document, data, stats):
    if document.read_bytes() == data:
        raise AssertionError("Expected unsaved edits")
    start = time.monotonic()
    keys("ctrl+s")
    while time.monotonic() - start < 12:
        if document.stat().st_size == len(data) and document.read_bytes() == data:
            stats.append(round(1000 * (time.monotonic() - start)))
            return
        time.sleep(0.02)
    actual = document.read_bytes()
    raise AssertionError(
        f"Failed save in {document.name}, {len(actual)} / {len(data)} bytes, "
        f"suffix {actual[-144:]!r} / {data[-144:]!r}"
    )


def switch(window, path):
    wait_until(
        lambda: path.name in command("xdotool", "getwindowname", window),
        f"switch to {path.name}",
    )
    time.sleep(0.4)
    keys("ctrl+End")
    time.sleep(0.3)


def record(kind, data):
    print(kind, json.dumps(data, ensure_ascii=False), flush=True)


def endurance(app, window, short, duration):
    if not 15 <= duration <= 7200:
        raise SystemExit("FOLBY_SMOKE_DURATION is a number of seconds from 15 to 7200")
    settle = int(os.environ.get("FOLBY_SMOKE_SETTLE", "0"))
    if not 0 <= settle <= 120:
        raise SystemExit("FOLBY_SMOKE_SETTLE is a number of seconds from 0 to 120")
    linger = int(os.environ.get("FOLBY_SMOKE_LINGER", "0"))
    if not 0 <= linger <= 600 or (linger and not settle):
        raise SystemExit("FOLBY_SMOKE_LINGER requires SETTLE and accepts up to 600 extra seconds")
    dense = Path.home() / "长文 14k.md"
    payload, units = dense_document(os.environ.get("FOLBY_SMOKE_BINARY") == "1")
    control = os.environ.get("FOLBY_SMOKE_CONTROL") == "1"
    if control:
        if payload.count(b"## ") != 14000:
            raise AssertionError("Control fixture no longer matches the dense outline")
        payload = payload.replace(b"## ", b"xx ")
    dense.write_bytes(payload)
    docs = {path: path.read_bytes() for path in (short, dense)}
    command(os.environ["FOLBY_BIN"], str(dense))
    switch(window, dense)
    command("xdotool", "windowfocus", "--sync", window)
    previous = process_tree(app.pid)
    record("START", {
        "pid": app.pid, "duration": duration, "dense_utf16": units,
        "dense_bytes": len(payload), "section_headings": 0 if control else 14000, **previous,
    })
    saves = []
    samples = []
    undos = 0
    start = time.monotonic()
    while time.monotonic() - start < duration:
        if app.poll() is not None:
            raise RuntimeError(f"Editor process exited with {app.returncode}")
        index = len(samples)
        document = dense if index % 2 else short
        mode = "source" if index % 4 >= 2 else "live"
        if index and index % 2 == 0:
            keys("ctrl+e")
            time.sleep(0.4)
        keys("ctrl+Tab")
        switch(window, document)
        data = docs[document]
        if document.read_bytes() != data:
            raise AssertionError(f"Document {document.name} changed while inactive")
        prefix = f"\n\n第 {index + 1} 次问候："
        if not index:
            prefix = "\n\n~~~mermaid\nflowchart LR\n  A[春] --> B[夏]\n~~~\n\n$E=mc^2$" + prefix
        paste(prefix)
        pinyin("nihao")
        keys("space")
        time.sleep(0.35)
        if document is dense:
            prefix = prefix.replace("\n", "\r\n")
        data += (prefix + "你好").encode()
        begin = len(saves)
        save(document, data, saves)
        keys("shift+Left", "shift+Left")
        keys("ctrl+c")
        time.sleep(0.2)
        if command("xclip", "-selection", "clipboard", "-o") != "你好":
            raise AssertionError("Selection no longer matches the Pinyin commit")
        pinyin("shi")
        keys("Escape")
        time.sleep(0.3)
        keys("ctrl+End")
        paste("！")
        revised = data + "！".encode()
        save(document, revised, saves)
        if index % 5 == 0:
            keys("ctrl+z")
            time.sleep(0.3)
            save(document, data, saves)
            keys("ctrl+shift+z")
            time.sleep(0.3)
            save(document, revised, saves)
            undos += 1
        docs[document] = revised
        time.sleep(0.6)
        metrics = process_tree(app.pid)
        if metrics["web"] != previous["web"]:
            raise AssertionError(f"WebKit process changed: {previous['web']} to {metrics['web']}")
        if metrics["pss_mib"] > 1280:
            raise MemoryError(f"Process tree exceeded the test budget: {metrics}")
        samples.append(metrics)
        record("ROUND", {
            "round": index + 1, "elapsed_s": round(time.monotonic() - start, 1),
            "doc": "dense" if document is dense else "short", "mode": mode,
            "save_ms": saves[begin:], **metrics,
        })
    for path, data in docs.items():
        if path.read_bytes() != data:
            raise AssertionError(f"Final byte mismatch in {path.name}")
    width = min(10, max(1, len(samples) // 4))
    summary = {}
    for key in ("pss_mib", "anonymous_mib", "renderer_anonymous_mib", "fds"):
        values = [row[key] for row in samples]
        summary[key] = {
            "first_median": round(statistics.median(values[:width]), 1),
            "last_median": round(statistics.median(values[-width:]), 1),
            "max": max(values),
        }
    elapsed = time.monotonic() - start
    if settle:
        if document is short:
            keys("ctrl+Tab")
            switch(window, dense)
        time.sleep(settle)
        idle = process_tree(app.pid)
        keys("ctrl+w")
        switch(window, short)
        time.sleep(settle)
        closed = process_tree(app.pid)
        if idle["web"] != previous["web"] or closed["web"] != previous["web"]:
            raise AssertionError("WebKit process changed after the editing run")
        record("IDLE", {"seconds_each": settle, "both_tabs": idle, "after_long_closed": closed})
        # Leave the short article untouched and sample natural reclamation.
        # No simulated input, explicit garbage collection or memory pressure.
        for offset in range(0, linger, 60):
            delay = min(60, linger - offset)
            time.sleep(delay)
            metrics = process_tree(app.pid)
            if metrics["web"] != previous["web"]:
                raise AssertionError("WebKit process changed while idle")
            record("REST", {"idle_s": settle + offset + delay, **metrics})
        if any(path.read_bytes() != expected for path, expected in docs.items()):
            raise AssertionError("A saved file changed after the final idle period")
    record("PASS", {
        "elapsed_s": round(elapsed, 1), "rounds": len(samples),
        "undo_redo": undos, "saves": len(saves),
        "save_median_ms": statistics.median(saves),
        "save_p95_ms": sorted(saves)[math.ceil(0.95 * len(saves)) - 1],
        "save_max_ms": max(saves), "window": width, **summary,
        "sha256": {path.name: hashlib.sha256(data).hexdigest() for path, data in docs.items()},
    })
