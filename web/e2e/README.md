# Journeys (Playwright)

Run `npm run e2e` from `web/` (it builds first). Each journey runs against a fixture server on its own port.

## Ports

Set `E2E_PORT_BASE` to the start of your 100-port block, for example `E2E_PORT_BASE=7400`. Every fixture then listens on `base + offset`, with the offsets in `e2e/ports.ts`. The table uses the whole block. Pick bases at least 100 apart for runs that overlap, and keep the block clear of ports other things use.

- `E2E_<NAME>_PORT` (for example `E2E_SETTLE_PORT`) overrides one fixture and wins over the base.
- With no base set, the fixed defaults in `e2e/ports.ts` apply.
- Never reorder `e2e/ports.ts` or reuse an offset that a fixture has. The last offset, 99, is taken. For a new fixture, use an offset that no row has: 24, 35 or 45.

## Temp folder

Keep `TMPDIR` outside the checkout when you run journeys by hand:

```sh
export TMPDIR="$HOME/.cache/bj-tmp/manual"
mkdir -p "$TMPDIR"
npm run e2e -- e2e/rung1.spec.ts
```

Each fixture writes a fake Codex engine with no file extension to its temp folder. Inside the checkout, Node loads that file as an ES module because `package.json` sets `"type": "module"`, and the engine crashes on `require`. The journey then fails with a bot on "Waiting for a computer".

## What a journey is for

A journey walks a path across the app that a component test (vitest, `web/test/`) or a server test (`test/**/*.test.mjs` or `test/**/*.test.ts`) cannot prove: a rung's demo, a key moment from `docs/blueprint/03-design-concept.md`, sign-in, a real worker, a real run. A behaviour one screen shows is a component test, and a behaviour the server decides is a server test (D-627). Before you add a journey, name the cheaper test you tried.

## Projects and tags

Every journey runs once, in `desktop-dark`. `phone-dark` runs only the journeys tagged `{ tag: '@phone' }`: tag one only when a core path differs on the phone layout (a sheet instead of a menu, back navigation, stacked buttons). A run that names spec files starts only the main fixture server and the ones those specs use (D-1272). Any other run starts every shared fixture server, whether or not a journey in it needs one. The filter is in `playwright.config.ts`, so `npx playwright test --project=phone-dark` is filtered too. A release needs at least one `phone-*` test that runs and passes, so at least one `@phone` journey must stay unskipped on the journeys machine (D-1194). A run by hand has no such rule.

## Speed

A test fails after 20 s and an expectation after 5 s. A journey that must wait longer (a fixture that holds a run for seconds, a long transcript walk) says why and sets its own timeout. All fixture servers start together (`e2e/start-fixtures.mjs`; starting them five at a time was twice as slow). A run of one `--project` starts only that project's `trust`, `rung1` and `takeover-hold` fixtures (D-945); a spec that imports `<NAME>_PORT` or `<NAME>_PORTS` gets the fixture of that name, so give a new fixture and its port constant the same name. `E2E_FIXTURES=main,voice` sets the list by hand. Add a fixture to the list in `playwright.config.ts` only when a journey needs state no other fixture seeds. Each project run starts its own fixture servers, so a journey may assume a fresh fixture. Workers default to 4 (`E2E_WORKERS` or `--workers`).

Each fixture server keeps its data in a new `botroom-web-fixture-*` folder in the temp folder, about 15 MB, and removes it when it stops. Playwright stops the fixtures with SIGTERM and 5 seconds' grace (`gracefulShutdown` in `playwright.config.ts`), and `start-fixtures.mjs` waits for them to exit. A fixture that cannot run its stop (SIGKILL, the OOM killer, a crash) leaves its folder. So each fixture writes its pid to `owner.pid` in its folder, and every fixture that starts removes the folders whose owner process is gone, and folders with no owner file once they are an hour old (`e2e/fixture-leftovers.mjs`). Leftovers once filled Workbox's `/tmp` quota, and every later fixture exited 1.

A run can also die without sending any signal, for example when its agent is killed or its terminal closes. `start-fixtures.mjs` and each fixture therefore check `process.ppid` every 5 seconds and stop when their parent changes. On a Mac, [`ops/dev-sweep`](../../ops/dev-sweep/README.md) stops whatever is still left.
