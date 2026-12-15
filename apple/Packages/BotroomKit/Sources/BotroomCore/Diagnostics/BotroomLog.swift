import Foundation
import os

public enum BotroomLog {
  public static let subsystem = "xyz.planetaryescape.Botroom"

  public static let app = Logger(subsystem: subsystem, category: "app")
  public static let network = Logger(subsystem: subsystem, category: "network")
  public static let conversation = Logger(subsystem: subsystem, category: "conversation")
  public static let notifications = Logger(subsystem: subsystem, category: "notifications")
  public static let storage = Logger(subsystem: subsystem, category: "storage")
  public static let diagnostics = Logger(subsystem: subsystem, category: "diagnostics")

  public static let signposter = OSSignposter(subsystem: subsystem, category: "performance")
}
