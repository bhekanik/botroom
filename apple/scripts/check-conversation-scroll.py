#!/usr/bin/env python3
"""Measure the installed Debug app without accessibility scans during scrolling."""
import argparse
import json
from pathlib import Path
import subprocess
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--agent-device", required=True, help="The exact command returned by T3 device_open")
    parser.add_argument("--device-id", required=True, help="The same iOS Simulator's identifier")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--paged", action="store_true", help="Use the 500-entry fixture instead of one rich reply")
    controls = parser.add_mutually_exclusive_group()
    controls.add_argument("--inline-control", action="store_true", help="Diagnostic control that omits block Markdown features")
    controls.add_argument("--original-tables", action="store_true", help="Use Textual's original table grid in the offline benchmark")
    args = parser.parse_args()
    cli = Path(args.agent_device)
    if not cli.is_file():
        parser.error("The bound device command is missing. Call device_open again.")

    app = "xyz.planetaryescape.Botroom"
    command = [str(cli), "open", app, "--relaunch", "--launch-args", "--conversation-scroll-benchmark"]
    if args.paged:
        command += ["--launch-args", "--scroll-benchmark-paged"]
    if args.inline_control:
        command += ["--launch-args", "--scroll-benchmark-inline"]
    if args.original_tables:
        command += ["--launch-args", "--scroll-benchmark-original-tables"]
    # Container reads are not UI actions. All launches and input use the bound device command.
    container = subprocess.check_output(
        ["xcrun", "simctl", "get_app_container", args.device_id, app, "data"], text=True
    ).strip()
    signal = Path(container) / "tmp/botroom-scroll-benchmark.start"
    signal.unlink(missing_ok=True)
    started = time.time()
    subprocess.run(command, check=True, timeout=45)
    acknowledged = time.time()
    # Open can perform accessibility work. Start only after its acknowledgement, without a UI call.
    signal.write_text("start\n")
    trace = Path(container) / "tmp/botroom-scroll-trace.json"
    deadline = time.monotonic() + 30
    while not trace.exists() or trace.stat().st_mtime < started:
        if time.monotonic() >= deadline:
            raise TimeoutError("The Debug app did not finish its scroll benchmark.")
        time.sleep(0.1)
    reports = json.loads(trace.read_text())
    report = reports[-1]
    if report.get("protocolVersion") != 2:
        raise SystemExit("Install the current Debug app: its synchronized benchmark protocol is missing.")
    variant = "inline" if args.inline_control else "original" if args.original_tables else "current"
    if report.get("variant") != variant:
        raise SystemExit("The installed app did not use the requested benchmark control.")
    if report["startedWallTime"] < acknowledged:
        raise SystemExit("The measurement started before launch acknowledgement.")
    frames = report["frames"]
    gaps = [b[0] - a[0] for a, b in zip(frames, frames[1:])]
    summary = {
        "requestedHz": 60,
        "durationSeconds": 6,
        "variant": variant,
        "launchAcknowledgedAt": acknowledged,
        "measurementStartedAt": report["startedWallTime"],
        "frames": len(frames),
        "gapsOver25ms": sum(gap > 0.025 for gap in gaps),
        "maximumGap": max(gaps, default=0),
        "travelPoints": max((frame[1] for frame in frames), default=0)
        - min((frame[1] for frame in frames), default=0),
        "configurations": report["configurations"],
        "updates": report["updates"],
        "corrections": report["corrections"],
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps({"summary": summary, "reports": reports}, indent=2) + "\n")
    print(json.dumps(summary, indent=2))
    failures = []
    if summary["travelPoints"] < 1_000:
        failures.append("The collection did not scroll far enough to exercise the rich reply.")
    if summary["frames"] < 6 * 60 * 0.9:
        failures.append("Scrolling missed more than 10% of the requested refreshes.")
    if summary["gapsOver25ms"] > len(frames) * 0.05:
        failures.append("More than 5% of frame intervals exceeded 25 ms.")
    if summary["maximumGap"] > 0.15:
        failures.append("Scrolling stalled for more than 150 ms.")
    if failures:
        raise SystemExit("\n".join(failures))


if __name__ == "__main__":
    main()
