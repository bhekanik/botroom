# Textual resolves message height on the first layout

This is Textual 0.5.0 production source from
`gonzalezreal/textual@01b51875a5406eefc95f52a058cb059e7bc94dc4`, plus the source
changes from [upstream PR 90](https://github.com/gonzalezreal/textual/pull/90)
at `e7e269ff3f5ae21eae1ee5cfab4931dc15c278b3`.
Botroom also carries `Patches/table-spacing.patch`. It passes table spacing down
through SwiftUI's environment to a reader inside the styled table label.
The released preference pass changes an iPhone table's height by 8 pt after its
first measurement. The local patch preserves the final spacing on that first pass.

The PR remains unmerged. Botroom carries the patch here so builds do not depend
on a moving PR branch or a modified SwiftPM cache. The MIT license is preserved.

The patch resolves parsing, inline styles, text construction, and nested block
spacing during the first measurement. The released renderer fills these values
after that measurement. That changes row height when a lazy transcript reveals
a message and moves the visible content during a scroll.

`Patches/first-layout.patch` is the complete upstream production-source diff.
Apply it to the pinned 0.5.0 source with `patch -p1`, then apply
`Patches/table-spacing.patch` with the same command. Botroom omits the upstream
examples and test targets. Its package manifest retains the two production
dependencies and their original version constraints. BotroomKit's lockfile pins
the resolved dependencies.

Keep this module's public names unchanged. Replace this copy with a released
upstream version once its first-layout repair passes Botroom's scrolling and
Markdown compatibility checks. Botroom's scroll fixtures exercise the actual
message rows on both platforms. The native delivery record owns the results.
