import Foundation

public struct HTTPResult: Sendable {
  public let status: Int
  public let headers: [String: String]
  public let body: Data
  public init(status: Int, headers: [String: String], body: Data) {
    self.status = status
    self.headers = headers
    self.body = body
  }
}

public enum TransportFailure: Error, Equatable, Sendable {
  case offline
  case tlsFailure
  case unreachable
}

public protocol HTTPClient: Sendable {
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult
}

public struct URLSessionHTTPClient: HTTPClient {
  private let session: URLSession

  final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
  }

  public init() {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.timeoutIntervalForRequest = 15
    configuration.waitsForConnectivity = false
    configuration.urlCache = nil
    configuration.httpAdditionalHeaders = ["User-Agent": AppUserAgent.value]
    session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
  }

  public func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    do {
      let (data, response) = try await session.data(for: request)
      guard let http = response as? HTTPURLResponse else { throw TransportFailure.unreachable }
      var headers: [String: String] = [:]
      for (key, value) in http.allHeaderFields {
        if let key = key as? String, let value = value as? String { headers[key] = value }
      }
      return HTTPResult(status: http.statusCode, headers: headers, body: data)
    } catch let error as URLError {
      switch error.code {
      case .notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff:
        throw .offline
      case .secureConnectionFailed,
           .serverCertificateHasBadDate,
           .serverCertificateUntrusted,
           .serverCertificateHasUnknownRoot,
           .serverCertificateNotYetValid,
           .clientCertificateRejected,
           .clientCertificateRequired:
        throw .tlsFailure
      default:
        throw .unreachable
      }
    } catch let failure as TransportFailure {
      throw failure
    } catch {
      throw .unreachable
    }
  }
}
