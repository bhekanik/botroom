import Foundation

public enum ServerConnectLink {
  public static func url(for address: BotroomAddress) -> URL {
    var parts = URLComponents()
    parts.scheme = "botroom"
    parts.host = "connect"
    parts.queryItems = [URLQueryItem(name: "server", value: address.originHeader)]
    return parts.url!
  }

  public static func parseDeepLink(_ url: URL, allowLoopbackHTTP: Bool = false) -> BotroomAddress? {
    guard let raw = serverParameter(in: url) else { return nil }
    return try? BotroomAddress.parse(raw, allowLoopbackHTTP: allowLoopbackHTTP)
  }

  public static func parseScannedCode(_ payload: String, allowLoopbackHTTP: Bool = false) -> Result<BotroomAddress, BotroomAddress.Problem> {
    let trimmed = payload.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return .failure(.empty) }
    if trimmed.lowercased().hasPrefix("botroom://") {
      guard let url = URL(string: trimmed), let raw = serverParameter(in: url) else {
        return .failure(.notAnAddress)
      }
      do {
        return .success(try BotroomAddress.parse(raw, allowLoopbackHTTP: allowLoopbackHTTP))
      } catch {
        return .failure(error)
      }
    }
    do {
      return .success(try BotroomAddress.parse(trimmed, allowLoopbackHTTP: allowLoopbackHTTP))
    } catch {
      return .failure(error)
    }
  }

  private static func serverParameter(in url: URL) -> String? {
    guard url.scheme?.lowercased() == "botroom",
          url.host?.lowercased() == "connect",
          let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else {
      return nil
    }
    for key in ["server", "url", "origin"] {
      let values = items.filter { $0.name.lowercased() == key }.compactMap(\.value)
      if values.count == 1, let first = values.first, !first.isEmpty {
        return first
      }
      if values.count > 1 { return nil }
    }
    return nil
  }
}
