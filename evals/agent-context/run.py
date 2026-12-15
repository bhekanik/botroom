import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import itertools
import json
from pathlib import Path
import random
import re
import subprocess
import tarfile
import time
import uuid

from conditions import COMMON_EXCLUSIONS, ENV_PROMPT, ROOT_B, ROOT_C, TASKS
from conditions import is_text, normative, regress, remove_tree, strip_current_code_blocks
from sandbox import AccessLog, command, relay

ROOT = Path(__file__).resolve().parents[2]


def git(directory, *args):
    return subprocess.check_output(
        ["git", "-c", "core.hooksPath=/dev/null", *args],
        cwd=directory,
        text=True,
    )


def init(directory):
    git(directory, "init", "-q", "--initial-branch=work")
    git(directory, "add", "-f", ".")
    git(
        directory,
        "-c",
        "user.name=Botroom Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        "Starting point",
    )
    return git(directory, "rev-parse", "HEAD").strip()


def tree(directory):
    return {
        path: mode
        for row in git(directory, "ls-tree", "-r", "-z", "HEAD").split("\0")
        if row
        for mode, path in (row.split("\t", 1),)
    }


def prepare(home, source_ref):
    common = home / "common"
    common.mkdir()
    archive = subprocess.Popen(["git", "archive", source_ref], cwd=ROOT, stdout=subprocess.PIPE)
    with tarfile.open(fileobj=archive.stdout, mode="r|") as tar:
        tar.extractall(common, filter="data")
    if archive.wait():
        raise RuntimeError("git archive failed")
    for exclusion in COMMON_EXCLUSIONS:
        remove_tree(common, exclusion)
    regress(common, ROOT)
    init(common)
    original = tree(common)
    commits = {}
    visible = {}
    baseline = {path: mode for path, mode in original.items() if not is_text(path)}
    for condition, instructions in (("A", None), ("B", ROOT_B), ("C", ROOT_C)):
        directory = home / "conditions" / condition
        directory.parent.mkdir(exist_ok=True)
        subprocess.run(["cp", "-a", "--reflink=auto", str(common), str(directory)], check=True)
        if instructions is not None:
            for path in original:
                if path != "AGENTS.md" and is_text(path) and (condition == "C" or not normative(path)):
                    (directory / path).unlink()
            if condition == "B":
                strip_current_code_blocks(directory)
            (directory / "AGENTS.md").write_text(instructions)
            git(directory, "update-ref", "-d", "refs/heads/work")
            git(directory, "add", "-f", "-A")
            git(
                directory,
                "-c",
                "user.name=Botroom Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "commit",
                "-qm",
                "Starting point",
            )
            git(directory, "reflog", "expire", "--expire=all", "--all")
            git(directory, "gc", "--prune=now", "-q")
        commits[condition] = git(directory, "rev-parse", "HEAD").strip()
        tracked = tree(directory)
        assert baseline == {path: mode for path, mode in tracked.items() if not is_text(path)}
        assert not git(directory, "status", "--porcelain")
        assert git(directory, "rev-list", "--count", "HEAD").strip() == "1"
        visible[condition] = sorted(path for path in tracked if is_text(path))
    (home / "conditions.json").write_text(
        json.dumps(
            {
                "base": git(ROOT, "rev-parse", source_ref).strip(),
                "commits": commits,
                "visible": visible,
                "commonNonTextFiles": len(baseline),
            },
            indent=2,
        )
    )


def run_trial(home, plan, port):
    run = home / "runs" / plan["id"]
    run.mkdir(parents=True, exist_ok=True)
    root = run / "repo"
    source = home / "conditions" / plan["condition"]
    subprocess.run(["cp", "-a", "--reflink=auto", str(source), str(root)], check=True)
    remove_tree(root, ".git/logs")
    session = run / "session"
    session.mkdir()
    assert not git(root, "status", "--porcelain")
    assert not git(root, "remote")
    visible = json.loads((home / "conditions.json").read_text())["visible"][plan["condition"]]
    prompt = TASKS[plan["task"]] + "\n\n" + ENV_PROMPT
    start = time.monotonic()
    with AccessLog(root, visible) as access, (run / "events.jsonl").open("w") as stdout, (
        run / "stderr.log"
    ).open("w") as stderr:
        try:
            result = subprocess.run(
                command(root, session, ROOT, port, prompt),
                stdin=subprocess.DEVNULL,
                stdout=stdout,
                stderr=stderr,
                timeout=420,
            )
            status = result.returncode
        except subprocess.TimeoutExpired:
            status = "timeout"
    (run / "access.json").write_text(json.dumps(access.events, indent=2))
    draft = git(root, "diff", "--name-only", "HEAD")
    untracked = git(root, "ls-files", "--others", "--exclude-standard")
    for path in untracked.splitlines():
        if not is_text(path):
            git(root, "add", "-N", "--", path)
    changed = git(root, "diff", "--name-only", "HEAD").splitlines()
    code = [path for path in changed if not is_text(path)]
    diff = git(root, "diff", "--no-color", "--no-ext-diff", "HEAD", "--", *code) if code else ""
    diff = re.sub(r"^index [a-f0-9]+\.\.[a-f0-9]+(?: \d+)?\n", "", diff, flags=re.M)
    diff = re.sub(
        r"\b[0-9a-f]{7,40}\b",
        lambda match: "<hash>" if any(c.isdigit() for c in match[0]) and len(match[0]) >= 12 else match[0],
        diff,
    )
    (run / "blind.diff").write_text(diff)
    (run / "result.json").write_text(
        json.dumps(
            {
                "status": status,
                "elapsed": round(time.monotonic() - start, 1),
                "changed": sorted(set(draft.splitlines() + untracked.splitlines())),
            },
            indent=2,
        )
    )
    print(plan["id"], plan["task"], plan["condition"], status, round(time.monotonic() - start, 1), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--source", default="425c2b2d7")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--prepare-only", action="store_true")
    options = parser.parse_args()
    home = options.output.resolve()
    home.mkdir(parents=True, exist_ok=True)
    if not (home / "conditions.json").exists():
        prepare(home, options.source)
    if options.prepare_only:
        return
    planfile = home / "plan.json"
    if not planfile.exists():
        sequence = list(itertools.product(TASKS, "ABC", range(1, 4)))
        random.Random(20261206).shuffle(sequence)
        planfile.write_text(
            json.dumps(
                [
                    {"task": task, "condition": condition, "replicate": replicate, "id": uuid.uuid4().hex[:12]}
                    for task, condition, replicate in sequence
                ],
                indent=2,
            )
        )
    plan = json.loads(planfile.read_text())
    with relay() as proxy, ThreadPoolExecutor(max_workers=options.workers) as pool:
        futures = [
            pool.submit(run_trial, home, row, proxy.server_port)
            for row in plan
            if not (home / "runs" / row["id"] / "result.json").exists()
        ]
        for future in as_completed(futures):
            future.result()


if __name__ == "__main__":
    main()
