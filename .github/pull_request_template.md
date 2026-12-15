## Outcome

What can the user do after this change? State what remains unverified.

## Source and ownership

- Base / head commit:
- Worktree and shared-file owner agreement:
- Required source/design/independent review:

## Verification

- [ ] Reviewed the complete diff and scanned staged files for secrets/private data.
- [ ] Ran `npm run check` (the pre-push hook runs it), then affected tests, then `npm test` on this source.
- [ ] Recorded commands, counts and failures/skips honestly.
- [ ] Replaced or reshaped the surface where that is the better design (D-504), with its tests updated rather than ported around the old shape.
- [ ] Checked relevant docs against actual APIs/configuration.
- [ ] Recorded schema, restart and recovery behavior where applicable, and the stopped backup for a schema change (D-504, D-784).

## Release

- Commit and built-file manifest:
- Existing-state rehearsal / coherent backup:
- Idle checks and activation owner:
- Consuming-client journey / phone or other required environments:
- Forward-repair path:

A merged PR is not deployment. Do not include databases, credentials, raw browser captures, backups or personal account data. Follow [ops/release/README.md](../ops/release/README.md).
