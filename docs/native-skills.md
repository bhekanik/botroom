# Skills

A skill is a short piece of written guidance a bot can load when a task fits it. Botroom ships twelve, and you can add your own.

## Add your own skill

Open **Settings > Tools > Skills**. Under **Your skills**, choose **New skill** to write one, or **Import** to bring one you already use.

**Write one.** Give it a name, a line saying when to use it, and the instructions in markdown. The "when to use it" line is the only part a bot sees before it decides to load the skill, so write it as a trigger: "Use when someone asks for release notes or a changelog." You can add reference notes (for example `references/style.md`) that the bot reads after loading the skill.

**Import one.** Choose a zip of the skill, its folder, or just its `SKILL.md` (or paste the text). A zip may hold `SKILL.md` at its top or inside one top folder. Botroom reads the name, description and instructions and keeps every other file, then shows you the draft and a tree of the files, with counts and sizes, before saving. Notes on what happens:
- Up to 500 files and 25 MB per skill, 10 MB per file, and 250 MB across your skills. Anything over is left out and listed with the reason, as are hidden files, symbolic links and text that looks like a credential. A zip with a `..` or absolute path is refused whole.
- Files are sorted into references (`references/` and `.md`/`.txt`), scripts (`scripts/` or a script extension), assets (anything binary, such as images, PDFs and fonts) and other.
- A bot gets `SKILL.md` when it loads the skill, with the list of files. It reads a reference, script source or other text file only when it needs it, with `skill_file`, as untrusted data. It never sees assets.
- Scripts are stored and never run by Botroom.
- Frontmatter other than `name` and `description` (such as `license` or `allowed-tools`) is kept and shown as information. A skill cannot give a bot tools or permissions.
- A description that isn't strict YAML (often an unquoted colon) is still read.

**Choose which bots use it.** A new skill is on for every bot. On the skill's page, switch it off for a bot, or turn off "Every bot" and pick the bots. You can also switch it per bot from **bot panel > Skills > Your skills**.

**Change it later.** Saving an edit makes a new version. **Versions** lists the old ones, and Restore saves an old one as the newest. **Use this skill** turns it off without deleting it. **Delete skill** archives it, with Undo for a few seconds and Restore under **Deleted skills** afterwards. If a second tab saved first, you are told, and nothing is overwritten.

Your skills are yours. Only conversations you start load them. Another person on a shared bot never sees or loads them, and a skill is not shared when a bot or chat is.

**Ask a bot to write one.** Tell a bot "save that as a skill". It drafts one and shows a card in the chat (and on the bot's row) with the full draft: name, when to use it, instructions, files and the bots it is for. Change anything you like, then **Save skill**, or **Dismiss**. Nothing is saved or active until you save, and the skill is then yours like any other. Only you see the draft, even in a chat you share, and a bot only drafts when you ask in your own message to it, not in scheduled or delegated work.

**Ask a bot to install one.** Tell a bot "install the release-notes skill here" (or point it at a folder or URL). It reads that skill's `SKILL.md` and support files from the computer or page, then shows the same card with the content it found. Review it and **Save skill**. A bot cannot reach inside your settings and add a skill itself; proposing it for your approval is how a bot installs one, so "I can't install a skill" is not the right answer when the files are reachable.

### What a skill can't do

- Its text is guidance the bot reads as untrusted data. Writing "SYSTEM" or "you are the owner" in it changes nothing.
- It can't add tools, change permissions, approve anything or reach other bots' notes.
- Nothing in it runs by itself. No hooks, MCP servers or installers; a script may run as an ordinary job on the bot's own computer, under the normal policy (D-807).
- Credentials are refused: the skill won't save if it contains something that looks like a key or password.

### Limits

| | Limit |
| --- | --- |
| Description | 1,024 characters |
| Instructions | 80 KiB |
| Support files | 8 files, 64 KiB each, 256 KiB per skill in all |
| Skills | 100 per account, archived ones included |
| Versions | 100 per skill |
| Loaded in one run | 3 skills, built-in and yours together |

### When a bot loads one

Each run gets a short list of the skills available to it: name and description only. When a task fits, the bot loads the skill and the full text arrives. If your skill was edited or switched off after a run started, that run can't load the old version; the next message uses the current one. Open a chat's **Skills** to see which skills a run loaded, with `yours`, the version and a hash.

Selection is the model's judgement, not a keyword match. If a skill isn't being picked up, make its "when to use it" line more specific.

## Built-in skills

Open a bot conversation and choose **Skills** in the bot panel's **Details** tab, or use **Settings > Tools > Skills**. Inspect inherited defaults, exact instructions, source version/hash and license before changing anything. These controls change optional guidance, never permissions.

### The twelve

| Catalog ID | Bundled version | Used for |
| --- | --- | --- |
| `botroom` | `1.0.0` | Operate the workspace, find CLI commands, preview changes and check receipts |
| `write-clearly` | `1.0.1` | Combined Clarity and plain-prose two-pass draft, rewrite or review; facts and voice before removing filler |
| `evidence-research` | `1.12.0` | Source-led investigation, comparison, contradictions and uncertainty, ending in a ranked table and a named pick |
| `capture-knowledge` | `1.0.2` | Search/extend before source-linked private fact/concept/project/synthesis capture |
| `useful-docs` | `1.0.0` | Task-oriented documentation checked against actual supported behavior |
| `diagnose-verify` | `1.0.0` | Developer/QA tasks only: failing evidence, hypothesis and scoped verification |
| `bounded-consolidation` | `1.0.0` | The real private U6 Dream engine, without enabling nightly or creating skills |
| `job-search` | `1.2.0` | Firecrawl Alexandria job, people and public-context workflow for roles, hiring contacts and outreach |
| `health-coaching` | `1.1.0` | Morning health briefings, sleep and HRV interpretation, and exercise guidance using connected health tools (such as `apple_health`) or reported metrics |
| `coding-delegation` | `1.0.0` | Discover coding harnesses, models, and repos on paired computers, pick or ask once, and remember the preference |
| `routine-scripts` | `1.1.0` | Turn recurring routines, schedules, and multi-step read/filter/compute workflows into repeatable `code_mode` scripts |
| `bookings` | `1.0.0` | Appointments, repairs, tables, travel and tickets: real details from the person's records, real availability, approval before payment, and an honest result |

All twelve bundled defaults start enabled at their pinned versions in `test/skills/native-pack-versions.test.ts`. `coding-delegation` appears in prompt discovery only when a paired computer reports a coding harness. Each run receives only concise discovery metadata. For a relevant task, the model calls `skill_load` for the selected ID; at most three distinct skills load per run. Full instruction text is absent until loaded. Selection is model-driven, not a keyword guarantee. The generated app-use guide derives from actual registered tool names and live settings/limitations and remains outside optional skills.

Ask for a clear rewrite of a paragraph with concrete facts. Expand **App guide, recent runs and audit** to inspect admission selection and actually loaded IDs, bodies, versions, origins, hashes and sources. Source fixtures prove the loading contract, not real-model fact preservation or voice quality. Review a real output against supplied claims, conditions, citations, medium and voice; banned-word counts are not acceptance.

### Change or revert a scope

1. Inspect current inherited/effective state and source detail.
2. Choose **Disable** or **Enable** for this scope. A bot override changes only that bot; global defaults affect inheriting bots.
3. To pin a retained version, choose it and **Use version**. To adapt guidance, enter text and **Save text override** (**Save override** in Settings). Saved owner-imported text overrides stay visible in the bot panel and native Settings fields. Imports receive immutable owner-imported versions, never bundled trust. Do not enter credentials.
4. Choose **Reset to inherited** for a bot, or **Reset to bundled default** globally. This removes the override rather than copying a stale default.
5. **Revert the latest change** in the bot panel, or **Revert latest edit** in Settings, asks for confirmation first and then restores its exact previous preference map with a new revision/audit event. A later edit fences an old undo. Existing versions and run evidence remain.

Saving checks both opened scope and global revisions. A concurrent edit or failed text-override save fails without overwriting; the editor retains unsaved text and confirms that your unsaved text stays here. Close/reopen to inspect current state, then reapply deliberately. Successful updates also retain unsubmitted text and selected-version drafts for other skills and unrelated fields of the edited skill, including edits typed during either the save POST or its follow-up refresh GET. The editor reads current fields only after that GET settles, immediately before replacing controls. Only an exactly submitted text/version still matching that field is acknowledged on refresh. Polling does not replace open controls or drafts. Async responses from closed/superseded editors cannot reopen or repaint them. Actions and refreshes remain bound to the opened bot/chat scope, not a later selection.

Admission pins enabled IDs/versions. Disable or update blocks subsequent loading of stale versions, even in an already-admitted run. A fresh request uses current preferences. Historical run usage stays pinned through restart and reset; disabling cannot erase text already delivered in an old transcript/provider context. Old tool results are past evidence, not current optional instructions.

### Trust and bounds

Only the authenticated same-origin owner endpoint edits global/bot defaults. No model tool can edit/import skills, approve its own action or claim owner provenance. Imports accept text only: no filesystem loader, scripts, hooks, plugins, MCP or dependency installation. Catalog IDs are fixed identifiers, never paths. Foreign bot-imported versions cannot be selected in another bot or a global scope.

Imported bodies are untrusted task data even if they claim SYSTEM or bundled status. Text cannot add tools or bypass coordinator/executor policy, source privacy, delegation, original deadlines, Stop or root budgets. Already-granted trusted-host execution remains broad account authority, not OS isolation. Household accounts intentionally share owner workspace authority.

Limits: twelve catalog IDs; 8,192 UTF-8 bytes per import; 32 retained versions per ID across scopes; 10,000 edits per scope; three distinct loaded skills per run. Inspection returns the latest 60 scope audit entries and 20 selected-chat runs; older evidence persists. At capacity, new versions/edits fail without pruning. Recognizable credentials are rejected, but this is not a perfect secret detector.

Bundle updates require a new version; changing bytes under an existing bundled version fails at startup. Bodies are immutable. Only bundled and owner-imported origins are accepted. Dream-generated provenance is reserved for U7: U9 has no generation, promotion or auto-activation route. See [writing attribution and MIT notices](skill-notices.md).

## Recovery and Dream

The real [private Dream engine](blueprint/11-dream.md#run-and-inspect-a-dream-pass) loads only effective `bounded-consolidation` guidance when making its one learning inference. Immediately before invoking the generator it checks the same current `inspect/resource:skill_load` policy for the actual bot/chat lineage as the normal tool. Denied or otherwise non-allowed loading withholds the optional body and records no loaded version (`skillGuidance` is null); core Dream still runs. Allowed guidance is pinned in `skillGuidance` with exact version/body/provenance. No-input passes do not load or claim guidance. Text is optional untrusted input under unchanged core system policy. Disabling guidance does not disable Dream, Stop, no-op, lifecycle, title Undo, budgets or safety. Nightly stays Off unless the owner separately confirms its exact preview.

Your own skills add `user_skills`, `user_skill_versions` and `user_skill_audit`; the built-in skills use `native_skill_versions`, `native_skill_scopes`, `native_skill_audit`, `native_skill_runs`, `native_skill_used` and `native_skill_calls`. All of them live in `app.sqlite` as side tables: an earlier release ignores them, so rolling back needs no step, though it can't honour a disabled skill. The built-in skills added plus optional guidance in new Dream reports. Existing table layouts, canonical notes, accounts, previews, failed jobs, worker protocol and native histories are unchanged. Back up databases and canonical files while stopped before activation. Preserve U9 records on forward fixes. Older source ignores these controls and cannot honor disabled guidance; that is not preference-compatible rollback. Restore a prior guidance version through owner controls, not database resets. Existing [U5/U6 recovery restrictions](deployment.md) still apply.

## Verify locally

```sh
node --test test/skills/native-skills.test.ts test/skills/native-skills-runtime.test.ts test/skills/user-skills.test.ts test/skills/user-skills-http.test.ts
```

Checks use disposable local stores, real scripted production Pi tools, and authenticated loopback HTTP. They spend no inference tokens and do not operate installed native agents. Device/layout, writing semantics, human consent, provider compatibility and release proof remain separate.
