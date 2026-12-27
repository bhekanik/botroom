# Host computers now return form controls after each browse step

Status: closed. [PR 182](https://github.com/bhekanik/botroom/pull/182) fixed this in `c9fbb50e2`. Verified on release `a23f9e47f0ce` on 27 December 2026.

## The server discarded every field

The worker sent each control as an object. The server kept only strings. At `0b0af8c4f`, a test host returned a postcode field and page text. The bot got an empty list on `read` and only the URL, title and action status on `open`.

The worker and server now share the parser for controls and page summaries. Older workers sometimes used a typed value as a field label. The server keeps field names but hides input and textarea labels until the worker advertises `computer:browse-labels`. See [D-1285](../blueprint/31-decision-log.md).

## A live bot filled two fields

On the Selenium sample form, a bot received named controls after `open`, `fill` and `read` on an older worker. A batch fill returned `filled: 2` and no `failed` list. The bot released the computer without submitting the form.

The regression tests in `test/workers/worker-computers.test.ts` cover the worker and server together. `test/computers/browse-action.test.ts` checks that unlabelled fields do not use typed text as a label.
