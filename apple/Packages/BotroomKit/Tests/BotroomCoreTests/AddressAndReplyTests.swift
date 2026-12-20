import Foundation
import Testing
@testable import BotroomCore

@Suite struct AddressTests {

  @Test func plainHTTPRequiresAnEnabledLoopbackAddress() throws {
    #expect(throws: BotroomAddress.Problem.needsHTTPS) { try BotroomAddress.parse("http://botroom.example.com") }
    #expect(throws: BotroomAddress.Problem.needsHTTPS) { try BotroomAddress.parse("http://127.0.0.1:4421") }
    for host in ["192.168.1.20", "server.local", "localhost.example.com"] {
      #expect(throws: BotroomAddress.Problem.needsHTTPS) {
        try BotroomAddress.parse("http://\(host):4421", allowLoopbackHTTP: true)
      }
    }
    for host in ["localhost", "[::1]"] {
      let url = "http://\(host):4421"
      #expect(try BotroomAddress.parse(url, allowLoopbackHTTP: true).originHeader == url)
    }
    let local = try BotroomAddress.parse("http://127.0.0.1:4421", allowLoopbackHTTP: true)
    #expect(local.originHeader == "http://127.0.0.1:4421")
    #expect(local.displayHost == "127.0.0.1:4421")
    #expect(local.sessionCookieName == "botroom.session_token")
    let remote = try BotroomAddress.parse("botroom.example.com/settings?tab=account")
    #expect(remote.originHeader == "https://botroom.example.com")
    #expect(remote.displayHost == "botroom.example.com")
  }

  @Test func serverConnectLinksAndScannedCodesNormaliseCleanly() throws {
    let expected = try BotroomAddress.parse("https://my-box.tail1234.ts.net")
    let link = ServerConnectLink.url(for: expected)
    #expect(link.absoluteString == "botroom://connect?server=https://my-box.tail1234.ts.net")
    #expect(ServerConnectLink.parseDeepLink(link) == expected)
    #expect(ServerConnectLink.parseDeepLink(URL(string: "botroom://connect?server=https%3A%2F%2Fmy-box.tail1234.ts.net")!) == expected)
    #expect(ServerConnectLink.parseDeepLink(URL(string: "botroom://connect?url=my-box.tail1234.ts.net")!) == expected)
    #expect(ServerConnectLink.parseDeepLink(URL(string: "botroom://connect?server=http://my-box.tail1234.ts.net")!) == nil)
    #expect(ServerConnectLink.parseDeepLink(URL(string: "botroom://other?server=https://my-box.tail1234.ts.net")!) == nil)
    #expect(ServerConnectLink.parseDeepLink(URL(string: "botroom://connect?server=https://a.example&server=https://b.example")!) == nil)

    #expect(ServerConnectLink.parseScannedCode(link.absoluteString) == .success(expected))
    #expect(ServerConnectLink.parseScannedCode("https://my-box.tail1234.ts.net/settings") == .success(expected))
    #expect(ServerConnectLink.parseScannedCode("my-box.tail1234.ts.net") == .success(expected))
    #expect(ServerConnectLink.parseScannedCode("you@example.com") == .failure(.looksLikeEmail))
    #expect(ServerConnectLink.parseScannedCode("botroom://connect?server=http://my-box.tail1234.ts.net") == .failure(.needsHTTPS))
    #expect(ServerConnectLink.parseScannedCode("botroom://connect?server=http://127.0.0.1:4310", allowLoopbackHTTP: true) == .success(try BotroomAddress.parse("http://127.0.0.1:4310", allowLoopbackHTTP: true)))
  }

}

@Suite struct RedirectTests {
  @Test func redirectsAreNotFollowed() async throws {
    let delegate = URLSessionHTTPClient.NoRedirects()
    let response = try #require(HTTPURLResponse(url: URL(string: "https://botroom.example.com/api/v1/capabilities")!, statusCode: 302, httpVersion: nil, headerFields: ["Location": "https://evil.example/"]))
    let next = await delegate.urlSession(URLSession.shared, task: URLSession.shared.dataTask(with: URL(string: "https://botroom.example.com")!), willPerformHTTPRedirection: response, newRequest: URLRequest(url: URL(string: "https://evil.example/")!))
    #expect(next == nil)
  }
}
