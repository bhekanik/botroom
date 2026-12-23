# Remove the semver override when Pi stops pinning 7.8.5

Status: open.

## Problem

`@earendil-works/pi-coding-agent` 1.10.0 pins `semver` 7.8.5, which has a known advisory (GHSA-rfgr-cjwv-66j6). `package.json` overrides it with 7.8.6.

## Next step

Check the `semver` pin in each Pi upgrade. When Pi pins 7.8.6 or later, remove the override and run `npm audit` again.
