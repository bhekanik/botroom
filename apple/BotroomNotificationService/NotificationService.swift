import BotroomFaceStills
import Foundation
import UserNotifications
#if os(iOS)
import UIKit
#else
import AppKit
#endif

final class NotificationService: UNNotificationServiceExtension, @unchecked Sendable {
  private let lock = NSLock()
  private var deliver: ((UNNotificationContent) -> Void)?
  private var original: UNNotificationContent?

  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    lock.withLock {
      deliver = contentHandler
      original = request.content
    }
    Self.pruneExpiredDelivered()
    Self.attachImageIfPresent(to: request.content) { [self] enriched in
      FaceNotification.faced(enriched, store: FaceStillStore.shared(), appearance: Self.appearance) { [self] content in
        finish(content)
      }
    }
  }

  override func serviceExtensionTimeWillExpire() {
    if let content = lock.withLock({ original }) { finish(content) }
  }

  private func finish(_ content: UNNotificationContent) {
    let handler = lock.withLock {
      defer { deliver = nil }
      return deliver
    }
    handler?(content)
  }

  private static func attachImageIfPresent(
    to content: UNNotificationContent,
    completion: @escaping @Sendable (UNNotificationContent) -> Void
  ) {
    guard let raw = content.userInfo["imageUrl"] as? String,
          raw.count <= 512,
          let url = URL(string: raw),
          url.scheme?.lowercased() == "https",
          url.host != nil else {
      completion(content)
      return
    }
    nonisolated(unsafe) let base = content
    var request = URLRequest(url: url)
    request.timeoutInterval = 4
    URLSession.shared.downloadTask(with: request) { tempURL, response, _ in
      guard let tempURL,
            let http = response as? HTTPURLResponse,
            (200..<300).contains(http.statusCode),
            let mutable = base.mutableCopy() as? UNMutableNotificationContent else {
        completion(base)
        return
      }
      let mime = (http.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()
      let ext: String
      if mime.contains("png") { ext = "png" }
      else if mime.contains("jpeg") || mime.contains("jpg") { ext = "jpg" }
      else if mime.contains("gif") { ext = "gif" }
      else if mime.contains("webp") { ext = "webp" }
      else {
        let candidate = url.pathExtension.lowercased()
        ext = ["png", "jpg", "jpeg", "gif", "webp"].contains(candidate) ? candidate : "png"
      }
      let dest = FileManager.default.temporaryDirectory.appendingPathComponent("botroom-\(UUID().uuidString).\(ext)")
      do {
        let attrs = try FileManager.default.attributesOfItem(atPath: tempURL.path)
        let size = (attrs[.size] as? NSNumber)?.int64Value ?? 0
        guard size > 0, size <= 5 * 1024 * 1024 else {
          completion(base)
          return
        }
        try FileManager.default.moveItem(at: tempURL, to: dest)
        let attachment = try UNNotificationAttachment(identifier: "media", url: dest, options: nil)
        mutable.attachments = [attachment]
        completion(mutable)
      } catch {
        completion(base)
      }
    }.resume()
  }

  private static func pruneExpiredDelivered() {
    let nowMs = Date().timeIntervalSince1970 * 1000
    UNUserNotificationCenter.current().getDeliveredNotifications { delivered in
      let expired = delivered.compactMap { notification -> String? in
        guard let raw = notification.request.content.userInfo["expiresAt"] as? NSNumber else { return nil }
        let ms = raw.doubleValue
        guard ms.isFinite, ms > 0, ms <= nowMs else { return nil }
        return notification.request.identifier
      }
      if !expired.isEmpty {
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: expired)
      }
    }
  }

  private static var appearance: FaceStillStore.Appearance {
    #if os(iOS)
    UITraitCollection.current.userInterfaceStyle == .dark ? .dark : .light
    #else
    NSAppearance.currentDrawing().bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? .dark : .light
    #endif
  }
}
