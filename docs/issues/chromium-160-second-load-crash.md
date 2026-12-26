# Chromium 160 crashes on the second full page load

Status: open. The cause is not known.

## Problem

In Playwright's bundled Chromium 160.0.8195.19, the first full load of the web app works. The second full load in the same tab crashes the page. A person on a browser with the same fault could see a crashed tab after a reload.

Seen on 26 December 2026 on macOS, headless, with the browser test fixtures.

| Case | Result |
|---|---|
| Five pairs of routes from `/`, `/logs` and `/doctor` | crash in all five |
| Service worker blocked | no crash |
| Back/forward cache off | crash |
| A plain page on another local server | no crash |
| Chrome 159.0.8154.113, `/doctor` then `/logs` | no crash |

The browser journeys use the installed Chrome, so they do not show this.

## Next step

1. Try the installed Chrome 160 when it is out, or Chrome Beta now, with a visible window.
2. If it crashes there, find the part of the service worker (`web/src/pwa/register.ts` registers it) that causes it, and report the browser fault with a small example.
3. If only the bundled build crashes, record that and close this issue.

## Acceptance

Two full loads in one tab work in the current stable Chrome with the service worker on.
