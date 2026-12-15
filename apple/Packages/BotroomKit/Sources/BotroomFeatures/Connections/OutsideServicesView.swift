import BotroomCore
import BotroomDesign
import SwiftUI

struct OutsideServicesView: View {
  let room: RoomStore
  @State private var query = ""

  private var page: ServicePage<OutsideServices> { room.services.outsideServices }

  var body: some View {
    Form {
      if let value = page.value {
        let services = value.services(matching: query), technologies = value.technologies(matching: query)
        Section {
          ServiceTextField(label: "Filter services and technology", text: $query, placeholder: "Name, purpose or licence", limit: 100, id: "filter")
        } footer: {
          ModelsFootnote(lines: [.init(text: "Links checked on \(value.checked). Terms can change, so read the current version before you rely on it.")])
        }
        Section {
          Text("A service receives nothing until it is in use. Bots can also open public web pages, and those sites see that visit.").font(.footnote).foregroundStyle(Palette.muted)
            .fixedSize(horizontal: false, vertical: true)
          if services.isEmpty { Text("No service matches “\(query)”.").foregroundStyle(Palette.muted) }
        } header: {
          Text("Services that receive data")
        }
        ForEach(services) { group in
          Section(group.label) { ForEach(group.rows) { OutsideServiceRow(service: $0) } }
        }
        Section {
          Text("The main open-source and self-hosted software, with its licence and the version in use.").font(.footnote).foregroundStyle(Palette.muted)
            .fixedSize(horizontal: false, vertical: true)
          if technologies.isEmpty { Text("No technology matches “\(query)”.").foregroundStyle(Palette.muted) }
        } header: {
          Text("Built with")
        }
        ForEach(technologies) { group in
          Section(group.label) {
            ForEach(group.rows) { item in
              VStack(alignment: .leading, spacing: 4) {
                if let link = item.link { ServiceLinkRow(label: item.name, url: link) } else { Text(item.name) }
                Text(item.what).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
                Text(item.details).font(.footnote).monospacedDigit().foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
              }
            }
          }
        }
      } else {
        Section { ServiceLoad(page: page, title: "Services & technology", failed: "Couldn’t load this list.") }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle("Services & technology")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .task { await page.watch() }
  }
}

private struct OutsideServiceRow: View {
  let service: OutsideService
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 3)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
      layout {
        Text(service.name).foregroundStyle(Palette.foreground)
        if !size.isAccessibilitySize { Spacer(minLength: 8) }
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          ServiceDot(tone: service.status.tone)
          Text(service.status.label).font(.footnote).foregroundStyle(Palette.muted)
        }
      }
      Text(service.purpose).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      fact("Receives", service.receives)
      if let used = service.usedBy { fact("Used by", used) }
      reference("DPA", service.dpa, "Data processing terms")
      reference("Privacy", service.privacy, "Privacy policy")
    }
    .padding(.vertical, 2)
  }

  private func fact(_ label: String, _ words: String) -> some View {
    (Text("\(label)  ").foregroundStyle(Palette.muted) + Text(words).foregroundStyle(Palette.foreground)).font(.footnote).fixedSize(horizontal: false, vertical: true)
  }

  @ViewBuilder private func reference(_ label: String, _ reference: OutsideService.Reference, _ words: String) -> some View {
    if let link = reference.link {
      ServiceLinkRow(label: words, url: link).font(.footnote)
    } else {
      VStack(alignment: .leading, spacing: 4) {
        fact(label, reference.note ?? "")
        if let link = reference.infoLink { ServiceLinkRow(label: "Where to ask", url: link).font(.footnote) }
      }
    }
  }
}

struct ServerConnectionView: View {
  let page: ServicePage<ServerConnection>

  var body: some View {
    Form {
      Section {
        if let value = page.value {
          if value.isHidden {
            Text("This server doesn’t share its connection settings.").foregroundStyle(Palette.muted)
          } else {
            LabeledContent { Text(value.mode) } label: { ServiceWords(title: "Mode", help: "Set by the host’s own setup.") }
            address("Server origin", nil, value.origin)
            ForEach(value.others, id: \.self) { address("Also opens at", nil, $0) }
            if let worker = value.worker { address("Computers connect to", "The address your computers use, which can differ from the one you open in a browser.", worker) }
          }
        } else {
          ServiceLoad(page: page, title: "Connection settings", failed: "Couldn’t load them.")
        }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle("Connection")
    .task { await page.watch() }
  }

  private func address(_ label: String, _ help: String?, _ value: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      ServiceWords(title: label, help: help)
      Text(value).font(.footnote.monospaced()).foregroundStyle(Palette.muted).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
    }
    .accessibilityElement(children: .combine)
  }
}
