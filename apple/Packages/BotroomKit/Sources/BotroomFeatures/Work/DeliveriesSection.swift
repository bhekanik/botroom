import BotroomCore
import BotroomDesign
import SwiftUI

struct DeliveriesSection: View {
  let store: BotWorkStore
  let address: BotroomAddress

  var body: some View {
    if let lines = store.value?.deliveries, !lines.isEmpty {
      Section("Recent deliveries") {
        ForEach(lines) { line in
          VStack(alignment: .leading, spacing: 4) {
            Text(line.title).font(Typography.body).foregroundStyle(Palette.foreground).lineLimit(2).accessibilityIdentifier("delivery.\(line.id)")
            words(line).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
            if line.failed, let step = line.ending.step { ReasonStepNote(step: step, address: address) }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.vertical, 2)
        }
      }
    }
  }

  private func words(_ line: Delivery) -> Text {
    let sentence = Text(line.ending.sentence).foregroundStyle(line.ending.outcome == "not_accepted" ? Palette.destructive : Palette.muted)
    let when = line.ending.when()
    return Text("\(line.source.word) · ") + sentence + Text(when.isEmpty ? "" : " · \(when)")
  }
}
