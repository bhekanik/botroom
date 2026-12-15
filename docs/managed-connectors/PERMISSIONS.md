# Managed connection permissions and reauthorization

Botroom connects third-party apps through Composio (`server/connectors/managed/composio.ts`). Each provider exposes a different OAuth permission model. Botroom displays only the controls that the provider actually supports and never invents local permission toggles.

## Two permission models exist today

| Provider | Auth config in Composio | Scope control in Botroom | Permission inspection |
|---|---|---|---|
| Google (`googlesuper`) | Custom OAuth client (`use_custom_auth`), one auth config per service set | Service picker (`Choose services`, `Manage access`) triggers explicit Google OAuth consent | Verified via `https://oauth2.googleapis.com/tokeninfo` on sign-in |
| GitHub (`github`) | Composio-managed OAuth App (`use_composio_managed_auth`) | In-place `Reauthorize` through provider OAuth consent, plus `Manage on GitHub` (`https://github.com/settings/applications`) | Enforced by GitHub API; 403 / scope / org-restriction replies classify as `permission_missing` |
| Other non-Google apps | Composio-managed OAuth (`use_composio_managed_auth`) | `Reconnect` when expired (`needs_reconnect`) | Deferred until provider-specific capability and management URLs are verified |

## GitHub Actions read requirements

GitHub read tools live in `server/connectors/managed/catalog-github.ts`:

- `github_workflow_runs` (`GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY`)
- `github_workflow_run` (`GITHUB_GET_A_WORKFLOW_RUN`)
- `github_workflow_jobs` (`GITHUB_LIST_JOBS_FOR_A_WORKFLOW_RUN`)
- `github_check_runs` (`GITHUB_LIST_CHECK_RUNS_FOR_A_REF`)
- `github_commit_status` (`GITHUB_GET_THE_COMBINED_STATUS_FOR_A_SPECIFIC_REFERENCE`)

Exact GitHub REST API permission requirements:

- Public repositories: readable without private scopes.
- Private repositories with an OAuth App token (Composio-managed GitHub auth): requires the `repo` scope. Composio's default managed GitHub OAuth config requests `repo`, `user`, `gist`, `notifications`, `project`, `workflow`, and `codespace`. The `workflow` scope is only needed to modify `.github/workflows` files, not to read Actions runs or jobs.
- Private repositories with a custom GitHub App or fine-grained token: requires repository installation access plus `Actions: read`, `Checks: read`, and `Commit statuses: read`.
- Organizations with OAuth App access restrictions: an organization owner must approve the OAuth App in GitHub Authorized OAuth Apps settings.

## In-place reauthorization preserves the active connection

Reauthorizing a `ready` GitHub connection sends `{ action: 'reconnect', connectionId }` to `POST /api/v1/managed-connections`:

1. Botroom creates a new provider OAuth link and stores it as `pendingRemote` on the existing row.
2. The existing `remote` connection stays `ready` while sign-in is pending.
3. On `check`, Botroom verifies the signed-in GitHub login matches the existing `identity`.
4. If the login matches, Botroom swaps `remote` atomically and discards the old remote handle.
5. If sign-in fails, expires, is cancelled, or returns a different GitHub login, Botroom discards `pendingRemote` and keeps the existing `ready` connection unchanged.

## Extending permission controls to other providers

Any future provider added to `permissions` in `ManagedConnections` must follow four rules:

1. Never render scope toggles unless Botroom owns a custom OAuth client with distinct per-scope auth configs and verifies granted scopes from the provider after consent.
2. Never expand OAuth scopes silently. Every scope change requires explicit owner consent on the provider's OAuth screen.
3. Expose only verified read/write capability summaries and HTTPS provider management URLs.
4. Map provider 403 / scope / org-restriction errors to `permission_missing` with static Botroom copy, without passing raw provider text or tokens through.
