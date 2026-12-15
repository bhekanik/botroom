# Home Assistant

`home_assistant` is one typed Botroom tool for the person's own Home Assistant. A bot can read device states and call one service at a time, such as turning a light on. It replaces the shell pattern `token=$(cat …) && curl … | jq`, which Botroom can never grant because it cannot read what that command sends (D-332).

## What it does

| Action | Home Assistant API | Sink | Example |
| --- | --- | --- | --- |
| `states` | `GET /api/states`, optionally filtered by domain | `net.read`, private | "Which lights are on?" |
| `state` | `GET /api/states/<entity_id>` | `net.read`, private | "Is the peg board light on?" |
| `call` | `POST /api/services/<domain>/<service>` | `net.send`, private | "Turn off the peg board light." |

Entity ids and service names are checked against a closed pattern, the data sent with a call is at most 2 KiB, and results are trimmed. Reading states marks the request as having read outside content, because device names can come from integrations or guests' devices.

## Set it up

1. In Home Assistant, select your name at the bottom left, then **Security**. Under **Long-lived access tokens**, choose **Create token**, name it "Botroom" and copy it. See [Home Assistant's authentication docs](https://www.home-assistant.io/docs/authentication/#your-account-profile).
2. In Botroom, open **Settings → Tools → Home Assistant** (or tap the inline Settings shortcut card a bot raises with `propose_setting` `open_settings` when Home Assistant is not yet connected), choose **Add**, paste the address (for example `http://192.168.1.50:8123`, `http://homeassistant.local:8123`, or an `https://` reverse-proxy URL) and the token, then **Check and save**. Private LAN, Tailscale, and loopback hosts allow `http://` and custom ports; public hostnames require `https://`. Botroom checks both against `/api/` before saving.

The token belongs to your account only. It is stored encrypted with the other API keys, never as a vault secret a command could name, and no bot ever sees it.

## Grants

The first call of a kind raises a card: "{bot} wants to turn on a light". **Grant…** offers "Control lights at homeassistant.local" for 30 days, 90 days, or until revoked, which is a `net.send` capability narrowed to `/api/services/light/` (D-566). After that, light calls run without a card until the grant expires or you revoke it in Settings → Safety.

| Domain | What a card offers |
| --- | --- |
| `light`, `switch`, `fan`, `climate`, `media_player` | Don't run, Grant…, Run once |
| `lock`, `alarm_control_panel`, `cover` (garage doors), `script` and every other domain | Don't run and Run once, every time |

The grantable domains are an allow-list. A whole-host grant made by hand in Settings → Safety still never covers a lock, an alarm, a garage door or a script.

## Retire the old token file

Once the tool works, remove any legacy `~/.config/smart-home/ha-token` file from paired computers, so no shell command can read the token again.
