import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct QuietHoursStoreTests {
  private let path = "/api/v1/settings/quiet-hours"
  private let sleep = #"{"kind":"daily","start":"22:30","end":"07:00","label":"Sleep"}"#
  private let family = #"{"kind":"daily","start":"19:00","end":"21:00","label":"Family time"}"#
  private let unknown = #"{"kind":"monthly","day":1,"start":"09:00","end":"10:00","label":"Odd"}"#

  private func hours(_ revision: Int, _ windows: String) -> PanelServer.Answer {
    PanelFixture.ok(#"{"account":"a","windows":[\#(windows)],"revision":\#(revision)}"#)
  }

  @Test func aStaleRevisionShowsTheServersWordsAndReadsAgainWhileEveryWindowIsKept() async throws {
    let server = PanelServer(["GET \(path)": [hours(3, "\(sleep),\(unknown)"), hours(4, "\(sleep),\(unknown)")],
                              "POST \(path)": [PanelFixture.refused("Quiet hours changed while you were editing. Reload and try again."), hours(5, "\(sleep),\(unknown),\(family)")]])
    let store = QuietHoursStore(ServiceFixtures.account(server))
    await store.page.refresh()
    let preset = try #require(QuietWindow.presets.first { $0.window.label == "Family time" }).window

    #expect(await store.add(preset) == false)
    #expect(store.page.error(for: QuietHoursStore.Key.change) == "Quiet hours changed while you were editing. Reload and try again.")
    #expect(store.value?.revision == 4)

    #expect(await store.add(preset) == true)
    let first = try await server.body(path, 0)
    let second = try await server.body(path, 1)
    #expect(first.contains(#""expectedRevision":3"#) && second.contains(#""expectedRevision":4"#))
    for body in [first, second] {
      #expect(body.contains(#""kind":"monthly""#) && body.contains(#""day":1"#) && body.contains(#""label":"Sleep""#) && body.contains(#""label":"Family time""#))
    }
    #expect(store.value?.windows.map(\.words) == ["Sleep: Daily 22:30–07:00", "Odd", "Family time: Daily 19:00–21:00"])
  }
}
