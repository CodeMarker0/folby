"""Verify one completed endurance run and export synthetic metrics without desktop logs."""
import argparse
import hashlib
import io
import json
import math
from pathlib import Path
import statistics
import subprocess
import tarfile


METRICS = ("pss_mib", "anonymous_mib", "renderer_anonymous_mib", "fds")


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def number(value):
    require(type(value) in (int, float) and math.isfinite(value) and value >= 0, "Invalid sample")
    return value


def executable_sha(package):
    # Read rather than extract the executable. A documentation-only repack
    # changes the deb hash, but the executable measured should be identical.
    payload = subprocess.check_output(["dpkg-deb", "--fsys-tarfile", package])
    with tarfile.open(fileobj=io.BytesIO(payload), mode="r:") as archive:
        for entry in archive:
            if entry.isfile() and entry.name in ("usr/bin/folby", "./usr/bin/folby"):
                return hashlib.sha256(archive.extractfile(entry).read()).hexdigest()
    raise SystemExit("Editor executable missing from package")


def measure(start, rows, idle, rest, passed):
    count = len(rows)
    require(count > 0 and passed["rounds"] == count, "Incomplete run")
    fields = [field for field in METRICS if field in rows[0]]
    samples, saves = [], []
    previous = 0

    def usage(row):
        require(row["web"] == start["web"], "WebKit process changed")
        return [number(row[key]) for key in fields]

    for i, row in enumerate(rows):
        doc = "dense" if i % 2 else "short"
        mode = "source" if i % 4 >= 2 else "live"
        require(row["round"] == i + 1, "Missing or duplicate round")
        require(row["doc"] == doc and row["mode"] == mode, "Unexpected tab or edit mode")
        elapsed = number(row["elapsed_s"])
        require(elapsed > previous, "Non-increasing timestamps")
        previous = elapsed
        timings = [number(ms) for ms in row["save_ms"]]
        require(len(timings) == (4 if i % 5 == 0 else 2), "Wrong number of saves")
        saves.extend(timings)
        samples.append([elapsed, doc, mode, timings, *usage(row)])

    width = min(10, max(1, count // 4))
    summary = {
        "rounds": count, "saves": len(saves), "undo_redo": math.ceil(count / 5),
        "save_median_ms": statistics.median(saves),
        "save_p95_ms": sorted(saves)[math.ceil(0.95 * len(saves)) - 1],
        "save_max_ms": max(saves), "window": width,
    }
    for key in fields:
        values = [row[key] for row in rows]
        summary[key] = {
            "first_median": round(statistics.median(values[:width]), 1),
            "last_median": round(statistics.median(values[-width:]), 1),
            "max": max(values),
        }
    require(all(passed.get(k) == v for k, v in summary.items()), "Totals do not match run")
    seconds = number(passed["elapsed_s"])
    require(seconds >= max(previous, number(start["duration"])), "Run stopped early")
    summary["elapsed_s"] = seconds
    report = {
        "dense_utf16": number(start.get("dense_utf16", 420025)),
        "dense_bytes": number(start.get("dense_bytes", 1008039)),
        "section_headings": number(start.get("section_headings", 14000)),
        "same_renderer": True,
        "summary": summary,
        "fields": ["elapsed_s", "doc", "mode", "save_ms", *fields],
    }
    if idle:
        report["idle"] = {"seconds_each": number(idle["seconds_each"])}
        for key in ("both_tabs", "after_long_closed"):
            report["idle"][key] = dict(zip(fields, usage(idle[key])))
        if rest:
            report["idle"]["later_samples"] = [
                {"idle_s": number(row["idle_s"]), **dict(zip(fields, usage(row)))}
                for row in rest
            ]
    return report, samples


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("package", type=Path)
    cli.add_argument("log", type=Path)
    args = cli.parse_args()
    raw = args.log.read_text(encoding="utf-8", errors="replace")
    sha = hashlib.sha256(args.package.read_bytes()).hexdigest()
    require(sha in raw, "Wrong package for this log")
    groups = {"START": [], "ROUND": [], "IDLE": [], "REST": [], "PASS": []}
    for line in raw.splitlines():
        kind, _, data = line.partition(" ")
        if kind in groups and data.startswith("{"):
            groups[kind].append(json.loads(data))
    for key in ("START", "PASS"):
        require(len(groups[key]) == 1, f"Expected one {key} record")
    require(len(groups["IDLE"]) <= 1, "Unexpected IDLE record")
    require(not groups["REST"] or groups["IDLE"], "Missing IDLE record")
    report, samples = measure(
        groups["START"][0], groups["ROUND"],
        groups["IDLE"][0] if groups["IDLE"] else None, groups["REST"], groups["PASS"][0],
    )
    report["elf_sha256"] = executable_sha(args.package)
    # Keep each numbered sample on one line. Never emit filenames, raw
    # clipboard data, process identifiers or unrelated diagnostic output.
    print(json.dumps(report, indent=2)[:-2] + ',\n  "samples": [')
    print(",\n".join("    " + json.dumps(sample) for sample in samples))
    print("  ]\n}")


if __name__ == "__main__":
    main()
