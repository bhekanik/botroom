import Testing
@testable import BotroomCore

@Suite struct CardHeightTests {
  @Test func theEstimateMatchesTheWebs() {
    #expect(CardHeight.estimate("<p>Hello there</p>") == 160)
    #expect(CardHeight.estimate("<h2>Plan</h2><table>" + String(repeating: "<tr><td>a</td></tr>", count: 12) + "</table>") == 530)
    #expect(CardHeight.estimate(#"<svg viewBox="0 0 400 200"></svg><p>Chart</p><svg height="120"></svg>"#) == 388)
    #expect(CardHeight.estimate("<p>" + String(repeating: "word ", count: 600) + "</p>") == 640)
    #expect(CardHeight.estimate(#"<style>.x{height:999px}</style><script>var a=1</script><ul><li>a</li><li>b</li></ul><div class="br-panel"></div><div class="br-stat"></div><div class="br-bar"></div><details></details>"#) == 244)
  }

  @Test func theInlineHeightIsBounded() {
    #expect(CardHeight.clamp(10) == 48 && CardHeight.clamp(300.2) == 301 && CardHeight.clamp(90_000) == 2000 && CardHeight.clamp(.nan) == 160)
  }
}
