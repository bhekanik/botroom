import BotroomCore
import BotroomDesign
import SwiftUI

enum BotroomHelp {
  static let privacy = URL(string: "https://botroom.planetaryescape.xyz/privacy")!
  static let support = URL(string: "https://botroom.planetaryescape.xyz/support")!
}

struct PublicHelpLinks: View {
  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 24) { links }
        .fixedSize(horizontal: true, vertical: false)
      VStack(spacing: 4) { links }
    }
    .font(Typography.meta)
    .buttonStyle(.plain)
  }

  @ViewBuilder private var links: some View {
    Link("Privacy policy", destination: BotroomHelp.privacy)
      .frame(minHeight: 44)
      .accessibilityIdentifier("help.privacy")
    Link("Support", destination: BotroomHelp.support)
      .frame(minHeight: 44)
      .accessibilityIdentifier("help.support")
  }
}

struct ServicePermissionView: View {
  let store: AccountStore
  let profile: ConnectionProfile
  @State private var busy = false
  @State private var errorMessage: String?
  @State private var recipients: [OutsideService]?
  @State private var checking = true

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        Label(profile.address.displayHost, systemImage: "server.rack")
          .font(Typography.meta)
          .foregroundStyle(Palette.muted)
        Text("Who can see your requests?")
          .font(Typography.display)
          .accessibilityAddTraits(.isHeader)
        Text("Your Botroom server stores your conversations. Its operator can read them.")
        Text("Your server can send messages, files, memories and data from connected apps to AI providers. Voice services can receive audio and transcripts.")
        if checking {
          ProgressView("Checking your server…")
        } else if let recipients {
          let providers = recipients.filter(\.isReplyProvider).map(\.name)
          if !providers.isEmpty {
            Text("Your server lists \(providers.formatted(.list(type: .and))) for replies.")
              .accessibilityIdentifier("permission.providers")
          }
          DisclosureGroup("Services on this server") {
            VStack(alignment: .leading, spacing: 12) {
              if recipients.isEmpty {
                Text("Your server reports no active outside services.")
              }
              ForEach(recipients) { service in
                VStack(alignment: .leading, spacing: 3) {
                  Text(service.name).fontWeight(.semibold)
                  Text(service.status.label).foregroundStyle(Palette.muted)
                  Text(service.receives)
                }
              }
            }
            .font(Typography.meta)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 8)
          }
          .accessibilityIdentifier("permission.services")
        } else {
          Text("Your server didn’t provide a list. Ask the person who runs it which services they use.")
          Button("Check again") { Task { await checkServices() } }
        }
        Text("Services can change. Sign out in Settings to stop sharing new requests from this device.")
          .foregroundStyle(Palette.muted)
        if let errorMessage {
          Text(errorMessage)
            .foregroundStyle(Palette.destructive)
        }
        VStack(spacing: 6) {
          Button {
            guard !busy else { return }
            busy = true
            Task {
              defer { busy = false }
              errorMessage = nil
              do { try await store.allowServices(for: profile) }
              catch AccountStore.PermissionFailure.serverUnavailable {
                errorMessage = "Couldn’t check your sign-in. Check your server connection and try again."
              } catch {
                errorMessage = "Botroom couldn’t save your choice. Try again."
              }
            }
          } label: {
            Text("Allow sharing and continue")
              .multilineTextAlignment(.center)
              .font(Typography.name)
              .padding(.horizontal, 12)
              .padding(.vertical, 10)
              .frame(maxWidth: .infinity, minHeight: 48)
              .foregroundStyle(Palette.primaryForeground)
              .background(Palette.primary, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
          }
          .buttonStyle(TactilePressStyle(scale: 0.98))
          .disabled(checking)
          .accessibilityIdentifier("permission.allow")
          Button {
            guard !busy else { return }
            busy = true
            Task { await store.signOut() }
          } label: {
            Text("Don’t allow and sign out")
              .multilineTextAlignment(.center)
              .frame(maxWidth: .infinity, minHeight: 46)
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("permission.decline")
          PublicHelpLinks()
        }
        .disabled(busy)
      }
      .font(Typography.body)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: 440, alignment: .leading)
      .padding(24)
      .frame(maxWidth: .infinity)
    }
    .defaultScrollAnchor(.center, for: .alignment)
    .task(id: profile.partition) { await checkServices() }
  }

  private func checkServices() async {
    checking = true
    defer { checking = false }
    recipients = await store.serviceRecipients(for: profile)
  }
}
