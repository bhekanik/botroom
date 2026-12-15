import Foundation
#if canImport(Darwin)
import Darwin
#endif

public enum ClientSurface {
  public static let current: String = {
    #if os(iOS)
    if ProcessInfo.processInfo.isiOSAppOnMac { return "mac" }
    if let sim = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"],
       sim.localizedCaseInsensitiveContains("iPad") {
      return "ipad"
    }
    var size = 0
    if sysctlbyname("hw.machine", nil, &size, nil, 0) == 0, size > 0 {
      var buffer = [CChar](repeating: 0, count: size)
      if sysctlbyname("hw.machine", &buffer, &size, nil, 0) == 0 {
        let model = String(cString: buffer)
        if model.localizedCaseInsensitiveContains("iPad") { return "ipad" }
      }
    }
    return "iphone"
    #else
    return "mac"
    #endif
  }()
}
