import SwiftUI
import UIKit
import UserNotifications
import UserNotificationsUI

final class NotificationViewController: UIViewController, UNNotificationContentExtension {
  private var host: UIHostingController<ExpandedNotificationView>?

  func didReceive(_ notification: UNNotification) {
    let content = notification.request.content
    let userInfo = content.userInfo
    let title = content.title.isEmpty ? "Botroom" : content.title
    let subtitle = content.subtitle
    let body = (userInfo["body"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let displayBody = (body?.isEmpty == false ? body : nil) ?? content.body
    let kind = userInfo["kind"] as? String ?? "input"
    let options = (userInfo["options"] as? [String] ?? []).filter { !$0.isEmpty }
    let expiresAt: Date? = (userInfo["expiresAt"] as? NSNumber).flatMap { number in
      let ms = number.doubleValue
      guard ms.isFinite, ms > 0 else { return nil }
      return Date(timeIntervalSince1970: ms / 1000)
    }
    let image = loadAttachmentImage(from: content.attachments.first)
    let view = ExpandedNotificationView(
      title: title,
      subtitle: subtitle,
      bodyText: displayBody,
      kind: kind,
      options: Array(options.prefix(3)),
      expiresAt: expiresAt,
      image: image,
      onOpen: { [weak self] in
        self?.extensionContext?.performNotificationDefaultAction()
      }
    )
    if let host {
      host.rootView = view
    } else {
      let hosting = UIHostingController(rootView: view)
      hosting.view.backgroundColor = .clear
      addChild(hosting)
      hosting.view.translatesAutoresizingMaskIntoConstraints = false
      self.view.addSubview(hosting.view)
      NSLayoutConstraint.activate([
        hosting.view.leadingAnchor.constraint(equalTo: self.view.leadingAnchor),
        hosting.view.trailingAnchor.constraint(equalTo: self.view.trailingAnchor),
        hosting.view.topAnchor.constraint(equalTo: self.view.topAnchor),
        hosting.view.bottomAnchor.constraint(equalTo: self.view.bottomAnchor),
      ])
      hosting.didMove(toParent: self)
      host = hosting
    }
    updatePreferredSize()
  }

  private func updatePreferredSize() {
    guard let host else { return }
    let width = max(view.bounds.width, 320)
    let fitted = host.sizeThatFits(in: CGSize(width: width, height: 520))
    preferredContentSize = CGSize(width: width, height: min(max(fitted.height, 110), 520))
  }

  private func loadAttachmentImage(from attachment: UNNotificationAttachment?) -> UIImage? {
    guard let attachment else { return nil }
    let scoped = attachment.url.startAccessingSecurityScopedResource()
    defer { if scoped { attachment.url.stopAccessingSecurityScopedResource() } }
    guard let data = try? Data(contentsOf: attachment.url) else { return nil }
    return UIImage(data: data)
  }
}

private struct ExpandedNotificationView: View {
  let title: String
  let subtitle: String
  let bodyText: String
  let kind: String
  let options: [String]
  let expiresAt: Date?
  let image: UIImage?
  let onOpen: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(alignment: .center, spacing: 8) {
        Text(title)
          .font(.headline)
          .foregroundStyle(.primary)
        if !subtitle.isEmpty {
          Text(subtitle)
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
        Spacer(minLength: 4)
        Text(badgeLabel)
          .font(.caption2.weight(.semibold))
          .padding(.horizontal, 8)
          .padding(.vertical, 3)
          .background(badgeTint.opacity(0.16), in: Capsule())
          .foregroundStyle(badgeTint)
      }

      Text(bodyText)
        .font(.body)
        .foregroundStyle(.primary)
        .fixedSize(horizontal: false, vertical: true)

      if let image {
        Image(uiImage: image)
          .resizable()
          .scaledToFit()
          .frame(maxHeight: 200)
          .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
          .accessibilityLabel("Notification attachment")
      }

      if !options.isEmpty {
        HStack(spacing: 8) {
          ForEach(options, id: \.self) { option in
            Button(action: onOpen) {
              Text(option)
                .font(.caption.weight(.medium))
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(.secondary.opacity(0.14), in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Choose \(option)")
            .accessibilityHint("Opens Botroom to reply")
          }
        }
      }

      if let expiresAt {
        HStack(spacing: 5) {
          Image(systemName: "clock")
            .font(.caption2)
            .accessibilityHidden(true)
          if expiresAt <= Date() {
            Text("Expired")
              .font(.caption)
          } else {
            Text("Expires ")
              .font(.caption)
            + Text(expiresAt, style: .relative)
              .font(.caption)
          }
        }
        .foregroundStyle(expiresAt <= Date() ? .red : .secondary)
      }
    }
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var badgeLabel: String {
    switch kind {
    case "input": "Needs you"
    case "escalation": "Group"
    case "result": "Reply"
    default: "Update"
    }
  }

  private var badgeTint: Color {
    switch kind {
    case "input", "escalation": .orange
    case "result": .blue
    default: .secondary
    }
  }
}
