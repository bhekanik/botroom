import BotroomDesign
import BotroomFaces
import SwiftUI

struct WelcomeFace: View {
  var size: CGFloat = FaceSize.hero
  var activity: ActivityState = .idle
  var forceStill = false
  var body: some View {
    BotFace(spec: FaceSpec(body: .blob, color: .sky, eyes: .pill), size: size,
            activity: activity, seed: "botroom", label: Copy.productName, forceStill: forceStill)
  }
}
