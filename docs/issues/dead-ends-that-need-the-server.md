# Some notices and cards still have no way out

Status: open. Follows D-1287 and D-NAT-230.

## Problem

D-1287 gave a way out to every notice that the apps can clear by themselves. The items below need new server behaviour, or a larger design. They come from reading the code at `a23f9e47f`. Nobody has reproduced them in a running app.

## Needs a server change

1. **A bot that asks a person by name in a group.** The item stays in Needs you until that person writes in the group or the group closes. The person cannot say "not now". It needs a dismissed state for the escalation.
2. **"Sign in to an app again".** The item stays until the person reconnects the app. A person who no longer wants the app must find it in Settings and remove it. It needs a dismissed state.
3. **Needs you on the Watch.** An item can be answered but not removed.

## Needs a design

4. **A card that this person cannot answer hides the ones that they can.** The Apple apps show only the first waiting card of a conversation (`DecisionCardStore.slots`). If another person must answer it, the cards behind it do not show.
5. **An approval card with no buttons.** A person who may not decide sees the card with nothing to press and no way to put it away.
6. **A setting card on "Finish confirming".** On the web, a setting change that was saved but not confirmed can only be tried again (`web/src/chat/cards/SettingChangeCard.tsx`).
7. **A request that never answers.** `postV1` in `web/src/data/api.ts` has no time limit. A request that hangs keeps its card or dialog busy until the page is loaded again.
8. **A Watch voice note for a deleted bot.** The iPhone keeps the recording so that nothing is lost, but no screen shows it.

## Not checked

Widgets, the menu bar panel, the update and app lock screens, WhatsApp settings, the new group flow, the first-run screens, and a shared item whose bot was deleted.

## Next step

Do items 1 and 2 together, because both add a dismissed state to the attention list. Then give `postV1` a time limit.
