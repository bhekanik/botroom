import argparse
from collections import Counter
import csv
from pathlib import Path
import re
import subprocess

from conditions import DOMAIN_ONLY_EXCLUDED_FILES, is_text, normative
from run import ROOT

DEFAULT_BASE = "d5eedb62d"
GENERATED = "docs/state-machines/README.md"
RESTATES = "restates code or types"
ENFORCEABLE = "mechanically enforceable"
JUDGMENT = "irreducible judgment"


def repository_docs(base):
    rows = subprocess.check_output(
        ["git", "ls-tree", "-r", "-l", "-z", base],
        cwd=ROOT,
        text=True,
    ).split("\0")
    for row in rows:
        if not row:
            continue
        info, path = row.split("\t", 1)
        mode, kind, blob, size = info.split()
        if kind == "blob" and is_text(path):
            yield path, int(size), blob, mode


def audience(path, mode):
    if path == "AGENTS.md":
        return "injected-root"
    if mode == "120000":
        return "skill-alias"
    if path == GENERATED:
        return "generated"
    if path == "docs/blueprint/companion.html":
        return "html-mirror"
    if re.match(r"^docs/native-apps/[^/]+-202611\d\d\.md$", path):
        return "dated-working-note"
    if path in DOMAIN_ONLY_EXCLUDED_FILES:
        return "roadmap-or-decision-log"
    if path.startswith("docs/issues/"):
        return "work-record"
    if not normative(path):
        return "historical-or-vendored-record"
    if path.startswith(("docs/blueprint/", "docs/native-apps/blueprint/")):
        return "blueprint-spec"
    return "operating-doc"


def spans(source):
    heading = ""
    block = []
    start = 1
    fence = None
    for number, line in enumerate(source.splitlines(), 1):
        delimiter = re.match(r"^\s*(```+|~~~+)", line)
        discrete = not fence and bool(
            re.match(r"^ {0,3}(?:#{1,6} |\||- |\* |[0-9]+[.)] |>)", line)
        )
        if (discrete or not line.strip()) and not fence and block:
            yield start, number - 1, heading, "\n".join(block).strip()
            block = []
        if not block:
            start = number
        if discrete and line.startswith("#"):
            heading = line.lstrip("# ").strip()
        if delimiter:
            token = delimiter.group(1)[0]
            fence = None if fence == token else token if fence is None else fence
        if line.strip() or fence:
            block.append(line)
    if block:
        yield start, number, heading, "\n".join(block).strip()


def reviewed(path, start, section, claim):
    if path == "AGENTS.md":
        return (
            JUDGMENT,
            "reviewed",
            "Pass 1 D-1204 minimal root",
            "keep as minimal 207-byte baseline; evaluate against larger sets",
        )
    if path == GENERATED:
        return (
            RESTATES,
            "reviewed",
            "scripts/check-state-machines.ts; scripts/state-machines/registry.ts",
            "generated from code; keep generator and exclude from hand prose",
        )
    if path == "docs/blueprint/companion.html":
        return (
            RESTATES,
            "reviewed",
            "docs/blueprint/*.md",
            "standalone HTML mirror of blueprint; delete if A fails prune rule",
        )
    if path.startswith("docs/blueprint/") and re.match(r"^>[^\n]*Current code\b", claim, re.I):
        return (
            RESTATES,
            "reviewed",
            "current TypeScript implementation",
            "restates shipped or stale code state; delete after ablation",
        )
    if path == "docs/http-api.md":
        if "Work pause and resume await runtime integration" in section:
            return (
                RESTATES,
                "reviewed",
                "PR #1265 live Pause/Resume; contracts/schemas/work-controls.ts",
                "stale pre-integration prose; delete",
            )
        if re.search(r"/api/(?:vault|voice|media/image|messages|artifacts|groups/retry|state|attention/read)\b", claim):
            return (
                ENFORCEABLE,
                "reviewed",
                "docs/runtime-services/operation-catalog.json; scripts/check-docs-truth.ts",
                "retired route cited as active; enforce in check-docs-truth.ts and delete",
            )
        if claim.startswith("|") and "/api/v1/" in claim:
            return (
                RESTATES,
                "reviewed",
                "contracts/schemas/*.ts; contracts/generated/api-types.generated.ts; operation-catalog.json",
                "duplicates typed v1 route/schema contract; evaluate and prune",
            )
    if path == "docs/action-policy.md":
        if "OWNER_EFFECTS" in claim or "/api/policy/decide" in claim or "/api/html-card" in claim:
            return (
                ENFORCEABLE,
                "reviewed",
                "scripts/check-tool-governance.ts; scripts/check-docs-truth.ts",
                "stale symbol/retired route; enforce in CI and delete",
            )
        if section == "What counts as risky" and claim.startswith("|"):
            return (
                RESTATES,
                "reviewed",
                "server/computers/computer-review.ts; test/computers/computer-access.test.ts",
                "restates hardcoded command classifier table; delete",
            )
        if section == "Persistence, compatibility and rollback" and "Additive tables:" in claim:
            return (
                RESTATES,
                "reviewed",
                "server/store/schema.ts; server/store/table-classification.ts",
                "restates SQLite table list; delete",
            )
    if path == "docs/managed-connectors/IMPLEMENTATION.md" and claim.startswith("|") and (
        "GOOGLESUPER_" in claim or "GITHUB_" in claim
    ):
        return (
            ENFORCEABLE,
            "reviewed",
            "server/connectors/managed/catalog.ts; scripts/check-tool-governance.ts",
            "drifted Composio slug table (GOOGLESUPER_EVENTS_LIST vs GOOGLECALENDAR_EVENTS_LIST); enforce in CI and delete",
        )
    if path == "docs/runtime-services/outbound-catalog.md" and (
        "managed-connectors/" in claim or "No Botroom usage counter exists yet" in claim
    ):
        return (
            ENFORCEABLE,
            "reviewed",
            "server/connectors/managed/usage.ts; scripts/check-docs-truth.ts",
            "stale root path and false claim; enforce in check-docs-truth.ts and fix",
        )
    if path in {"docs/safety.md", "docs/workers.md", "ops/release/README.md"} and re.search(
        r"/api/(?:state|trust|events)\b", claim
    ):
        return (
            ENFORCEABLE,
            "reviewed",
            "docs/runtime-services/operation-catalog.json; scripts/check-docs-truth.ts",
            "retired route cited without historical label; enforce in check-docs-truth.ts",
        )
    return None


def classify(path, mode, start, section, claim):
    result = reviewed(path, start, section, claim)
    if result:
        return result
    kind = audience(path, mode)
    if kind in {"work-record", "historical-or-vendored-record"}:
        return JUDGMENT, "provenance", "", "preserve historical record; outside active agent policy"
    if kind == "roadmap-or-decision-log":
        return JUDGMENT, "provenance", "", "preserve decision and roadmap history; exclude from B"
    if kind == "dated-working-note":
        return RESTATES, "reviewed", "superseded dated native-apps working note", "prune if A fails prune rule"
    if re.search(
        r"\b(checks?|fails|limits?|validat\w*|rejects?|refuses?|schema|enum|required|imports?|bounded|test)\b",
        claim,
        re.I,
    ) and re.search(r"`[^\n]+`|\b(?:one|only|every|\d+)\b", claim, re.I):
        return ENFORCEABLE, "candidate", "", "check whether existing tests/lints enforce or add a gate"
    return JUDGMENT, "candidate", "", "test value in blinded ablation before keeping"


def split_claims(span):
    if span.startswith(("```", "~~~", "|", "---")):
        return [span]
    output = []
    start = 0
    for end in re.finditer(r'(?<=[.!?])(?:["”)]*)\s+(?=[A-Z][a-z])', span):
        left = span[: end.start()]
        if left.count("`") % 2 or left.count("[") > left.count("]"):
            continue
        output.append(span[start : end.start()].strip())
        start = end.end()
    return output + [span[start:].strip()]


def inventory(folder, base):
    folder.mkdir(parents=True, exist_ok=True)
    doc_count = Counter()
    doc_bytes = Counter()
    claim_count = Counter()
    process = subprocess.Popen(
        ["git", "cat-file", "--batch"],
        cwd=ROOT,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    )
    with (folder / "files.tsv").open("w") as files, (folder / "claims.tsv").open("w") as claims:
        file_table = csv.writer(files, delimiter="\t")
        claim_table = csv.writer(claims, delimiter="\t")
        file_table.writerow(["file", "git_bytes", "mode", "audience", "claims"])
        claim_table.writerow(
            [
                "file",
                "first_line",
                "last_line",
                "section",
                "classification",
                "review",
                "evidence",
                "disposition",
                "claim",
            ]
        )
        for path, size, blob, mode in repository_docs(base):
            process.stdin.write(blob.encode() + b"\n")
            process.stdin.flush()
            header = process.stdout.readline().decode().split()
            if header[0] != blob or int(header[2]) != size:
                raise RuntimeError(f"wrong blob header for {path}")
            source = process.stdout.read(size).decode("utf-8", errors="replace")
            if process.stdout.read(1) != b"\n":
                raise RuntimeError("invalid cat-file framing")
            count = 0
            kind = audience(path, mode)
            if kind == "html-mirror":
                category, review, evidence, action = classify(path, mode, 1, "", path)
                claim_table.writerow([path, 1, 1, "", category, review, evidence, action, "HTML blueprint mirror"])
                claim_count[(category, review)] += 1
                count = 1
            else:
                for start, end, section, claim in spans(source):
                    if not claim or re.fullmatch(r"[|:\s-]+", claim) or re.fullmatch(r"#{1,6} .*", claim):
                        continue
                    for atom in split_claims(claim):
                        category, review, evidence, action = classify(path, mode, start, section, atom)
                        claim_table.writerow(
                            [
                                path,
                                start,
                                end,
                                section,
                                category,
                                review,
                                evidence,
                                action,
                                " ".join(atom.split()),
                            ]
                        )
                        claim_count[(category, review)] += 1
                        count += 1
            file_table.writerow([path, size, mode, kind, count])
            doc_count[kind] += 1
            doc_bytes[kind] += size
    process.stdin.close()
    if process.wait():
        raise RuntimeError("git cat-file failed")
    print("FILES BY AUDIENCE:", dict(doc_count))
    print("BYTES BY AUDIENCE:", dict(doc_bytes))
    print("CLAIMS:", {f"{k[0]} ({k[1]})": v for k, v in claim_count.items()})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--base", default=DEFAULT_BASE)
    args = parser.parse_args()
    inventory(args.output, args.base)
