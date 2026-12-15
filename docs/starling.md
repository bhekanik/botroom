# Let one bot read Starling without MacBook

Sign in to the Botroom web app as the workspace owner. Open **Settings → Safety → Keys and passwords**. Choose how the server will get read access. Never paste a token into chat.

## Use the key already saved for MacBook

1. Select **Use saved Starling key**. You do not need to enter the key again.
2. Check the bot name, `starling_read_token` and the destination `api.starlingbank.com`. Only the bot already allowed to use this key can get server access through it.
3. Select **Allow read access**. The page now offers **Revoke server access**.
4. In a private chat with that bot, ask it to list your Starling accounts using `starling_read`. A successful list confirms the server can reach Starling with the key.

If you only see **Connect Starling**, check the saved key in **Your secrets**. Reuse requires one secret field, one bot you own, the single host `api.starlingbank.com` and the single program `curl`. If the key has different permissions, you can leave them alone and use a separate token.

If the key or permissions change while you review them, reopen **Keys and passwords** and check the current details before approving. Replacing the key or changing its scope ends the previous server grant.

## Use a separate token

Select **Connect Starling** or **Use a new Starling token**. Choose a bot and enter a read-only personal access token in the masked field. The [Starling API specification](https://developer.starlingbank.com/api/openapi.json) lists `account:read`, `account-list:read`, `balance:read` and `transaction:read` for the three reads.

Select **Allow read access**. Botroom saves the token as `starling_server_read` in the encrypted vault. Ask the selected bot to list accounts in private chat.

## Check a balance or settled transactions

Ask for the cleared and effective balances of one listed account. For transactions, specify a period of up to 31 days. For example, ask “Which payments settled between 1 December and 8 December?”

The connector returns directions, amounts and times with transaction IDs. It omits payee names and payment references. If the bot reports a partial result, split the period into shorter windows. Each response contains at most 500 transactions. The connector cannot move money.

## Stop server access or switch keys

Return to **Keys and passwords** and find **Starling read access**.

| If you used | Select | What changes |
|---|---|---|
| The saved MacBook key | **Revoke server access** | Botroom stops using the key for server reads. The key and its existing MacBook permissions stay in place. |
| A dedicated token | **Revoke access → Delete secret** | Botroom removes the dedicated token and its grant. |

To switch keys, stop the current connection first. Then choose the other option. Deleting the shared `starling_read_token` would also remove MacBook’s key.

See [how Botroom checks the grant](blueprint/20-credentials-and-vault.md#starling-checks-the-grant-before-and-after-a-read) and [how to test both paths](issues/starling-owner-activation.md).
