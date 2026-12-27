# Reply to a message or add a reaction

Choose Reply beneath a stored message. The source preview appears above your draft.
Write your response and send it in the same conversation. Select the sent quote to return to its source.

To cancel the quote, choose Cancel reply. Your typed words stay in the composer.
The saved draft keeps its quote when you leave the conversation or reopen the app.

Choose React beneath another speaker's message to pick an emoji. In direct chats, you can react only to the bot's messages. Choose your current reaction again to remove it.
In a direct chat, adding or changing a reaction sends a hidden reaction turn (`source: 'reaction'`) that quotes the reacted message, so the bot can reply concisely (D-1207, D-NAT-200). Removing a reaction or replaying an unchanged choice does not start a turn. A reaction turn stays hidden from user message bubbles and never acts as owner consent or a permission grant.
People who can only read a conversation can see its reactions but cannot change them.

If a reaction is not confirmed, choose Try again. Botroom sends the same saved choice. Choose Cancel on the web, or Discard on iPhone and Mac, to clear an unconfirmed reaction.
Opening the conversation does not resend a pending reaction. If another device changed your choice, choose again after the refresh.

Background reaction reads on iPhone and Mac retry transient network, `408`, `429`, and `5xx` errors after 1 s and 3 s (D-NAT-212). If loading still fails, the error stays inside the React popover (`Could not load reactions. Try again`) or the message context menu (`Reload reactions`), matching the web client, instead of pinning a banner above the composer.

Choose Copy to copy the message's Markdown source. The checkmark confirms the copy.
Choose Listen beneath a bot response to hear it through your account's voice settings.
Pause, resume or stop through the playback controls. Leaving the native conversation stops playback.
Listen does not start a conversation turn or use the microphone.

On iPhone, a long press opens the native message menu. On Mac, use a right-click or two-finger click.
Web, iPhone, and Mac share Edit, Regenerate, and save actions alongside the compact action row (D-NAT-162).
How was this done? stays in More.

Quoted text supplies context. It does not become your new words or grant permission to act.
The [API reference](http-api.md#message-targets-and-reactions) defines message identity and recovery.

## Groups keep one shared conversation

Open an existing group from the web sidebar, iPhone roster, or Mac sidebar.
Choose To to select bots or People only. Everyone in the group sees the message.
Choosing recipients or canceling a quote keeps your typed words.
Reply and React use the same action order as direct conversations across web, iPhone, and Mac.
Group creation, membership changes (including owners adding people to an existing group), Keep, restore, and leave work across web, iPhone, and Mac (D-NAT-165, D-NAT-196).

If Botroom cannot confirm a send, choose Send again to retry its exact words, recipients and source target.
Choose Edit message to change it or to send nothing. The first message may still have arrived.
Opening or reconnecting does not send the saved message. An invalid success response also keeps the draft.
