#if DEBUG
import Foundation

enum FixtureOption {
  static func value(_ name: String) -> String? {
    let arguments = ProcessInfo.processInfo.arguments
    if let index = arguments.firstIndex(of: "--native-home-fixture-\(name)"), arguments.indices.contains(index + 1) { return arguments[index + 1] }
    return ProcessInfo.processInfo.environment["BOTROOM_FIXTURE_\(name.uppercased())"]
  }
}
#endif
