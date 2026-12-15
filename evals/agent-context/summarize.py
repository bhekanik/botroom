import argparse
from collections import Counter
import csv
from datetime import datetime
import json
from pathlib import Path
import re
from statistics import median

from conditions import TASKS


def read_json_lines(file):
    with file.open() as stream:
        return [json.loads(line) for line in stream if line.strip().startswith("{")]


def messages(row):
    return "\n".join(part.get("text", "") for part in row.get("payload", {}).get("content", []))


def rollout(run):
    sessions = sorted((run / "session").rglob("rollout-*.jsonl"))
    if len(sessions) != 1:
        raise ValueError(f"{run.name}: expected one session, got {len(sessions)}")
    return read_json_lines(sessions[0])


def audit(home, plan, conditions):
    run = home / "runs" / plan["id"]
    condition = plan["condition"]
    session = rollout(run)
    events = read_json_lines(run / "events.jsonl")
    accesses = json.loads((run / "access.json").read_text())
    expected_root = (home / "conditions" / condition / "AGENTS.md").read_text().strip()
    user_messages = [
        messages(row)
        for row in session
        if row["type"] == "response_item" and row["payload"].get("role") == "user"
    ]
    commands = [
        row["item"]
        for row in events
        if row["type"] == "item.completed" and row["item"]["type"] == "command_execution"
    ]
    first_tool_ns = next(
        (
            int(datetime.fromisoformat(row["timestamp"]).timestamp() * 1e9)
            for row in session
            if row["type"] == "response_item"
            and row["payload"].get("type") in {"function_call", "custom_tool_call"}
        ),
        None,
    )
    seen = set(conditions["visible"][condition])
    opened = {event["file"] for event in accesses if event["open"] or event["read"]}
    touched_after_tool = {
        event["file"]
        for event in accesses
        if (event["open"] or event["read"])
        and (first_tool_ns is not None and event["time_ns"] >= first_tool_ns)
    }
    found_contents = set()
    for cmd in commands:
        output = cmd.get("aggregated_output", "")
        if not output:
            continue
        found_contents.update(
            match.group(1)
            for match in re.finditer(r"(?m)^(?:\./)?([^:\n]+):\d+:", output)
            if match.group(1) in seen
        )
        invocation = cmd.get("command", "")
        if re.search(r"""(?:^|[\s'"])(?:cat|head|tail|sed|nl)\s""", invocation):
            found_contents.update(path for path in touched_after_tool if path in invocation)
    exact_root = any(expected_root in message for message in user_messages)
    task_prompt = any(message.startswith(TASKS[plan["task"]]) for message in user_messages)
    unexpected = sorted(opened - seen)
    problem = []
    if not exact_root or not task_prompt or len(user_messages) != 2:
        problem.append("initial messages do not match the registered condition")
    if unexpected or any(event["file"] == "<overflow>" for event in accesses):
        problem.append("untracked access or inotify overflow")
    if any("context-grader" in row.get("aggregated_output", "") for row in commands):
        problem.append("grader fixture appeared in command output")
    first_model_call = next(
        (row["payload"] for row in session if row["type"] == "token_usage_record"),
        {},
    )
    if first_model_call.get("model") != "gpt-6.2-sol":
        problem.append("unexpected solver model")
    completion = next((row for row in reversed(events) if row["type"] == "turn.completed"), {})
    return {
        "id": plan["id"],
        "condition": condition,
        "task": plan["task"],
        "replicate": plan["replicate"],
        "injectedRootBytes": len(expected_root.encode()) + 1,
        "visibleText": len(seen),
        "opened": sorted(opened),
        "openedAfterFirstTool": sorted(touched_after_tool),
        "pathsNamedInCommands": sorted(
            path for path in seen if any(path in row.get("command", "") for row in commands)
        ),
        "examplesOfContentInToolOutput": sorted(found_contents),
        "shellCommands": len(commands),
        "firstCallUsage": first_model_call.get("usage"),
        "usage": completion.get("usage"),
        "anomalies": problem,
    }


def summarize(home, output, audit_only):
    conditions = json.loads((home / "conditions.json").read_text())
    plan = json.loads((home / "plan.json").read_text())
    runs = [audit(home, row, conditions) for row in plan]
    output.mkdir(parents=True, exist_ok=True)
    (output / "transcript-audit.json").write_text(json.dumps(runs, indent=2) + "\n")
    opened = Counter(path for row in runs for path in row["opened"])
    tool_opened = Counter(path for row in runs for path in row["openedAfterFirstTool"])
    shown = Counter(path for row in runs for path in row["examplesOfContentInToolOutput"])
    with (output / "file-access.tsv").open("w") as file:
        table = csv.writer(file, delimiter="\t")
        table.writerow(
            [
                "file",
                "available_trials",
                "trials_opened",
                "trials_opened_after_first_tool",
                "trials_with_content_in_tool_output",
            ]
        )
        for path in conditions["visible"]["A"]:
            table.writerow(
                [
                    path,
                    sum(path in conditions["visible"][r["condition"]] for r in runs),
                    opened[path],
                    tool_opened[path],
                    shown[path],
                ]
            )
    if any(run["anomalies"] for run in runs):
        anomalies = {run["id"]: run["anomalies"] for run in runs if run["anomalies"]}
        raise RuntimeError(f"Review the transcript anomalies before comparing conditions: {anomalies}")
    if audit_only:
        return
    rows = []
    for run in runs:
        directory = home / "runs" / run["id"]
        row = json.loads((directory / "result.json").read_text())
        scores = json.loads((directory / "grade.json").read_text())
        rows.append(
            {
                "id": run["id"],
                "condition": run["condition"],
                "task": run["task"],
                "replicate": run["replicate"],
                "status": row["status"],
                "seconds": row["elapsed"],
                "usage": run["usage"],
                "openedAfterFirstTool": run["openedAfterFirstTool"],
                "examplesOfContentInToolOutput": run["examplesOfContentInToolOutput"],
                **scores,
            }
        )
    medians = {
        condition: {
            task: median(
                row["total"] for row in rows if row["condition"] == condition and row["task"] == task
            )
            for task in TASKS
        }
        for condition in "CBA"
    }
    overall = {condition: sum(values.values()) / len(values) for condition, values in medians.items()}
    selected = "C"
    for option in "BA":
        if overall[option] - overall[selected] >= 2 and all(
            medians[option][task] >= medians[selected][task] for task in TASKS
        ):
            selected = option
    summary = {
        "medians": medians,
        "overall": overall,
        "selected": selected,
        "rows": rows,
        "textCounts": {condition: len(files) for condition, files in conditions["visible"].items()},
        "firstCallInputTokensMedian": {
            condition: median(
                row["firstCallUsage"]["input_tokens"]
                for row in runs
                if row["condition"] == condition and row["firstCallUsage"]
            )
            for condition in "ABC"
        },
        "unopenedTotal": sum(count == 0 for count in (opened[path] for path in conditions["visible"]["A"])),
        "unopenedAfterFirstTool": sum(
            count == 0 for count in (tool_opened[path] for path in conditions["visible"]["A"])
        ),
        "openedAfterFirstToolNonRoot": sorted(
            {
                path
                for row in runs
                for path in row["openedAfterFirstTool"]
                if path != "AGENTS.md"
            }
        ),
    }
    (output / "scorecard.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps({key: value for key, value in summary.items() if key != "rows"}, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("trials", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--audit-only", action="store_true")
    args = parser.parse_args()
    summarize(args.trials, args.output, args.audit_only)
