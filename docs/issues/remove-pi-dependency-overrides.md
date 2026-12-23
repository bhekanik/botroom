# Remove the cross-spawn and semver overrides after the Pi upgrade

Status: open.

## Problem

`@earendil-works/pi-coding-agent` 1.4.0 and `@earendil-works/pi-mcp` 1.4.0 pin `cross-spawn` 7.0.6 and `semver` 7.8.5. Both versions have known advisories. `package.json` overrides them with 7.1.2 and 7.8.6.

A newer Pi release pins `cross-spawn` 7.1.2, but the upgrade changes the model runtime types. Version 1.10.0 fails `npm run typecheck` in `server/runtime/wire/providers.ts`, `evals/` and several test fixtures.

## Next step

Upgrade the three Pi packages together and adapt the model runtime types. Then remove each override that Pi no longer needs and run `npm audit` again.
