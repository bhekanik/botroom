#if DEBUG
import BotroomCore
import BotroomFaces
import Darwin
import os
import SwiftUI

struct FaceBenchView: View {
  static let requested = ProcessInfo.processInfo.arguments.contains("-faceBench")
  static let faces = 30
  static let seconds = 20.0

  @State private var live = true
  @State private var results: [String] = []

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      LazyVGrid(columns: Array(repeating: GridItem(.fixed(FaceSize.roster + 8)), count: 6), spacing: 8) {
        ForEach(0..<Self.faces, id: \.self) { index in
          let id = "bench-\(index)"
          let spec = FaceSeed.face(for: id)
          if live {
            BotFace(spec: spec, size: FaceSize.roster, activity: ActivityState.allCases[index % ActivityState.allCases.count], seed: id)
          } else {
            BotFace(spec: spec, size: FaceSize.roster)
          }
        }
      }
      ForEach(results, id: \.self) { Text($0).font(.caption.monospaced()) }
    }
    .padding()
    .accessibilityIdentifier("faceBench")
    .task {
      for mode in [true, false] {
        live = mode
        let start = Self.mainThreadCPU()
        try? await Task.sleep(for: .seconds(Self.seconds))
        let msPerSecond = (Self.mainThreadCPU() - start) * 1000 / Self.seconds
        let line = String(format: "S504 %@: %d faces at %.0f pt, main thread %.1f ms/s (%.1f%%)", mode ? "live" : "still", Self.faces, FaceSize.roster, msPerSecond, msPerSecond / 10)
        BotroomLog.diagnostics.info("\(line, privacy: .public)")
        results.append(line)
      }
    }
  }

  static func mainThreadCPU() -> Double {
    var info = thread_basic_info()
    var count = mach_msg_type_number_t(MemoryLayout<thread_basic_info_data_t>.size / MemoryLayout<integer_t>.size)
    let thread = mach_thread_self()
    defer { mach_port_deallocate(mach_task_self_, thread) }
    let result = withUnsafeMutablePointer(to: &info) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { thread_info(thread, thread_flavor_t(THREAD_BASIC_INFO), $0, &count) }
    }
    guard result == KERN_SUCCESS else { return 0 }
    let user = Double(info.user_time.seconds) + Double(info.user_time.microseconds) / 1_000_000
    let system = Double(info.system_time.seconds) + Double(info.system_time.microseconds) / 1_000_000
    return user + system
  }
}
#endif
