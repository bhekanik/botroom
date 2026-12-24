# Sign in to your private workspace

The URL and Tailscale instructions below describe the current private deployment. Other installations choose their own origin and protected bootstrap through [connection configuration](connections.md). Tailscale is optional in the portability implementation; normal password/passkey sessions do not depend on it. The current live host has not changed.

Open [Botroom](https://botroom.example.com) on the home network, or the [tailnet address](https://botroom-vps.tail1234.ts.net:8443) while connected to Tailscale. A passkey works only on the address where you added it. You do not need a server token, API key or separate Better Auth account.

## Set up your account once

1. Open Botroom from a device signed in to your Tailscale account. The server checks that identity before showing owner setup.
2. Enter your name and choose a password of at least 12 characters. Your login email is filled from the configured owner identity.
3. Choose **Add a passkey**, then confirm with your device or password manager. The app offers this immediately after account creation; you can also find it under **Account**.

The first account owns the shared workspace. Setup is not an open first-visitor claim: another tailnet user cannot claim it by typing your email. After setup, Tailscale identity alone does not sign anyone in.

## Sign in quickly

Choose **Sign in with a passkey** and confirm with Face ID, Touch ID, your device PIN or your passkey provider. You do not need to type your email or password. Each account has its own passkeys; add additional devices under **Account**. Password sign-in remains available as a fallback.

Passkeys use the exact Botroom HTTPS hostname as their relying party, not the server IP. They work only on that origin. The private key stays on your authenticator or with your sync provider; Botroom stores the public credential.

When Botroom answers on more than one address ([connection configuration](connections.md#answer-on-more-than-one-address)), a passkey still works only on the address it was made on. **Account** lists each one with its address. If the address you are on has none, choose **Add a passkey for** that address while signed in; your password and your other passkeys keep working meanwhile. A passkey made before addresses were recorded shows "Made before addresses were recorded" until you next sign in with it, which records the address it worked on.

Better Auth manages password hashing and database-backed sessions. Sessions last up to 30 days and use HttpOnly, SameSite=Strict cookies, marked Secure on HTTPS. Sign out under **Account**. **Change password** verifies your current password and signs out other devices. Remove a lost device's passkey under **Account**; password changes do not revoke passkeys automatically.

## Invite your wife

In **Settings > Account > Household**, enter her email under **Invite someone to your household**, then choose **Create invitation**. Share the private link with her. She chooses her own password and adds her own passkey. A link expires after 24 hours, works only once, and is bound to the email you invited. Creating a replacement invalidates the old link. No email delivery service is configured; the owner shares the link directly.

This workspace permits two accounts in total. Each account's bots and one-to-one chats are private to it until explicitly shared, and each account's computers are its own ([group chats](blueprint/09-group-chats.md), D-UI-051 and D-UI-043). Bots and chats from before this change belong to whoever started them. A bot the other account already used is shared with it once, so nobody loses access. This is privacy between two people who trust each other, not tenant isolation: use separate deployments for unrelated people. Only the primary account can invite the second person.

[Read receipts](blueprint/24-attention-and-notifications.md#unread-replies-and-receipts) are independent per authenticated account and merge across its sessions/tabs. Viewing a reply never advances the other account's receipts or settles a shared pending decision. This addition does not change shared workspace authority.

## Keep app access separate from ChatGPT

Botroom sign-in protects the workspace. **Settings > Models > Sign in with ChatGPT** separately connects a ChatGPT subscription. Each account starts, cancels and signs out of its own; a member without one uses the owner's while the owner shares it (D-646). Rules and skills that apply to every bot, or to a bot the second account doesn't own, are also the owner's (D-UI-100). Codex and Claude Code keep their own installed-worker sign-ins. A passkey or password does not grant new worker, cloud or vault capabilities.

## Operate and recover access

The server keeps account/session/passkey records in `DATA_DIR/access.sqlite`. Include it with both other app databases in stopped-service backups. Keep `BETTER_AUTH_SECRET` in the protected server environment and preserve it through restarts/restores. It is an internal signing secret, never a browser access key. Old owner tokens and old cookie signatures no longer grant access.

There is no outbound email password-reset service. Keep a second passkey or your fallback password in your password manager. If both are lost, an operator must use the protected server to recover the account; do not enable public registration or erase the app database to regain access. Tailscale first-setup eligibility does not reopen after the first account exists.

The local-only developer server generates `data/access-secret` privately and uses `owner@example.test` by default; production instead requires an explicit HTTPS origin, owner Tailscale login and stable signing secret. Tailscale identity headers are trusted only from the configured loopback proxy boundary. Never expose the backend listener directly.

## Choose your background models

Open Settings → Models → Default models. Choose a model for Dreaming or Preparing requests. To use a paid model, add your own OpenRouter key in the same panel first. To use a model on your own computer, add Ollama as a provider. Included models require your own ChatGPT sign-in.

Your choice applies only to jobs for your own bots or chats and spends against your limits and ledger. The row shows why a choice cannot run and the available fallback. Use the toast's Undo to restore the previous choice. A stale save or Undo refuses to overwrite a newer edit; reopen Settings to load it.

Until you choose, Dreaming inherits the old workspace default. **Automatic** uses a small model from your own plan. The workspace owner still controls new bots' default. Shared or group chats with several people are not dreamt or reviewed using one person's credentials.
