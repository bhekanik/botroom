import Foundation
@testable import BotroomCore

enum ServiceFixtures {
  static let key = "sk-or-FIXTURE-not-a-real-key-71x9"

  @MainActor static func account(_ server: any HTTPClient, current: @escaping @MainActor () -> Bool = { true }, signedOut: @escaping @MainActor () -> Void = {}) -> ServiceAccount {
    ServiceAccount(address: try! BotroomAddress.parse("room.example.com"), cookie: "fixture", http: server, isCurrent: current, onSignedOut: signedOut)
  }

  static func openRouter(last4: String? = nil, updated: Int = 1, mode: String = "measured", revision: Int = 4, aa: String? = nil, on: Bool = true, fetched: Int = 1) -> HTTPResult {
    let key = last4.map { #""connected":true,"readable":true,"last4":"\#($0)","updated":\#(updated)"# } ?? #""connected":false"#
    let ranking = aa.map { #"{"connected":true,"readable":true,"last4":"\#($0)","storage":true}"# } ?? #"{"connected":false,"storage":true}"#
    return SettingsServer.ok(#"""
    {\#(key),"usingHouseholdKey":false,"storage":true,"modelsError":null,"fetched":\#(fetched),
     "models":{"ranking":"curated","curated":[{"id":"a/one","name":"One","lab":"Lab A","enabled":\#(on),"hidden":false,"tier":"fast","intelligence":50.4,"tokensPerSecond":99.6,"price":{"input":0.3,"output":2.5}}],
               "others":[{"id":"b/two","name":"Two","lab":"Lab B","enabled":false,"hidden":true,"price":{"input":null,"output":null}}]},
     "rankings":{"mode":"\#(mode)","revision":\#(revision),"error":null,"fetched":null,"models":7,"key":\#(ranking)}}
    """#)
  }

  static func custom(_ rows: [(id: String, name: String)], models: String = #"{"id":"m1","enabled":true}"#, fetched: Int = 1, filter: String = "") -> HTTPResult {
    let providers = rows.map { #"{"id":"\#($0.id)","name":"\#($0.name)","mine":true,"filter":[\#(filter)],"fetched":\#(fetched),"baseUrl":"https://ai.example.com/v1","reachVia":null,"keyless":false,"key":{"last4":"71x9","readable":true,"updated":1},"models":[\#(models)]}"# }
    return SettingsServer.ok(#"{"providers":[\#(providers.joined(separator: ","))],"limit":5,"storage":true}"#)
  }

  static func search(last4: String? = nil, treg: Bool? = nil) -> HTTPResult {
    let extra = treg.map { #""treg":{"connected":true,"readable":true,"last4":"71x9","enabled":\#($0)},"# } ?? ""
    return SettingsServer.ok(#"""
    {\#(extra)"allowed":true,"provider":"tavily","label":"Tavily","price":"Free.","connected":\#(last4 != nil),"readable":\#(last4 != nil),"last4":\#(last4.map { "\"\($0)\"" } ?? "null"),"usingHouseholdKey":false,"storage":true,
     "budget":{"spentMicros":120000,"capMicros":null,"state":"ok"},"setup":{"steps":["Copy it."],"cost":"Free.","keysUrl":"javascript:alert(1)","linkLabel":"Get a key"}}
    """#)
  }

  static func home(url: String? = nil, last4: String? = nil) -> HTTPResult {
    let host = url.flatMap { URL(string: $0)?.host() }
    return SettingsServer.ok(#"""
    {"storage":true,"connected":\#(url != nil),"url":\#(url.map { "\"\($0)\"" } ?? "null"),"host":\#(host.map { "\"\($0)\"" } ?? "null"),"readable":\#(url != nil),"last4":\#(last4.map { "\"\($0)\"" } ?? "null"),
     "setup":{"docsUrl":"https://www.home-assistant.io/docs","steps":["Create a token."]}}
    """#)
  }

  static func vault(updated: Int? = nil, field: String = "value") -> HTTPResult {
    let secret = updated.map { #"{"name":"firecrawl_api_key","readable":true,"updated":\#($0),"fields":[{"name":"\#(field)","label":"Value","secret":true}]}"# } ?? ""
    return SettingsServer.ok(#"{"available":true,"secrets":[\#(secret)],"bots":[],"audit":[]}"#)
  }

  static func signIn(connected: Bool = false, flow: String = "null") -> HTTPResult {
    SettingsServer.ok(#"{"provider":"openai","method":"chatgpt","connected":\#(connected),"expired":false,"usingHouseholdSignIn":false,"flow":\#(flow)}"#)
  }

  static func flow(_ id: String, _ status: String, prompt: String? = "p1", url: String = "https://auth.openai.com/api/accounts/authorize?state=st1") -> String {
    let prompt = prompt.map { #"{"id":"\#($0)","message":"","placeholder":"http://127.0.0.1:1455/auth/callback?..."}"# } ?? "null"
    return #"{"id":"\#(id)","status":"\#(status)","expires":1,"url":"\#(url)","prompt":\#(prompt)}"#
  }

  static func voice(keys: String = "{}", config: String = "{}", tts: String = "browser", fallback: String? = nil) -> HTTPResult {
    func entry(_ id: String, _ kind: String, _ extra: String, state: String = "not-set-up") -> String {
      #"{"id":"\#(id)","kind":"\#(kind)","label":"\#(id.capitalized)","price":"Free","privacy":{"status":"dpa","note":"Kept."},"ownerOnly":false,"setup":{"steps":["Do: docker run -p 1:1 image"],"cost":"Free.","keysUrl":"https://console.example.com"},"state":"\#(state)","isDefault":false,"isFallback":false,\#(extra)}"#
    }
    let rows = [
      entry("browser", "tts", #""builtIn":true,"selfHosted":false,"optionalCredential":false,"fields":[],"config":{}"#, state: "ready"),
      entry("deepgram", "tts", #""builtIn":false,"selfHosted":false,"optionalCredential":false,"credential":"deepgram","credentialLabel":"Deepgram API key","fields":[{"name":"voice","label":"Voice","type":"select","default":"thalia","options":[{"value":"thalia","label":"Thalia"}]}],"config":{}"#, state: "ready"),
      entry("kokoro", "tts", #""builtIn":false,"selfHosted":true,"optionalCredential":true,"credential":"kokoro","tokenHelp":"Bearer token","fields":[{"name":"baseUrl","label":"Server address","type":"url"}],"config":\#(config)"#),
      entry("groq", "stt", #""builtIn":false,"selfHosted":false,"optionalCredential":false,"credential":"groq","credentialLabel":"Groq API key","fields":[],"config":{}"#, state: "ready"),
    ]
    let saved = fallback.map { "\"\($0)\"" } ?? "null"
    return SettingsServer.ok(#"{"storage":true,"premiumAllowed":true,"sttProvider":"groq","ttsEngine":"\#(tts)","callEngine":"call-auto","sttFallback":null,"ttsFallback":\#(saved),"callFallback":"call-cascade","language":"auto","voice":"thalia","speed":1,"autoRead":false,"voices":[],"languages":[{"value":"auto","label":"Automatic"}],"providers":[\#(rows.joined(separator: ","))],"keys":\#(keys),"ready":{"stt":{"provider":"groq","ok":true,"state":"ready"},"tts":{"provider":"browser","ok":true,"state":"ready"},"call":{"provider":"call-auto","ok":true,"state":"ready"}},"limits":{"maxRecordingSeconds":90,"maxSpeakChars":1800},"cap":{"spentMicros":0,"state":"ok"}}"#)
  }

  static func savedKey(_ name: String, _ last4: String) -> String { #"{"\#(name)":{"connected":true,"readable":true,"last4":"\#(last4)"}}"# }

  static func held(by store: some Any) -> String {
    Mirror(reflecting: store).children.filter { !["account", "_account"].contains($0.label ?? "") && !($0.value is ServiceAccount) && !"\(type(of: $0.value))".hasPrefix("ServicePage<") }
      .map { words($0.value) }.joined(separator: "\n")
  }

  static func words(_ value: some Any) -> String {
    var text = String(reflecting: value)
    dump(value, to: &text, maxDepth: 12)
    return text
  }
}
