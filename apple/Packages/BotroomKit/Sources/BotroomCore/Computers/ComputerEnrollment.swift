import Foundation
import Observation

public struct ComputerSetupStep: Equatable, Identifiable, Sendable {
  public enum State: Equatable, Sendable { case pending, running, done, failed }
  public let id: String
  public let label: String
  public let state: State
  public let detail: String?
  public let fix: String?

  public var fixCommand: String? { fix.map { $0.replacing(/^Run:\s*/, with: "") } }

  static let labels = [("code", "Code accepted"), ("helper", "Botroom helper installed"), ("checks", "Checking this computer"), ("connect", "Connected"),
                       ("service", "Runs in the background, and after restarts")]
}

@MainActor @Observable
public final class ComputerEnrollment {
  public static let refused = "The server answered with something the app can’t check. Add this computer on the web."

  public let plan: ComputerPlan
  public private(set) var making = false
  public private(set) var problem: String?
  public private(set) var workerId: String?
  public private(set) var notice: String?
  private(set) var code: String?
  private(set) var origin: String
  private var expires: Date?
  private var id: String?
  private var reported: [Reported] = []
  @ObservationIgnored private let account: ServiceAccount
  @ObservationIgnored private let botIds: [String]
  @ObservationIgnored private var attempts = 0

  struct Reported: Decodable, Sendable { let id: String; let status: String; let detail: String?; let fix: String? }

  init(account: ServiceAccount, plan: ComputerPlan, botIds: [String]) {
    self.account = account
    self.plan = plan
    self.botIds = botIds
    origin = account.address.originHeader
  }

  public var installerStarted: Bool { !reported.isEmpty }
  public var isSettled: Bool { reported.contains { $0.id == "service" && $0.status != "running" } }
  public var hasCode: Bool { code != nil }
  public var isPolling: Bool { id != nil && !isSettled }
  public var script: URL? { code == nil ? nil : URL(string: "\(origin)/install/computer.sh") }
  public var serverHost: String {
    guard let parts = URLComponents(string: origin), let host = parts.host else { return origin }
    return parts.port.map { "\(host):\($0)" } ?? host
  }
  public var command: String? { code.map { "curl -fsSL \(origin)/install/computer.sh | sh -s -- \($0)" } }

  public func localInstallCommand(name: String, folders: [String: String] = [:]) -> String? {
    guard let code else { return nil }
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed.count <= 80,
          trimmed.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) else { return nil }
    var env = [
      "BOTROOM_NONINTERACTIVE=1",
      "BOTROOM_COMPUTER_NAME=\(Self.shellQuote(trimmed))",
    ]
    if !folders.isEmpty {
      let valid = folders.filter { key, value in
        !key.isEmpty && !value.isEmpty &&
          key.unicodeScalars.allSatisfy { !CharacterSet.controlCharacters.contains($0) } &&
          value.unicodeScalars.allSatisfy { !CharacterSet.controlCharacters.contains($0) }
      }
      if !valid.isEmpty,
         let data = try? JSONSerialization.data(withJSONObject: valid, options: [.sortedKeys, .withoutEscapingSlashes]),
         let json = String(data: data, encoding: .utf8) {
        env.append("BOTROOM_FOLDERS=\(Self.shellQuote(json))")
      }
    }
    return "\(env.joined(separator: " ")) curl -fsSL \(origin)/install/computer.sh | sh -s -- \(code)"
  }

  public static func localScriptContents(command: String) -> String {
    """
    #!/bin/sh
    set -eu
    SELF="$0"
    trap 'rm -f "$SELF"' EXIT
    \(command)
    """
  }

  #if os(macOS)
  public static func defaultMacName() -> String {
    if let localized = Host.current().localizedName?.trimmingCharacters(in: .whitespacesAndNewlines),
       !localized.isEmpty {
      return String(localized.prefix(80))
    }
    let short = ProcessInfo.processInfo.hostName.split(separator: ".").first.map(String.init) ?? "This Mac"
    return String(short.prefix(80))
  }
  #endif

  private static func shellQuote(_ value: String) -> String {
    "'\(value.replacingOccurrences(of: "'", with: "'\\''"))'"
  }

  public func remaining(_ now: Date) -> Int { max(0, Int((expires ?? now).timeIntervalSince(now).rounded(.down))) }
  public func isExpired(_ now: Date) -> Bool { code != nil && remaining(now) == 0 && !installerStarted }
  public func waitingWords(_ now: Date) -> String? {
    guard code != nil, !installerStarted, !isExpired(now) else { return nil }
    let left = remaining(now)
    return "Waiting for the computer · code expires in \(left / 60):\(String(format: "%02d", left % 60))"
  }

  public func steps(online: Bool) -> [ComputerSetupStep] {
    ComputerSetupStep.labels.map { id, label in
      guard let step = reported.first(where: { $0.id == id }) else { return ComputerSetupStep(id: id, label: label, state: .pending, detail: nil, fix: nil) }
      let state: ComputerSetupStep.State = step.status == "failed" ? .failed : step.status == "done" ? (id == "connect" && !online ? .running : .done) : .running
      return ComputerSetupStep(id: id, label: label, state: state, detail: step.detail, fix: step.fix)
    }
  }

  public func isReady(_ machine: PairedMachine?) -> Bool { machine?.online == true && (reported.isEmpty || isSettled) }

  public func make() async {
    struct Body: Encodable { let capabilities: [String]; let botIds: [String]; let access: String }
    struct Made: Decodable { let id: String?; let code: String; let expires: Double; let access: String; let notice: String; let server: String? }
    guard !making, account.isCurrent(),
          let request = PreferenceRequest.service("/api/v1/computers/enrollments", Body(capabilities: plan.capabilities, botIds: botIds, access: plan.sentAccess.rawValue)) else { return }
    attempts &+= 1
    let started = attempts
    making = true; problem = nil
    let reply: ChangeReply<Made> = await request.changeReply(account.http, address: account.address, cookie: account.cookie,
                                                            unreadable: "Couldn’t read the code. Get a new code.", decode: ServiceEnvelope<Made>.decode)
    guard attempts == started, account.isCurrent() else { return }
    making = false
    switch reply {
    case .value(let made):
      guard let origin = Self.origin(made.server ?? account.address.originHeader), Self.isCode(made.code), made.access == plan.sentAccess.rawValue else {
        problem = Self.refused
        return
      }
      self.origin = origin
      id = made.id; code = made.code; notice = made.notice.isEmpty ? nil : made.notice
      expires = Date(timeIntervalSince1970: made.expires / 1000)
      reported = []; workerId = nil
    case .signedOut: account.onSignedOut()
    case .refused(let message), .lost(let message): problem = message
    }
  }

  public func poll() async {
    struct Progress: Decodable { let steps: [Reported]; let workerId: String? }
    guard let id, account.isCurrent() else { return }
    let started = attempts
    let reply: PreferenceReply<Progress> = await account.reply("/api/v1/computers/enrollments/\(PreferenceRequest.part(id))", unreadable: "", decode: ServiceEnvelope<Progress>.decode)
    guard attempts == started, self.id == id, account.isCurrent() else { return }
    switch reply {
    case .value(let progress): reported = progress.steps; workerId = progress.workerId
    case .signedOut: account.onSignedOut()
    case .failed: break
    }
  }

  public func discard() {
    attempts &+= 1
    making = false
    code = nil; id = nil; expires = nil; notice = nil; workerId = nil; reported = []
  }

  static func isCode(_ text: String) -> Bool { text.range(of: "^[A-Za-z0-9_-]{16,100}$", options: .regularExpression) != nil }

  static func origin(_ text: String) -> String? {
    guard text.range(of: #"^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$"#, options: .regularExpression) != nil else { return nil }
    return text.hasSuffix("/") ? String(text.dropLast()) : text
  }
}
