#!/usr/bin/env python3
"""Measure the packaged app. Alternate the run order when comparing two builds."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import tempfile

from report import executable_sha

SMOKE = Path(__file__).with_name("smoke.sh")
CASES = {
    "small": {"FOLBY_SMOKE_DOC": "small"},
    "long": {"FOLBY_SMOKE_DOC": "long"},
    "dense": {"FOLBY_SMOKE_DOC": "dense"},
    "dense-live": {"FOLBY_SMOKE_DOC": "dense", "FOLBY_SMOKE_LIVE": "1"},
    "binary": {"FOLBY_SMOKE_DOC": "binary"},
    "binary-live": {"FOLBY_SMOKE_DOC": "binary", "FOLBY_SMOKE_LIVE": "1"},
    "control": {"FOLBY_SMOKE_DOC": "control"},
    "dense-hidden": {"FOLBY_SMOKE_DOC": "dense", "FOLBY_SMOKE_HIDE_SIDEBAR": "1"},
}


def measure(package, case):
    clean = {
        key: value for key, value in os.environ.items()
        if not key.startswith(("FOLBY_SMOKE_", "QIYE_SMOKE_"))
    }
    with tempfile.TemporaryFile(mode="w+t", encoding="utf-8") as output:
        result = subprocess.run(
            ["bash", SMOKE, package],
            env={**clean, **CASES[case]},
            stdout=output,
            stderr=subprocess.STDOUT,
            timeout=120,
        )
        output.seek(0)
        log = output.read()
    if result.returncode != 0:
        raise SystemExit(log)
    values = {}
    for name, pattern in {
        "bytes": r"Fixture \w+: (\d+) UTF-8 bytes",
        "window_ms": r"visible X window: (\d+) ms",
        "pss_mib": r"process tree PSS: ([\d.]+) MiB",
        "anonymous_pss_mib": r"anonymous PSS: ([\d.]+) MiB",
        "save_ms": r"observed disk change: (\d+) ms",
    }.items():
        match = re.search(pattern, log)
        if not match:
            if name in ("pss_mib", "anonymous_pss_mib"):
                continue
            raise SystemExit(f"Missing metric {name} in output:\n{log}")
        value = match.group(1)
        values[name] = float(value) if "." in value else int(value)
    return values


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("package", type=Path)
    cli.add_argument("--compare", type=Path, help="older package to run alongside this one")
    cli.add_argument("--rounds", type=int, default=3)
    cli.add_argument(
        "--cases", nargs="+", choices=CASES,
        default=["small", "long", "dense", "dense-live"],
    )
    args = cli.parse_args()
    if args.rounds < 1:
        cli.error("--rounds must be positive")
    paths = {"current": args.package}
    if args.compare:
        paths["previous"] = args.compare
    report = {}
    for label, file in paths.items():
        report[label] = {
            "file": file.name,
            "sha256": hashlib.sha256(file.read_bytes()).hexdigest(),
            "elf_sha256": executable_sha(file),
            "samples": {case: [] for case in args.cases},
            "medians": {},
        }
    for index in range(args.rounds):
        order = list(paths) if index % 2 == 0 else list(reversed(paths))
        for case in args.cases:
            for name in order:
                row = measure(paths[name], case)
                report[name]["samples"][case].append(row)
                print(f"{name} {case} #{index + 1} {row}", file=sys.stderr, flush=True)
    for data in report.values():
        for case, rows in data["samples"].items():
            fields = sorted(set.intersection(*(set(row) for row in rows)))
            data["medians"][case] = {
                key: statistics.median(row[key] for row in rows) for key in fields
            }
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
