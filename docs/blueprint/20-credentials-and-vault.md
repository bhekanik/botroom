# 20: Credentials and the vault

> **A fill follows the vault grant (D-773).** No per-fill card is shown and a fill does not expire with its slice: the grant's account, bot and declared host authorize it. Necessary questions and credential inputs stay open across run timeouts and restarts. A card, grant or input described below as expiring at the end of a run is read with that. See [the operating principles](07-work-and-autonomy.md#bots-investigate-use-granted-access-and-wait-for-answers).

> **Bot-owned computers follow D-763.** A bot browses public HTTPS sites and acts on its own computer under `egress:public-web` and `block_private` without site grants or routine action cards. Controlled or protected allowlist profiles and paired personal desktops keep their separate boundaries, named explicitly below.

A bot that needs a password, token or key asks for it with a card in the conversation. The person types it, and the value goes into an encrypted per-account vault. From then on the bot uses it without ever reading it. Everything in this document follows from that one sentence: **a secret is used, never read.**

Computer tools use three ways to supply a credential. [Starling](#starling-checks-the-grant-before-and-after-a-read) runs on the server and needs no computer.

| # | Carrier | The bot's computer holds | Used for |
|---|---|---|---|
| 1 | `{{secret:name}}` substituted at dispatch | the value, for one command | any computer, any CLI; the fallback |
| 2 | a placeholder the egress proxy resolves | a reference, never a value | bound HTTPS hosts on a bot computer (D-378) |
| 3 | `secret_fill` in a protected browser profile | the value for one fill, in memory | a sign-in form a browser must submit |

The vault, the audience and the review are one system and are specified together here. Whether a crossing is allowed is [18](18-trust-and-egress.md); the card anatomy is [19](19-approvals.md); the browser's protected profile is [17](17-browser-and-desktop-use.md); the bot computer's network is [16](16-bot-computers.md).

## Public research uses a checked brief and a separate model context

D-761 amends D-755. The private main context uses `public_research` with an automatic public-data check. Public-only briefs run without a card. A private or uncertain brief asks once and names the concern. The public model receives no private history, About you, memory, responsibility, work brief, goals, constraints or private tools. It receives the authorized brief, fixed guidance and its own public results only.

The public guest is one public workload. Both token carriers permit public HTTPS without host grants. Token kind does not prove the guest process. Public and controlled homes, checkpoints and token lists stay separate. Public tokens have no private range. Sends retain per-action authority. Results return as bounded untrusted data.

Regular `cloud_acquire` defaults to a bot-owned computer under `egress:public-web` with `block_private` (D-763); controlled allowlist profiles and `protected` credential profiles are separate opt-in modes. The private context cannot drive an isolated `public_research` lease. Missing boundary metadata denies before locator dispatch. Stop, expiry and the parent's remaining tool budget bind the hidden research run.

The public context cannot use `secret_fill`, request credentials or acquire a controlled profile. The private main context still uses `needs: "credential"` for protected work. The existing account, bot and declared-host scope remains; D-773 removes per-fill approvals.

See [the operating contract](../computers.md#public-browsing-can-use-a-separate-clean-home) for exact tools, approval scope and proxy checks. [Live acceptance](../delivery/verification/public-browsing-20261114/result.md) passed on 14 November 2026 in release `1e4da936f458`, source `17cbdaafaeaea8630b1077c16c9a0dbb88a44aaa`. The record separates live proof from local proxy and context tests.

## Secrets are used, never read

Write-only is not a storage setting; it is the product rule. There is no reveal, no last four, no copy button and no "show" toggle. Replace and Delete are the only ways to change a value. A last four is right for an API key and wrong for a short PIN, and a reveal button turns the vault back into a password manager the model can be talked into reading (D-348).

The consequence to design for: a person who has lost a value cannot recover it. The card and Settings therefore never imply otherwise. The copy is "Botroom can't show it to you. Replacing is the only way to change it."

## Four credential stores, and they never merge

Botroom holds four different kinds of credential. Each has its own owner, its own storage and its own reader, and none can be used as another.

| Store | Belongs to | Where it lives | What can read it | Used for |
|---|---|---|---|---|
| Provider keys | one account, one provider | `provider_keys`, AES-256-GCM under HKDF-SHA256 of the server secret with salt `botroom provider keys` and info `botroom/provider-keys/v1 aes-256-gcm`, account + provider as associated data | the server, for that account's request only | paying for a model, a search or a voice |
| Model subscriptions | one account | Pi auth store per account (`data/subscriptions/<sha256(account)>/auth.json`); the workspace owner keeps `PI_AUTH_PATH` | Pi, in the request it serves | included-model calls |
| Worker CLI authentication | the computer | on the computer, in that computer's own home (an `auth:` advertisement) | the CLI on that computer | `gh`, `mxr`, `ms-todo` |
| Vault secrets | one account | `vault_values`, this document | the vault, for computer operations and approved server requests | acting somewhere else on the person's behalf |

- **A provider key is never a `{{secret:}}` and a vault secret never pays for a model.** They have different jobs: a provider key identifies who pays; a vault secret is authority to act. One store's row must never decrypt as another's, which is why each has its own HKDF context (D-348).
- **A provider key keeps its last four; a vault secret keeps nothing.** The difference is deliberate and is why they are not one table.
- **Only a key that pays for a call is borrowed, and only from the owner.** A member with none of their own uses the owner's model, search and speech keys, ChatGPT sign-in, and `firecrawl_api_key` for `job_search` (D-824) while the owner shares them (D-646). All other vault secrets, mail and calendar sign-ins and paired computers are never borrowed, and no route uses another member's credential (D-356). The app's own sign-in grants no worker, cloud or vault capability.
- **A CLI sign-in on a computer is not in the vault.** It lives where the tool reads it, and a secret cannot be used to create one.

## The vault is account-scoped, write-only and side-table only

### Storage

AES-256-GCM. The data key is HKDF-SHA256 of `BETTER_AUTH_SECRET` with salt `botroom vault` and info `botroom/vault/v1 aes-256-gcm`. The associated data is `account\0secretId\0name\0field`, so a row copied to another account, renamed, or moved to another field fails to decrypt and the vault says so plainly instead of guessing. Each value is sealed with its own IV; `iv`, `ciphertext` and `tag` are separate columns.

Side tables only: `vault_secrets`, `vault_values`, `vault_retired`, `vault_audit`, plus `credential_requests` and `credential_bindings`. No existing table gains a column, so an earlier release ignores them and a rollback needs no migration step (D-348, [02](02-data-model.md)).

### What is stored in the clear

Name, label, purpose, field names, which fields are secret, declared use, audience, `created`, `updated`, `lastUsed`. No value, no last four, no length, no hash of a value.

### Bounds

| Thing | Rule |
|---|---|
| Name | `^[a-z][a-z0-9_]{0,47}$`, unique per account (a clash is refused; Replace is the only overwrite) |
| Field name | `^[a-z][a-z0-9_]{0,31}$`, unique within the secret |
| Fields | 1–4; a login is a text `username` plus a secret `password` |
| Label | 1–80 characters |
| Purpose | up to 300 characters |
| Secret value | 4–8192 characters, no NUL, trailing CR/LF stripped |
| Text field value | at least 1 character |
| Declared hosts | up to 8, exact or `*.suffix`, lowercased, one trailing dot stripped, up to 253 characters |
| Declared programs | up to 8 names, `[A-Za-z0-9._+-]{1,64}` |
| Audience | up to 100 bot ids plus the "All your bots" marker |
| Binding hosts | 1–3 exact host names per binding |
| Binding methods | inside `GET, HEAD, POST, PUT, PATCH, DELETE` |

### Failure and rotation

- **No `BETTER_AUTH_SECRET`, no vault.** The vault reports `available: false`, every Settings row says the vault is not set up, and `request_credential` fails with "The vault isn't set up on this server". Nothing is stored in plaintext and there is no degraded mode.
- **Changing the server secret makes every value unreadable.** Each row shows "Can't be read. Replace it in Settings → Safety → Keys and passwords." Nothing falls back, and no partial value is shown. A value that cannot be decrypted is also never matched by redaction, so the vault reports the row as unreadable rather than pretending it can hide a value it cannot see.
- **An unreadable value blocks use.** `resolve` and the proxy refuse with `credential_unreadable`; the job is cancelled before anything starts, with that reason on it (D-392).

### Isolation

Every call is keyed by the signed-in account. Another account's secret is reported exactly like a missing one: same message, same status, no distinction. A secret is never resolved for a bot its account does not own (`privacy.ownsBot`), never for a request from another account, and never in a group for a request made by someone else (D-338, D-354, D-355).

## A person adds a secret, and no bot uses it until the person chooses

Settings → Safety → Keys and passwords has **Add** with two shapes: one value, or a username and a password. The label suggests a name; the person can change it. The audience starts **empty**. A secret with no bot in its audience is stored and used by nobody, and its row says so ("No bots yet").

- **Why empty by default:** saving a value and granting its use are two decisions. Collapsing them means a paste in Settings quietly arms every bot in the house.
- **A bot's request adds only the requesting bot** to the audience. The person widens or narrows the rest in Settings, and only to bots that account owns.
- **Replace** takes a new value per field and leaves the audience, declared use and bindings alone: a rotation is not a re-grant. The new value leaves page state the moment the request is sent, whatever the answer.
- **Delete** removes the secret, its values and its bindings, retires the ciphertext for redaction (below), and cancels any job still waiting on it.
- **Every change is audited:** `saved`, `replaced`, `deleted`, `scope_changed`, `use_changed`, each with the secret name and the bot when there is one.

## "All your bots" is an audience, not an allow

A secret carries a `bots` list, or the marker `*` meaning "All your bots". The marker is resolved against bot ownership on every read, so a bot created later is included without editing the secret (D-350).

It says **who may reference the secret**, and nothing more (D-394). Every use still passes declared-use review and egress policy, no rule is created by it, and it can never reach another account or skip a review. The three reasons:

1. The product rule is that no rule may apply across accounts or skip review (D-330).
2. A bot's reach grows as new tools are added, so a stored "yes" written today is answering a question about tomorrow.
3. The person needs one place that lists everything a secret can do. That place is the secret's row, and it must not be a wildcard.

`ALL_BOTS` therefore never resolves without an ownership function. A vault constructed without the privacy tables grants it to nobody, on purpose.

## Starling checks the grant before and after a read

The owner can [approve one bot](../starling.md) for server reads. The server looks up the grant by account and bot. The model supplies the read action and its parameters. It cannot choose a token, host or HTTP method.

| Key | Approval | What ends access |
|---|---|---|
| `starling_read_token` | `starling_saved_read` refers to the existing secret and its single allowed bot. The command scope stays intact. | Revoking sets `revokedAt`. Changing the bots, declared use, fields or version removes the grant. Restoring an earlier scope requires fresh approval. |
| `starling_server_read` | `starling_read` binds a dedicated token to the Starling host with an empty command list. The vault excludes it from command substitution and browser fills. | Removing the secret removes its review. Version or scope mismatches block reads. |

The [tool](../../server/connectors/starling/tool.ts) checks the active run and private chat on both sides of the request. A self-started run cannot use it. The [reader](../../server/connectors/starling/read.ts) accepts only three GET routes at `api.starlingbank.com`. It refuses redirects, limits the response to 1 MiB and gives the request eight seconds.

A request can already be at the bank when the owner revokes access. Before returning data, the [vault](../../server/vault/starling-credential.ts) checks the grant again, including the secret ID, version and scope audit ID. If that check fails, the reader discards the result. Revocation cannot recall a request the bank already received or erase data already delivered to chat.

Run the [approval and revocation checks](../issues/starling-owner-activation.md) with simulated responses.

## One reference syntax, three carriers

Computer commands use `{{secret:name}}` or `{{secret:name.field}}`. The job validator rejects malformed references in shell commands. It refuses references in configured commands, file jobs and native-agent prompts (D-351). Substitution rejects a backslash before a reference. Protected browser fills name a field directly. Server connectors use their own rules. For example, `starling_read` accepts no secret reference.

**Where a reference may appear, by carrier.** In carrier 1 it appears in the job's command, written by the bot, and the coordinator substitutes it at dispatch. In carrier 2 it appears in the guest's own environment or configuration, put there by a binding the person created, and the proxy substitutes it on the wire; a reference that reaches a place the proxy did not substitute is a 403, never a literal. In carrier 3 there is no reference at all: the bot names a secret in an op field, and the coordinator resolves it. A bot cannot create a binding, so it cannot create a new place where a value may appear.

## Carrier 1: substitution at dispatch, the fallback

The value is inserted into the command frame the coordinator sends to the one computer the job was placed on, and that computer must belong to the requesting account.

1. **Check at submit.** Every reference must name a secret in this account's vault whose audience includes this bot. Otherwise the tool fails with "No secret named X is available to this bot", which is also what a typo and another account's secret say. When the person deleted a secret that this bot asked for, saved or used, and nothing saved it again, the error adds when: "…: the person deleted it from their vault at <time>". The bot then reports the deletion instead of guessing why the secret is gone. Another bot and another account see only the plain sentence. A secret with several fields and no field in the reference is an error that names the fields.
2. **Review at placement.** The declared-use review below decides allow or ask.
3. **Substitute at dispatch**, inside the coordinator's single dispatch step, the only place a value leaves the vault. Quoting follows the shell context the reference sits in: bare (single-quoted), inside single quotes (`'\''`), or inside double quotes (escaping `\`, `"`, `$` and a backtick). A value holding a quote, `$`, a backtick or a newline therefore cannot add a command or change a destination.
4. **A deleted or unreadable secret between submit and dispatch cancels the job** before anything is sent, with the reason on the job.
5. **The stored job, the approval card, the computer audit and the transcript keep the reference.** Only the dispatched frame carries a value.

Carrier 1's honest limit is the reason D-378 exists: the value sits on the process command line of the person's own computer for as long as the command runs, and that computer's shell can read it back.

## Carrier 2: a placeholder the bot computer cannot resolve (D-378)

On a bot computer the value can stay outside the guest. The guest sends a reference; the worker's egress proxy replaces it, and only for a request that matches a binding.

### What a binding is

A binding is a vault secret's declaration of use in the form the proxy can check. It is not authority over a destination: on a controlled allowlist profile, the host must also be in the computer's egress allowlist from live capabilities so widening the network never widens a credential and a binding never widens the network (D-452, D-378). On a bot-owned computer under `egress:public-web` (D-763), public HTTPS is already open while `block_private` blocks private networks and the binding itself restricts substitution to its exact `hosts`, `methods`, `header` and `location`.

| Field | Rule | Why |
|---|---|---|
| `id` | `bind_` + uuid | one row, one thing to revoke |
| `account`, `botId` | the secret's account, the bot | a binding cannot outlive either |
| `secretName`, `field` | an existing secret's field; default the only field | a binding names a secret and never a value |
| `hosts` | 1–3 exact host names, no wildcard, no port, no path | a credential is for a host, not a pattern |
| `methods` | at least one, inside `GET, HEAD, POST, PUT, PATCH, DELETE` | a read token is not a delete token |
| `location` | `header` or `body` | body is opt-in and gated by the spike |
| `header` | one lowercase header name, from `authorization`, `x-api-key`, `x-auth-token`, `api-key` | a fixed set resists a header the destination echoes |
| `mode` | `replace` or `substitute` | see below |
| `scheme` | `raw`, `bearer` or `basic`, with an optional `username` of up to 64 characters for `basic` | git wants Basic, most APIs want Bearer, and a tool that builds its own header needs neither |
| `bodyField` | required when `location: body`; only `application/x-www-form-urlencoded` | JSON and multipart escaping is a second redaction problem |
| `created`, `updated`, `createdBy`, `revokedAt` | | the same undo every grant has |

Two modes, because two things happen in the world:

- **`replace` (default for a header).** The proxy sets the whole header on every matching request, whatever the guest sent there. The guest never learns the value, and a tool that refuses to start without something in its environment gets a reference to hold and never resolve (`ANTHROPIC_API_KEY={{secret:anthropic_key}}`), which is the one case where a reference exists in order to be sent and be overwritten.
- **`substitute`.** The bound header or form field holds exactly one reference and at most 32 characters of literal prefix, which is how a tool that builds its own header works: `Authorization: Bearer {{secret:…}}`, with the reference read from the environment (`GH_TOKEN={{secret:github_token}}`) or written into a config file. The proxy swaps the reference and keeps the prefix.

Bindings are created only by the person, in Settings → Safety → Keys and passwords, on the secret's own row. That is the one place a widening is allowed: a declared use of `{account, botId, secretName, field, hosts, methods, header, location, mode, scheme}` that never authorises a destination (D-452). It is a form the person reads and submits, not a card a bot can push. The row offers the binding form with the hosts the secret already declares, so a secret asked for `api.github.com` arrives one step from a binding. A bot's request never creates or widens a binding. A binding for another account's bot is refused at the route and again in the store (D-338).

### The request path, gate by gate

1. The guest opens `CONNECT host:443`. The proxy accepts only that shape.
2. The proxy resolves the host once and connects to the address it checked, so a rebinding answer cannot receive a credential. Private, loopback, link-local, CGNAT, documentation, multicast and reserved answers are refused (D-379).
3. On a controlled allowlist profile, the host must be in that home's allowlist (live `net.read`/`net.send` capability hosts plus the owner's configured browse origins, at most 20); not listed, `403`. On a bot-owned computer under `egress:public-web` (D-763), any public HTTPS host passes step 2 (`block_private`), and the binding's exact `hosts` list gates substitution in step 4.
4. **If the host has a binding for this bot,** the proxy terminates TLS for that host only, with a leaf certificate minted by the computer's own CA. It verifies the real host's certificate and name before forwarding a byte.
5. `Host`/`:authority` must equal the SNI and equal the bound host. A request claiming one host and asking for another is refused, which closes domain fronting.
6. The method must be in the binding's method set.
7. The secret must be bound to that host, that method, that header or body field, and this computer. The value is fetched from the worker host's memory, which was pushed by the coordinator when the binding or the value changed.
8. The reference is replaced in the bound location only. Nothing else in the request is rewritten.
9. The request is forwarded, and the use is recorded: `egress_audit` gets host, method, bot, home and decision; `vault_audit` gets `used` with the secret name, the bot and the host. When the request carries a job's proxy token (D-377), the job id is recorded too; a browser's own requests carry none, and that gap is named below.
10. The response is measured for bytes where that is cheap and is never logged. A body is never stored.

### A placeholder anywhere else is a 403

A reference must never reach a destination as a literal string, so the proxy reads every request it terminates and refuses it if `{{secret:` appears anywhere it did not substitute: the path, the query, a second header, an unsupported body, a header the binding names but whose method does not match. That includes a reference in the URL of a redirect the guest follows.

The refusal is `403` with a typed reason (`credential_placeholder_misplaced`) and a log line naming the host, the header and no value. The failure is loud on purpose: a failed substitution is a defect in the binding, not a hint to fall back.

### TLS is terminated only for bound hosts, under a per-computer CA (D-454)

This is a narrow exception to "no general MITM", and it is written down as one (D-353, D-378):

- **Only hosts with a bound credential are intercepted.** Every other host keeps the blind CONNECT tunnel Botroom already ships. "No general MITM" stands; there is no rule that intercepts everything.
- **The CA belongs to one computer.** A key and certificate are made on the worker when the home is created, kept in `<worker state>/computer-credentials/<workspace>-<home>/` mode `0700`, and never leave that worker. Only the certificate is mounted into the guest, read-only at `/run/botroom/ca.pem`, beside a bundle at `/run/botroom/ca-bundle.pem` that keeps the image's own roots.
- **The guest is told to trust it, and only it:** `SSL_CERT_FILE`, `CURL_CA_BUNDLE`, `REQUESTS_CA_BUNDLE`, `GIT_SSL_CAINFO`, `NODE_EXTRA_CA_CERTS` and `DENO_CERT` point at that bundle.
- **Chrome needs the CA in its own store.** Chrome does not read the system store, so the browser launch imports the certificate into the guest's NSS database (`certutil -A -n botroom -t "C,," -d sql:$HOME/.pki/nssdb`). Without this the bot's browser fails every bound host, which is the failure wrapvm had to fix.
- **The CA is trusted nowhere else.** Not on the worker, not in the person's browser, not on the coordinator. A guest that trusts it can impersonate hosts to itself and to nothing else.
- **Why it is worth the cost:** interception costs a CA in the guest, breaks certificate-pinned clients and cannot see QUIC. Those costs are acceptable for a handful of API hosts on a computer that exists to be contained, and unacceptable everywhere else.

### Failures fail closed

| Condition | Result |
|---|---|
| Proxy restarted, bindings not re-pushed | `403` until the coordinator re-pushes; the computer reports `egress_unavailable` |
| Secret unreadable (server secret rotated) | `403 credential_unreadable`; job cancelled with that reason |
| Binding revoked | `403` on the next request: the coordinator pushes the change, so nothing is cached beyond the request |
| Controlled profile: bound host not in the allowlist, or allowlist empty | `403`; the credential never substitutes |
| `Host`/SNI/bound-host mismatch | `403` |
| Reference in an unsubstituted place | `403 credential_placeholder_misplaced` |
| The client pins a certificate we cannot mint | `403 egress_tls_pinned`; carrier 1 or 3 is the way to run that tool |
| Audit write fails | `403`: an unrecorded crossing is not allowed (D-333) |
| UDP or HTTP/3 | no route at all on the internal network; QUIC fails closed instead of bypassing the proxy |

### What carrier 2 does not do

- It does not say **who** inside the computer sent the request. Any process in that bot computer can use a binding to the host it names. The binding constrains where, not who; a per-workload provenance token is a separate idea and is not adopted (spike S64).
- It does not make a prompt-injected bot harmless. An allowed endpoint receives the real credential and could reflect it back into a reply, which is redaction's job and redaction is best-effort.
- It does not see or vouch for a response body, and it does not replace `net.send` recipient checks, which stay in the coordinator's typed adapters.
- It cannot see inside a tunnel to a host with no binding, so a reference sent there arrives as literal text. That is not a leaked value, but it is a wrong request, and the reply shows it.
- It does not carry a client certificate, a websocket after the upgrade beyond the headers it set, or a non-HTTP protocol.

## Carrier 3: `secret_fill` in a protected browser profile

A browser sign-in form cannot be satisfied by a header. `secret_fill` is one `browse` op with no `text` field: `{type: 'browse', op: 'secret_fill', target, credential}` (D-335, [17](17-browser-and-desktop-use.md)).

- **Only on a `protected` profile.** Placement picks a protected computer for a job that declares a credential need, a `general` computer refuses with `credential_requires_protected`, and the refusal does not fence the lease. A protected profile is a separate place with a narrower interface: no shell and no raw typing. A permission bit is not enough, because a profile that can type can type a value into anything.
- **The secret must be in the bot's audience**, checked at submit and again at dispatch, so a typo and another account's secret both fail the same way.
- **The value never reaches the model or the transcript.** The bot sends a secret name; the coordinator resolves the value in memory at dispatch and never writes it into the stored job; the worker writes the fill step for the driver, runs it and deletes it in the same call; the op returns `{filled: true}` and nothing else, not the page and not the value.
- **Vault scope authorizes the fill** (D-773). Current account ownership, bot access and declared host must match. The page host is checked before resolving the value and again before filling it. A capability for another use cannot substitute for vault access.
- **No raw CDP against a secret-bearing owner profile.** That rule is unchanged, and on a `protected` computer there is no shell to reach the debugging port with.
- **What is not proven:** the value is in the guest's memory and in the action frame while the fill runs. Nothing in the code proves that boundary today, and this document does not claim it. The honest statement on the card is the one D-335 gives.

## Which carrier applies where

| Computer | Carrier | Card's boundary line |
|---|---|---|
| Mac, Full access | 1 only; no hard egress proxy | "This computer has no hard egress boundary. Your approval is the boundary." |
| Trusted-host / general paired computer | 1 only | same |
| Bot-owned computer (`egress:public-web`, D-763), CLI or script | 2 for a bound host, 1 when the tool must parse the value | "This bot computer can reach public HTTPS sites and blocks your LAN, loopback and tailnet." |
| Controlled bot computer (allowlist profile), CLI or script | 2 for a bound host, 1 when the tool must parse the value | "This controlled bot computer can reach only the hosts you grant and the addresses you gave it." |
| Bot computer, browser | 2 for a header API; 3 for a form on a protected profile | matching line above |

A `{{secret:}}` on a computer with no proxy still works; it is carrier 1 and the value is on that computer's command line. Nothing about the card pretends otherwise.

## Secret-use review: a secret is bound to where it is for

The review is not an allow-list of programs. It can only make the sink decision stricter: a declared program never authorises a destination, and a declared host never authorises a program. Naming a program is a declaration of use, not a grant (D-327, D-352).

A command using a secret runs without asking only when all seven hold:

1. **Botroom can read the command.** No here-document, no unparsed or opaque program, no inline interpreter (`python3 -c`, `node -e`, `eval`). A `CANT_READ` marker is kept out of the ask reasons so the review still sees what it did.
2. **No variable or command substitution** outside single quotes.
3. **Every host the command names is declared:** URLs, `user@host`, IPv4 addresses, and dotted names that are not one of 48 recognised file extensions.
4. **Every network-capable program is declared,** or there is at least one host and only declared hosts are named.
5. **Every program in every segment is declared for each secret used, or is inert** (`echo`, `printf`, `true`, `test`, `[`, `:`). A script downstream of a pipe can send what it reads on stdin, so `echo {{secret:x}} | python3 /tmp/x.py` asks. Inline interpreters ask even when declared.
6. **No network program carries an option that moves the destination:** a proxy or SOCKS hop, `--connect-to`, `--resolve`, a config file, `wget -e`, `git -c`, `ssh -o`/`-J`/`-F`, `rsync -e`, or proxy/tool-config environment (`http_proxy=`, `GIT_*`). An unreadable destination asks: decimal or hex IPv4, bare IPv6, a dotless LAN or MagicDNS name.
7. **No output redirect to a file** (`>`, `tee`), where a value could be kept and sent later by a command with nothing left to review.

Otherwise the job waits on the same card as a risky command, **on every access level and whatever any rule says**, with the reasons spelled out. A use outside the declared use deletes the host offer and nulls the remember rule, so no rule and no level can clear it. A secret with nothing declared always asks.

**Declared direct reads skip the extra card in marked runs (D-914).** When a single-request literal `curl -q --noproxy '*'` GET/HEAD with inline `{{secret:name}}` passes all seven checks above and every referenced secret declares the destination host in `use.hosts`, on Full access while the run holds no vault `secret` label, Botroom marks the crossing `ownAccount: true` so it passes step 5 of `decideTrust` without raising an approval card. Writes (`POST`/`PUT`/`PATCH`/`DELETE`), undeclared hosts, scripts, Ask-every-time computers and `secret`-labeled runs still ask. If the job never dispatches (`!job.dispatchedAt`), the failed call does not mark the run (D-914).

- **No persistent grant for secret data.** A capability refuses `secret` as a data class (D-328), so a secret use is answered once and never stored in a rule. The declared use is the only thing that lets a repeated use run, and it names where the value may go rather than allowing a bot to do anything (D-329).
- **The card names what would leave:** the secret's label and name, the host, the reason the review failed, and no value. A person approving "send `github_token` to api.github.com" is approving a flow, not a line.
- **Every use is audited** with the secret name, the bot, the conversation, the job and the host, and never a value.
- **Honest limits:** this is a reading of a shell command, not a sandbox. The program, option and address lists are enumerated, not exhaustive. A declared program can still misbehave; a declared `gh` does what `gh` does.

## Redaction and hold-back

Redaction is the second half of write-only: the value must not come back through the output either. GitHub Actions masks the literal value, which is why a base64 of a secret slips through there; Botroom masks the encodings a command actually prints.

**Where it runs.** The worker's result and events are redacted before they are stored. Every tool result is redacted again before it reaches the model, with the requesting account's values. The transcript, the event stream, the audit and the error paths see only the redacted form.

**What is covered.** The raw value; shell-quoted (`'\''`); double-quote-escaped; JSON-escaped; URL-encoded with `%20` and with `+`, upper and lower hex; every byte percent-encoded; `escape()`/`%uXXXX`; hex in both cases; base64 and base64url padded and unpadded; and base64 embedded in a longer stream at all three byte offsets. Variants shorter than 4 characters are dropped, or ordinary text would be blanked.

**Hold-back.** A command that used a secret has its streamed output withheld until it finishes, because a value split across two chunks passes a per-chunk match. The final output is then shown redacted. This is the one place where the reply waits: a person sees "working" and no partial output, and that is the correct trade.

**Tail.** A truncated output never ends on a prefix of a value: the last matching prefix of 6–200 characters is trimmed from the tail.

**What is not redacted.** Text fields such as a username, because a username is not a secret and a common-word username would blank paragraphs.

**Pasted into the conversation.** A message containing any of the account's saved values is refused before it can reach the transcript (`SECRET_IN_MESSAGE`), in every conversation. The refusal names the fix: "That looks like a saved secret. Send it in the credential card instead, so it doesn't stay in the conversation."

**What redaction cannot do.** A bot that reverses, splits, encrypts or otherwise transforms a value it was given. That is what the review is for, and it is why a secret use that leaves its declared use is a card rather than a warning.

## Retirement: the old value survives fifteen minutes

A replaced or deleted value is moved to `vault_retired` with the same encryption and its own AAD, marked with an `until` timestamp 15 minutes ahead, and purged on the next vault write or redaction (D-348).

- **Why 15 minutes:** longer than any job can run, because the job ceiling is 10 minutes. A command that started with the old value is still redacted after the person replaced it.
- **Why not forever:** a retired value is a second copy of a secret the person believed they had rotated away from.
- **Injection uses only the current value.** Retirement is for redaction, not for use; a request after a rotate gets the new value or a 403.
- **`vault_retired` is never read by anything but the redactor.** No list, no view, no API returns it.

## A bot asks for a credential with a secure card

`request_credential` takes `{name, label, purpose, fields?, use, howTo?, retention?, autoFill?}` and returns immediately. The card stays open in the conversation and in the attention list (`credential-<id>`) across slice timeouts and restarts until answered or cancelled (D-773), and another account's attention list never contains it. The bot may finish any independent authorized work in the same turn (D-917); once the person submits the card, a continuation resumes the original root run.

- **`name`** is a lowercase secret name (`gmail_app_password`), **`label`** and **`purpose`** are what the person reads (up to 80 and 300 characters).
- **`fields`** is 1–4 fields, each `{name, label, secret?, hint?}`. `hint` is up to 80 characters, appears as labeled format guidance beside the empty input and is never stored in the vault. The default is one secret field named `value`; a login is `{name: 'username', secret: false}` plus `{name: 'password'}`.
- **`use`** is `{hosts, commands}`, required for a new secret, empty allowed for a grant of an existing one. Its limits are the vault's.
- **`howTo`** is `{url, steps}`: an `https://` link of up to 500 characters with no user name or password, plus 1–4 steps of up to 160 characters. Both are bot-written and untrusted, so tags, control characters and line breaks are refused and the card renders them as text. `Settings > API keys` passes; `<a href=…>` does not. The tool description asks for setup guidance only when the person must find or create the credential elsewhere. Familiar input needs no external setup instructions.
- **`retention`** is `'until_removed'` (default, saved encrypted to `vault_secrets`) or `'one_time'` (`server/vault/one-time-secrets.ts`, held in memory only for 5 minutes, consumed on first fill, cleared after `autoFill` finishes, and never written to the vault, for 2FA and verification codes, D-1219).
- **`autoFill`** is `{jobId, host, steps}` (`fill` and `click` steps validated in `server/vault/credential-autofill-plan.ts`). When present, answering the card runs deterministic host-side browser injection on the active protected lease (`server/computers/credential-autofill.ts`), persists `autoFillResult`, and hands the resulting page state directly to the resumed turn instead of making the model drive separate fill and submit turns (D-1219).

The card separates the person's input instruction from the bot's purpose. Labels, field counts, format guidance and setup steps stay dynamic. See [the request ledger](../user-requests.md) for current status across request types.

**A request is validated where it is made, not when it is answered.** The run must be active and in this conversation; the account must see the conversation and own the bot; the vault must be available; a new secret needs a declared use. An existing secret the bot may already use returns `already_available` with the reference to write, so a bot that asked unnecessarily learns the answer instead of showing a card.

**Two kinds of card.** `new` collects a value. `grant` is a one-click "Let this bot use `<name>`?" for a secret the bot is not in the audience of, and shows the secret's own declared use, not what the asked-for bot claimed. Saving a `grant` replaces the value; allowing it adds the bot to the audience.

**`list_secrets` tells a bot what it may use:** names, labels, purposes, field names, declared use and last used, for the secrets in its own audience. The vault omits the dedicated Starling token from this list. Never a value, never another bot's secret. A bot that can see its own inventory asks for fewer credentials it already has, and metadata cannot be turned back into a value.

**Who answers.** Only the account the run serves, only in a conversation it can see, only for a bot it owns. Another account's request is reported exactly like a missing one. In a group, the card belongs to the bot's owner.

**States.** `pending`, `saved`, `cancelled`. Credential inputs have no response deadline and stay open across slice timeouts, run endings and restarts (D-773). Stop, explicit cancellation, or a policy change that now denies `inspect` on `request_credential` cancels a pending request, and an answer after that is refused as stale. At most 3 pending requests per conversation.

**One POST, one save.** The card carries a `fingerprint` and an `actionId` generated once per card. A double click or a retry sends the same `actionId`; the server saves once and returns the first outcome. A different `actionId` on an answered card is stale. `action` is `save`, `allow` or `cancel`, and the values are sent with `save` only. The primary button is **Save to vault**; the quiet action is Cancel. The card is a save, not a crossing, and that is the one place in the app where a primary button is not a decision (D-093, [19](19-approvals.md)).

**When it is saved** the bot is told `{requestId, name, status: 'saved', retention: 'until_removed', fields, reference: '{{secret:name}}', autoFill?}` (or `status: 'submitted_once'` with `retention: 'one_time'`): a name, status, and optional `autoFill` page result, never a value.

**A credential request is not a question card.** D-343 moves ordinary questions into the reply because a form in a conversation feels like a form. A credential is the exception and the only input card that stays one, answered in the card and never in the reply (D-455): a value cannot be typed into the conversation, and the card is the slot it goes through.

## Settings → Safety → Keys and passwords

One section of [Settings](05-workspace.md), per account:

- **Add** (two shapes) and the account's secrets as rows: label, name, audience ("All your bots", or the names), declared use, last used, and a quiet **Replace** and **Edit**.
- **Edit** holds the audience as switches over the bots this account owns, with "All your bots" above them, the declared hosts and programs, the bindings, and **Delete**.
- **Activity** (listed in the Safety audit under Keys and passwords, D-896): requested, saved, replaced, deleted, scope changed, use changed, used; each with the bot, the name and the time, never a value.
- **Empty state** says where secrets come from: "Bots ask for these when they need one. You can add one here too."
- **Vault unavailable** replaces the whole section with one sentence and a reason, not a disabled form.
- The bot panel's Details → Safety lists the secrets this bot may use, by label, and links here (D-393, D-395).

## How it feels: the secure card

The concept is a quiet room with living colleagues, and its trust surface is the threshold at the room's edge: a door that says what would leave. The secure card is the one surface that goes the other way. It is a slot in the wall, not a shelf.

**The eye.** It lands on the first field, and on nothing else. Above it, the bot's purpose in one plain sentence and a small "How to get it" block that recedes until read. Below it, the storage line, which is the anchor: who may use this, where it may go, that the bot never sees it. The label of every field is a real word ("App password"), never "value 1". There is no eye icon, no copy control, no strength meter, no lock graphic. Their absence is the design: the person should never look for a reveal, because there is nothing to reveal.

**What recedes.** The bot's `howTo` link is grey and one line with its host; the steps are a short numbered list; the field hint is a placeholder, not help text. Nothing animates on arrival except the card settling into place like every other card, 160 ms.

**The moments.**

| Moment | Should feel | What makes it land |
|---|---|---|
| A bot asks for a key | Expected, not alarming | The card appears in place under the reply, titled with what it is for ("ButlerBot needs an app password for your mail"), and the reply stays visible |
| The person types | Private | The value is a password field; a password manager can fill it; nothing is echoed, saved as a draft or restored after a reload |
| Saving | Handed through, not filed | The card shrinks to one line: "Saved to your vault · Manage". No green success, no tick, no toast |
| A use inside the declared use | Quiet | No card. The step row names the work, the transcript keeps the reference where the value was, and the value appears nowhere |
| A use outside it | A door, once | The crossing card names the secret, the host and the reason; approving it allows that command, not that secret |
| Replace | Uneventful | The same card shape with a new value, and the old one briefly held only so a running command is still redacted |
| The value can't be read | Certain, not punished | The row says "Can't be read. Replace it in Settings → Safety → Keys and passwords." and offers Replace, not a retry |
| The vault is off | Honest | One line: "The vault isn't set up on this server, so nothing can be saved." No disabled form to poke at |
| No secrets yet | Calm | One line about where secrets come from and one action. No illustration, no empty dashboard |

**Copy that matters.** "Stored encrypted in your vault, not in the chat. Only PA can use it, for api.cloudflare.com, and never sees it. Anything else asks you first. Stays until you remove it in Secrets." The hosts and programs are the vault's, never the asking bot's claim. The retention sentence appears only while the vault's retention is `until_removed`.

**Phone.** The card is full width in the conversation, the fields scroll rather than the page, and Settings → Safety → Keys and passwords opens like any other section.

## The API

Every route is account-scoped, refuses unknown fields, and never echoes a body. `JSON.parse` failures say "Request body must be JSON." and a validation error names a field label.

| Route | Body | Returns |
|---|---|---|
| `GET /api/v1/vault` | none | `{available, bots[], secrets[], audit[]}`; a secret is `{id, name, label, purpose, fields, use, botIds, allBots, botNames, bindings[], created, updated, lastUsed, readable}` |
| `POST /api/v1/vault/secrets` | `{name, label, purpose, fields, use, botIds, allBots, values}` | the secret view; refuses a name that exists |
| `POST /api/v1/vault/secrets/{name}/update` | `{botIds?, allBots?, use?}` | the secret view; an omitted key keeps its saved value |
| `POST /api/v1/vault/secrets/{name}/replace` | `{values}` | the secret view |
| `POST /api/v1/vault/secrets/{name}/delete` | `{}` | the secret view |
| `POST /api/v1/credential-requests/{id}/answer` | `{chatId, fingerprint, actionId, action, values?}` | the request view |
| `POST /api/vault/bindings` | `{name, hosts, methods, header, location, mode, scheme?, username?, field?, bodyField?}` | the binding view |
| `POST /api/vault/bindings/revoke` | `{id}` | `{ok: true}` |

The last two are new with D-378. `GET /api/state` carries the request view and the vault's `available` flag so a card can render without a second call.

## Data model

```sql
vault_secrets(id PK, account, name, label, purpose, fields, uses, bots, version, created, updated, lastUsed)
  UNIQUE(account, name)
vault_values(secretId, field, iv, ciphertext, tag)            PK(secretId, field)
vault_retired(id PK, account, secretId, name, field, secret, iv, ciphertext, tag, until)
vault_audit(id PK, created, account, event, name, botId, chatId, jobId, detail)
credential_requests(id PK, chatId, requestKey UNIQUE, fingerprint, runId, rootRunId, deadline,
  account, botId, kind, payload, status, actionId, autoFillResult, created)
credential_bindings(id PK, account, botId, secretName, field, hosts, methods, header, location,
  mode, scheme, username, bodyField, created, updated, createdBy, revokedAt)
```

- `fields`, `uses`, `bots`, `hosts`, `methods` and `payload` are JSON strings; `uses` is `{hosts, commands}`.
- Indexes: `vault_secrets(account)`, `vault_audit(account, id desc)`, `credential_requests(chatId, status)`, `credential_bindings(account, botId)`.
- Labels and instants follow [02](02-data-model.md): instants are epoch milliseconds and names end in `At`.
- Retention: a secret until the person removes it; a retired value 15 minutes; the vault audit 100 rows per account in the view and 90 days by sweep; credential requests with their conversation.
- Workspace reset keeps `vault_retired` and `vault_audit` with the vault ([21](21-accounts-and-privacy.md)). `credential_bindings` is content, because a binding names a bot.

## Failure behaviour

| Failure | What happens | Where the person sees it |
|---|---|---|
| Vault not configured | no save, no use, `available: false` | Settings → Safety → Keys and passwords, and the card |
| Server secret rotated | every value unreadable; uses refuse with `credential_unreadable` | the secret's row, "Replace it" |
| Secret deleted between submit and dispatch | the job is cancelled before it starts | the job's row, with the reason |
| Secret not in the bot's audience | the tool fails at submit; a typo and another account's secret say the same thing | the reply |
| A use outside the declared use | the same approval card, on every access level, with the reason | the crossing card |
| A use inside the declared use | runs; output redacted; audited | the reply, the audit |
| Placeholder in an unsubstituted place | `403 credential_placeholder_misplaced`, request never forwarded | the computer's denial log, the Trust audit |
| Controlled profile: bound host not in the allowlist | `403`, no substitution | the Trust audit |
| Certificate pinned by the client | `403 egress_tls_pinned` | the denial log; try carrier 1 or 3 |
| Proxy restarted without bindings | `403` until re-pushed; `egress_unavailable` at create | the computer's state |
| Card answered twice | the first outcome is returned, nothing is saved twice | the card stays settled |
| Card answered after Stop or cancellation | refused as stale (no response deadline under D-773) | the card's settled line |
| Pasted secret in the conversation | refused before the transcript | the composer |

## Audit and numbers

- **`vault_audit`**: `requested`, `saved`, `replaced`, `deleted`, `scope_changed`, `use_changed`, `used`; name, bot, conversation, job, and the host inside a `detail` of at most 300 characters. Never a value. (Current code: a command's `used` row names the hosts its review found, as "Sent to the computer for one command on imap.gmail.com."; a browser fill's row names the page's host, as "Filled into a page. Hosts: github.com".)
- **`egress_audit`**: one row per injected request: host, method, bot, home, decision, reason of at most 80 characters. Byte counts where cheap.
- **`policy_audit`**: a policy or capability change that affects a secret use, with before and after.
- **The Trust page** shows a secret use as a crossing row: bot, "Send · api.github.com", data class `secret`, decision. The raw command stays behind one disclosure. No secret is ever in a row.
- **The four numbers** (D-347): approval rate, false-positive denials and reversals, `dwellMs` against 1500 ms, and repeat asks. For secrets the last one is measured against the binding or declared use, because a secret use has no persistent grant to repeat against.

## Honest limits

- Carrier 1 puts the value on a command line on the person's own computer, where that computer's shell can read it back.
- Carrier 2 says where a value may go, not which process sent it, and an allowed endpoint can reflect a credential into a response.
- Carrier 3 puts the value in a guest's memory for the length of a fill; nothing in the code proves that boundary.
- The review is a reading, not a sandbox; the enumerated lists are not exhaustive.
- Redaction cannot catch an arbitrary transformation of a value.
- A binding or declared use that a person gets wrong is a real grant of reach. The review reduces the cost of a mistake; it does not remove it.
- Some tools take a token only as a command argument rather than from a header or an environment variable. That path is refused today and has no workaround, and passing a secret on stdin, or in a file the worker deletes, is not built (Q74).

## What never happens

- No reveal, no last four, no copy control, no show-password toggle on a stored value.
- No `get_secret` tool. A tool that hands a value to the model cannot be taken back.
- No value in the prompt, the transcript, a draft, the event stream, a log, an error, an audit row, a card, a cost record or a push payload.
- No value in a guest's environment from Botroom: an environment variable holds a reference, or nothing.
- No persistent grant for `secret` data, and no capability whose data class is `secret`.
- No TLS interception outside hosts with a binding, and no CA trusted anywhere but inside the computer it was made for.
- No secret across accounts, no secret in another person's request in a group, no secret for a bot the account does not own.
- No plaintext without `BETTER_AUTH_SECRET`, and no fallback that pretends a value was stored.
- No binding created or widened by a bot.
- No `secret_fill` on a general profile, and no raw CDP against a secret-bearing owner profile.
- No blanket allow: "All your bots" names an audience, and every use still passes review (D-394).

## Spikes and open questions

Every product question (Q) named here is decided in [32](32-open-questions.md) under D-480, and where this section says "assumes", that is the decision. The spikes (S) are still open.

- (spike S27) three carriers, one host, one real API: prove that carrier 2 injects through the proxy with the CA trusted by `curl` and Chrome, that a misplaced placeholder gets a 403, that a revoked binding fails on the next request, and that carrier 1 still works as the fallback. This gates the bot-computer credential rung, per D-378.
- (spike S27) whether `application/x-www-form-urlencoded` substitution is worth building, given one OAuth refresh flow needs it.
- (spike S64) whether the proxy should require a per-workload token, so a request that reads an attacker's key out of a file fails even with an allowed destination.
- (Q115) whether the credential card should be able to create a binding, or whether that stays a Settings act.
- (Q74) whether declared hosts should be learned from the first approved use instead of declared up front.

