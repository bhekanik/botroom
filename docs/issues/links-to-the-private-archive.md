# Design docs link to files that are not in this repository

Status: open.

`docs/blueprint/`, `docs/native-apps/` and `docs/research/` have 361 relative links to files that do not exist here. Most point to `docs/archive/`, `docs/build-log/`, `docs/delivery/` and old files in `docs/issues/`. Those folders stayed in the private archive when Botroom became public on 15 December 2026.

The guides in `docs/*.md`, the README files and `docs/managed-connectors/` had the same problem. Their links are fixed.

## Why nothing caught it

`npm run check:docs-truth` checks repository paths written in backticks and server routes. It does not check Markdown links.

## Next step

1. Extend `scripts/check-docs-truth.ts` to fail on a relative Markdown link whose file is missing. Start with the operating docs it already reads, which now pass.
2. In the design docs, keep the decision ID or link text and remove the dead link. Delete sentences that only point to a missing record.
3. Add the design folders to the check.
