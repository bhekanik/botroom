import Foundation

public enum AppUserAgent {
  public static let value = make(
    version: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0",
    system: ProcessInfo.processInfo.operatingSystemVersion
  )

  static func make(version: String, system: OperatingSystemVersion) -> String {
    #if os(macOS)
    let device = "Mac", name = "macOS"
    #else
    let device = "iPhone", name = "iOS"
    #endif
    return "Botroom/\(version) (\(device); \(name) \(system.majorVersion).\(system.minorVersion))"
  }
}
