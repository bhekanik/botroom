# Review the native visual direction before production wiring

Generate this isolated project's Xcode files from the repository root:

```sh
xcodegen generate --spec apple/DesignPrototypes/ConversationFinish/project.yml
```

The app links only BotroomDesign and BotroomFaces. It uses synthetic content and opens no account or network client.
The production conversation, renderer and scrolling code stay unchanged.

Build the Mac prototype through the shared queue:

```sh
agent-work run -- xcodebuild \
  -project apple/DesignPrototypes/ConversationFinish/BotroomDesignPreview.xcodeproj \
  -scheme BotroomDesignPreview -configuration Debug \
  -destination 'platform=macOS,arch=arm64' \
  -derivedDataPath apple/.build/conversation-design-macos \
  -skipPackagePluginValidation -skipMacroValidation -skipPackageUpdates \
  -jobs 5 CODE_SIGNING_ALLOWED=NO build
```

Render its native content without taking desktop focus:

```sh
apple/.build/conversation-design-macos/Build/Products/Debug/BotroomDesignPreview.app/Contents/MacOS/BotroomDesignPreview \
  --render /tmp/botroom-design-light.png --theme light
```

Use `--theme dark` for the dark version. The app-owned, nonactivating render panel writes a 1440×900 PNG.
This is a content comparison. It does not prove installed window behavior or desktop input.

For iPhone, build the same scheme for an iOS Simulator with a separate DerivedData directory.
Use the T3 Device panel and its returned command to install and open the prototype.
Its bundle identifier is `xyz.planetaryescape.botroom.designpreview`.

The default screen is the conversation in light mode. Launch arguments select these variants:

- `--screen home` opens the roster.
- `--theme dark` uses the dark palette.
- `--type ax3` uses accessibility text size 3 inside the prototype.
- `--model-override "Claude Sonnet 4.5"` adds a synthetic read-only model chip inside the composer. Tap it to read the explanation. Omitting it keeps the approved default composition.
- `--screen appearance` previews the account's Nerd view switch, with a local conversation link. `--settings-state failed` simulates refusal after a short local delay.
- `--nerd-view on` shows one quiet work summary before the reply. Tapping it opens the existing synthetic request-details sheet.

These arguments leave system appearance and text size unchanged.

Reply opens a local quote and keyboard. Cancel keeps typed words. Send adds only a local preview message.
Copy feedback, Listen, reactions and the account sheet use local demo state. Copy does not change the system clipboard.
The page opens a local fixture sheet. Production page navigation still opens the web address.

The proposed direction uses an open assistant reading area, neutral outgoing bubbles on both platforms and a compact action row.
It keeps Botroom's faces, fonts and palette. The iPhone proposal moves Account to the header and uses a compact Home title.
BK approved the navigation and reply treatment with “Implement this direction” on 16 November 2026.
D-NAT-140 records the approval. Production implementation follows this prototype.

This prototype is not a released app or a completed design gate. Production screens still need their own visual and interaction checks.
