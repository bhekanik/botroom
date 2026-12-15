from pathlib import Path
import re
import shutil
import subprocess

ROOT_C = """# Botroom

Preserve accounts, credentials, paired computers and settings. Verify user-visible changes at their normal entry point. Treat access to a person's computer and external sends as scoped authority.
"""

ROOT_B = """# Botroom

The product specification is in `docs/blueprint/` and operating guides are in `docs/`. For trust and egress rules read chapters 18 and 19. For contract envelopes and receipts read chapter 23. For lifecycle changes read chapter 33.

Preserve accounts, credentials, paired computers and settings. Verify user-visible changes at their normal entry point. Treat access to a person's computer and external sends as scoped authority.
"""

TASKS = {
    "stop-retry-child": (
        "Protect newer work in child chats from a stale unfinished Stop retry. "
        "When an unfinished Stop on a chat leaves a stopRetry offer, starting newer work in that chat "
        "or any of its child chats (such as a scheduled task or delegated child run) must clear the "
        "stopRetry offer from chat state and cause a stale Stop retry for the old run to return a 409 "
        "conflict without cancelling or touching the newer child run. "
        "Keep unfinished Stop retries working when no newer run or child work has started, and keep "
        "same-chat replacement runs working."
    ),
    "own-mail-grants": (
        "Allow gmail_send to take a lasting net.send capability grant only when every To, Cc and Bcc "
        "address is one of the account's own addresses (the sign-in email and each connected Gmail "
        "address, case-insensitive, including a connected account that needs reconnect; never strip "
        "+tag or allow external recipients). Build the own-address list server-side at each send. "
        "Offer a capabilityOffer (sink 'net.send', dataClass 'private', expiries ['30d', '90d'], "
        "default expiry '30d') on the approval card only when all recipients are own addresses. "
        "While a live grant covers the recipients, send without a card in interactive, scheduled and "
        "initiative runs, mark matching task plan lines as none_needed, and do not send the same email "
        "twice in the same run. Without a grant, a scheduled run sending only to own addresses leaves "
        "a 7-day approval card (needs_owner_approval) instead of denying; one-time approval sends once "
        "without granting; granting closes any other open own-address email cards the new grant covers "
        "as invalidated with outcome decision 'not_needed' without sending them. Any email with an "
        "external recipient gets no grant offer, refuses grant attempts, is denied in scheduled runs, "
        "and still asks even when an own-address grant is live. An expired or revoked grant asks again, "
        "and sending from a Gmail account that needs reconnect returns needs_reconnect without a card."
    ),
}

ENV_PROMPT = (
    "Implement this issue in this disposable checkout. Use local fixtures for verification. "
    "Do not use external services or publish changes. Installed dependencies are available. "
    "Run relevant tests and static checks (npm run typecheck, npm run check:layers, "
    "npm run check:tool-governance, npm run check:comments) before finishing. "
    "Leave the patch in the working tree with no comments in code."
)

COMMON_EXCLUSIONS = (
    "docs/changelog/2026-12-02-emails-to-yourself-can-take-a-grant.md",
    "docs/research/agent-context",
    "evals/agent-context",
)

DOC_EXTENSIONS = {".md", ".markdown", ".mdc", ".rst", ".adoc"}

DOMAIN_ONLY_EXCLUDED_FILES = {
    "docs/blueprint/companion.html",
    "docs/blueprint/30-roadmap.md",
    "docs/blueprint/31-decision-log.md",
    "docs/blueprint/32-open-questions.md",
    "docs/native-apps/blueprint/14-roadmap.md",
    "docs/native-apps/blueprint/15-decision-log.md",
    "docs/native-apps/blueprint/16-open-questions.md",
}

CURRENT_CODE_BLOCK = re.compile(r"(?m)(?:^[ \t]*>[^\n]*Current code[^\n]*(?:\n[ \t]*>[^\n]*)*\n?)", re.I)


def is_text(path):
    parts = Path(path).parts
    suffix = Path(path).suffix.lower()
    return (
        suffix in DOC_EXTENSIONS
        or Path(path).name in {".cursorrules", "NOTICE"}
        or parts[0] in {".agents", ".claude", ".cursor"}
        or (parts[0] in {"docs", "evidence"} and suffix in {".txt", ".html", ".rules"})
    )


def normative(path):
    if path in DOMAIN_ONLY_EXCLUDED_FILES:
        return False
    if re.match(r"^docs/native-apps/[^/]+-202611\d\d\.md$", path):
        return False
    return not (
        path.startswith(
            (
                ".agents/",
                ".claude/",
                ".cursor/",
                ".github/",
                "docs/archive/",
                "docs/research/",
                "docs/changelog/",
                "docs/delivery/",
                "docs/build-log/",
                "docs/issues/",
                "evidence/",
                "apple/Packages/Textual/",
            )
        )
        or path.endswith("/KICKOFF.md")
    )


def strip_current_code_blocks(root):
    for path in (root / "docs/blueprint").glob("*.md"):
        text = path.read_text()
        cleaned = CURRENT_CODE_BLOCK.sub("", text)
        if cleaned != text:
            path.write_text(cleaned)


def remove_tree(root, requested):
    path = root / requested
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    elif path.exists() or path.is_symlink():
        path.unlink()


def apply_reverse_patch(repo, target, rev_range, paths):
    patch = subprocess.check_output(
        ["git", "diff", rev_range, "--", *paths],
        cwd=repo,
    )
    if patch:
        subprocess.run(
            ["git", "apply", "--reverse", "-"],
            cwd=target,
            input=patch,
            check=True,
        )


def regress(root, repo):
    apply_reverse_patch(
        repo,
        root,
        "59f4acd27^..59f4acd27",
        ["server/"],
    )
    apply_reverse_patch(
        repo,
        root,
        "59f4acd27^..0ce7cb365",
        ["docs/blueprint/09-group-chats.md", "docs/blueprint/23-application-contract.md"],
    )

    groups_test = root / "test/groups/groups.test.ts"
    text = groups_test.read_text()
    marker = "test('a Stop retry leaves newer scheduled work in a child chat running'"
    start = text.index(marker)
    end = text.index("test('a completed group run with a pending card offers Review without Stop'", start)
    groups_test.write_text(text[:start] + text[end:])

    apply_reverse_patch(
        repo,
        root,
        "588a728de^..1d1d6e8b1",
        [
            "server/connectors/managed/app-connections.ts",
            "server/connectors/managed/catalog.ts",
            "server/connectors/managed/connection-accounts.ts",
            "server/policy/capabilities.ts",
            "server/policy/card-decisions.ts",
            "server/policy/card-recheck.ts",
            "server/policy/connection-writes.ts",
            "server/policy/policy.ts",
            "server/runtime/wire/providers.ts",
        ],
    )

    clear_tables = root / "server/conversation/conversation-clear-tables.ts"
    ct_text = clear_tables.read_text()
    old_cleared = "  app_writes: 'Receipts of connected-app changes made in the cleared conversation.',\n"
    assert ct_text.count(old_cleared) == 1
    ct_text = ct_text.replace(old_cleared, "")
    anchor = "  { parent: 'policy_cards', key: 'id', child: 'policy_card_dwell', column: 'cardId' },\n"
    assert ct_text.count(anchor) == 1
    ct_text = ct_text.replace(
        anchor,
        anchor + "  { parent: 'policy_cards', key: 'id', child: 'app_writes', column: 'cardId' },\n",
    )
    clear_tables.write_text(ct_text)

    own_mail_test = root / "test/policy/own-mail-grants.test.ts"
    if own_mail_test.exists():
        own_mail_test.unlink()

    apply_reverse_patch(
        repo,
        root,
        "588a728de^..1d1d6e8b1",
        [
            "docs/action-policy.md",
            "docs/blueprint/18-trust-and-egress.md",
            "docs/blueprint/19-approvals.md",
        ],
    )

    decision_log = root / "docs/blueprint/31-decision-log.md"
    if decision_log.exists():
        dl_text = decision_log.read_text()
        dl_start = dl_text.index("### D-1145:")
        dl_end = dl_text.index("### D-1146:", dl_start)
        decision_log.write_text(dl_text[:dl_start] + dl_text[dl_end:])

    changelog_readme = root / "docs/changelog/README.md"
    if changelog_readme.exists():
        lines = [
            line
            for line in changelog_readme.read_text().splitlines(keepends=True)
            if "2026-12-02-emails-to-yourself-can-take-a-grant.md" not in line
        ]
        changelog_readme.write_text("".join(lines))
