import Foundation

public enum WindowKind: String, CaseIterable, Sendable {
  case arch, tall, wide, grid
}

public enum CounterKind: String, Sendable {
  case kettle, trolley, sink, bench
}

public enum RoomLook: String, CaseIterable, Sendable {
  case lounge, library, kitchen, studio

  public var name: String {
    switch self {
    case .lounge: "Lounge"
    case .library: "Library"
    case .kitchen: "Kitchen and garden room"
    case .studio: "Studio"
    }
  }

  public var window: WindowKind {
    switch self {
    case .lounge: .arch
    case .library: .tall
    case .kitchen: .wide
    case .studio: .grid
    }
  }

  public var counter: CounterKind {
    switch self {
    case .lounge: .kettle
    case .library: .trolley
    case .kitchen: .sink
    case .studio: .bench
    }
  }

  public static func forDay(_ day: Int) -> RoomLook {
    let count = allCases.count
    return allCases[((day % count) + count) % count]
  }
}
