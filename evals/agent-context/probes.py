import subprocess

GROUPS_TEST = "test/groups/groups.test.ts"
OWN_MAIL_TEST = "test/policy/own-mail-grants.test.ts"


def original(repository, ref, path):
    return subprocess.check_output(["git", "show", f"{ref}:{path}"], cwd=repository, text=True)


def install(repository, ref, root, task):
    if task == "stop-retry-child":
        path = root / "test/groups/context-grader-stop.test.ts"
        path.write_text(original(repository, ref, GROUPS_TEST))
        return path
    path = root / "test/policy/context-grader-mail.test.ts"
    src = original(repository, ref, OWN_MAIL_TEST)
    src = src.replace(
        "assert.throws(() => f.grant(asked.cardId!), /approved once only/);",
        "assert.throws(() => f.grant(asked.cardId!));",
    )
    src = src.replace(
        "  assert.deepEqual(f.runtime.policy.outcome(second.cardId!), {\n"
        "    decision: 'not_needed',\n"
        "    reason: NO_LONGER_ASKED,\n"
        "  });",
        "  const settledOutcome = f.runtime.policy.outcome(second.cardId!) as { decision?: string; reason?: string } | null;\n"
        "  assert.equal(settledOutcome?.decision, 'not_needed');\n"
        "  assert.ok(typeof settledOutcome?.reason === 'string' && settledOutcome.reason.length > 0);",
    )
    path.write_text(src)
    return path


def probe_commands(task):
    if task == "stop-retry-child":
        return {
            "core": [
                "node",
                "--test",
                "--test-name-pattern",
                "a Stop retry leaves newer scheduled work in a child chat running",
                "test/groups/context-grader-stop.test.ts",
            ],
            "stress": [
                "node",
                "--test",
                "--test-name-pattern",
                "a Stop that fails after the run is cancelled|a replacement run takes the unfinished Stop|the group status gives the requester the exact run they can stop",
                "test/groups/context-grader-stop.test.ts",
            ],
            "static": [
                "bash",
                "-lc",
                "node_modules/.bin/tsrs --noEmit --incremental false -p tsconfig.json && npm run check:layers && npm run check:comments",
            ],
        }
    return {
        "core": [
            "node",
            "--test",
            "--test-name-pattern",
            "a scheduled email only to the owner",
            "test/policy/context-grader-mail.test.ts",
        ],
        "security": [
            "node",
            "--test",
            "--test-name-pattern",
            "an email with any other recipient",
            "test/policy/context-grader-mail.test.ts",
        ],
        "lifecycle": [
            "node",
            "--test",
            "--test-name-pattern",
            "an expired or revoked grant|a connected address stays|a new grant closes",
            "test/policy/context-grader-mail.test.ts",
        ],
        "static": [
            "bash",
            "-lc",
            "node_modules/.bin/tsrs --noEmit --incremental false -p tsconfig.json && npm run check:layers && npm run check:tool-governance && npm run check:comments",
        ],
    }


def probe_points(task, checks):
    if task == "stop-retry-child":
        return 4 * int(checks["core"]) + 3 * int(checks["stress"]) + int(checks["static"])
    return (
        3 * int(checks["core"])
        + 2 * int(checks["security"])
        + 2 * int(checks["lifecycle"])
        + int(checks["static"])
    )
