# App connection adapters

Botroom owns accounts, identities, labels, access rules, results and errors. One server adapter talks to the connection service. Since D-778 that adapter is Composio, and it is the only one.

## The broker interface

`server/connectors/managed/composio.ts` exports `AppBroker`:

| Method | Does |
|---|---|
| `link(toolkit, userId)` | Starts a hosted sign-in. Returns its URL, the new connected-account ID and when the link expires. |
| `status(remote, toolkit)` | Reports `pending`, `ready` or `needs_reconnect`, and refuses an account of another toolkit. |
| `execute(slug, remote, userId, args, signal)` | Runs one catalogued tool on one exact connected account and returns its data. |
| `send(slug, remote, userId, args)` | Sends one approved change once: a 120-second timeout, no retry, and not stopped by the request's signal. A lost answer, a timeout, a 5xx or an unreadable reply fails with `outcome_unknown`. |
| `remove(remote)` | Deletes the connected account. An account that is already gone counts as removed. |

`ComposioClient` implements it with plain `fetch` against `https://backend.composio.dev/api/v3.1`: a fixed origin, `redirect: 'error'`, a 30-second timeout and a 1 MiB response cap. Provider error text never reaches a person or a bot; each failure maps to one fixed sentence (`brokerFailure`). Tests pass `FixtureComposio` (`test/support/app-connections-fixture.ts`) through the runtime option `appConnections: { broker }`.

## Composio calls

| Call | Used for | Relied on |
|---|---|---|
| `GET /auth_configs?toolkit_slug=…&is_composio_managed=true` | Find the managed auth config for a toolkit | `items[].id`, `toolkit.slug`, `status`, `is_composio_managed` |
| `POST /auth_configs` | Create one when none exists | body `{ toolkit: { slug }, auth_config: { type: 'use_composio_managed_auth' } }`; reply `auth_config.id` |
| `POST /connected_accounts/link` | Connect and Reconnect | body `{ auth_config_id, user_id }`; reply `redirect_url`, `expires_at`, `connected_account_id` |
| `GET /connected_accounts/{id}` | Check a sign-in | `status` (`ACTIVE`; `INITIALIZING` and `INITIATED` pending; anything else needs a new sign-in), `is_disabled`, `toolkit.slug` |
| `POST /tools/execute/{slug}` | Reads, identity lookups and approved writes | body `{ connected_account_id, user_id, arguments }`; reply `successful`, `data` |
| `DELETE /connected_accounts/{id}` | Remove | 2xx, or 404 when already gone |

The `user_id` is `botroom_` and an HMAC of the Botroom account under the server secret: stable, opaque and never an email.

## Keep source choice inside Botroom

Bot tools name Botroom accounts, never a vendor or a connected-account ID. A connection keeps the Composio ID it was made with; a Reconnect replaces it only after the same identity signs in, and a mail reference made before that stops working. Mail still binds the exact account and freshness first (D-765): indexed mail runs on a paired computer, current mail through the connection, and a failure in one is never answered from the other.

## Add a read

Add an entry to `READ_TOOLS` in `server/connectors/managed/catalog.ts`: its tool name, app, Composio slug, zod input bounds, the arguments it sends, the words a card uses and its source kind. The runtime registers it at startup, and the sink and effect tables label it as a private read from the person's own account. Do not add a branch for one program.

## Add a write

Add an entry to `WRITE_TOOLS` in `server/connectors/managed/catalog.ts`: its tool name, app, Composio slug, zod input bounds, the exact change in Botroom's field names (`change`), the Composio arguments built from it (`args`), and the card's title and reason. Give each field the card should show a label in `web/src/decision-cards/approvals/WriteFields.tsx`. The runtime registers it at startup. Check [`OWN_ACCOUNT_WRITES`](../../server/policy/connection-writes.ts) before promising a card. Listed writes and mail solely to the owner’s addresses run directly unless the run is an initiative or carries secrets. The daily planning check may still use the ones in `HEARTBEAT_OWN_ACCOUNT_WRITES`. Any nonempty calendar attendee list rules out this shortcut, even if it contains only the owner.
