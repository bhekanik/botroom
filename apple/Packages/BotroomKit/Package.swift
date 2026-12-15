// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "BotroomKit",
  defaultLocalization: "en",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [
    .library(name: "BotroomCore", targets: ["BotroomCore"]),
    .library(name: "BotroomDesign", targets: ["BotroomDesign"]),
    .library(name: "BotroomFeatures", targets: ["BotroomFeatures"]),
    .library(name: "BotroomFaces", targets: ["BotroomFaces"]),
    .library(name: "BotroomRoom", targets: ["BotroomRoom"]),
    .library(name: "BotroomFaceStills", targets: ["BotroomFaceStills"]),
    .library(name: "BotroomContract", targets: ["BotroomContract"]),
    .executable(name: "BotroomScrollCheck", targets: ["BotroomScrollCheck"]),
  ],
  dependencies: [
    .package(url: "https://github.com/apple/swift-openapi-generator", exact: "1.14.3"),
    .package(url: "https://github.com/apple/swift-openapi-runtime", exact: "1.13.3"),
    .package(url: "https://github.com/apple/swift-openapi-urlsession", exact: "1.4.0"),
    .package(path: "../Textual"),
  ],
  targets: [
    .executableTarget(name: "BotroomScrollCheck", dependencies: ["BotroomFeatures"]),
    .target(name: "BotroomContract",
            dependencies: [.product(name: "OpenAPIRuntime", package: "swift-openapi-runtime"),
                           .product(name: "OpenAPIURLSession", package: "swift-openapi-urlsession")],
            plugins: [.plugin(name: "OpenAPIGenerator", package: "swift-openapi-generator")]),
    .target(name: "BotroomCore", dependencies: ["BotroomContract"], resources: [.copy("PrivacyInfo.xcprivacy")]),
    .target(name: "BotroomDesign", resources: [.process("Resources")],
            swiftSettings: [.defaultIsolation(MainActor.self)]),
    .target(name: "BotroomFaces", resources: [.process("Resources")]),
    .target(name: "BotroomFaceStills"),
    .target(name: "BotroomRoom", dependencies: ["BotroomFaces"]),
    .target(name: "BotroomFeatures", dependencies: ["BotroomCore", "BotroomDesign", "BotroomFaces", "BotroomFaceStills", "BotroomRoom",
                                                   .product(name: "Textual", package: "textual")],
            swiftSettings: [.defaultIsolation(MainActor.self)]),
    .testTarget(name: "BotroomCoreTests", dependencies: ["BotroomCore", "BotroomContract"], resources: [.copy("Fixtures")]),
    .testTarget(name: "BotroomContractTests", dependencies: ["BotroomContract"], resources: [.copy("Fixtures")]),
    .testTarget(name: "BotroomDesignTests", dependencies: ["BotroomDesign"]),
    .testTarget(name: "BotroomFeaturesTests", dependencies: ["BotroomFeatures", "BotroomCore"]),
    .testTarget(name: "BotroomFacesTests", dependencies: ["BotroomFaces"], resources: [.copy("Fixtures")]),
    .testTarget(name: "BotroomFaceStillsTests", dependencies: ["BotroomFaceStills"]),
    .testTarget(name: "BotroomRoomTests", dependencies: ["BotroomRoom", "BotroomFaces"], resources: [.copy("Fixtures")]),
  ]
)
