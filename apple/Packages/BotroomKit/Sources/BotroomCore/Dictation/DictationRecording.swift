import Foundation

public struct DictationClip: Equatable, Sendable {
  public static let type = "audio/mp4"
  public let data: Data
  public let milliseconds: Double
  public init(data: Data, milliseconds: Double) {
    self.data = data
    self.milliseconds = milliseconds
  }
}

public enum MicrophonePermission: Equatable, Sendable { case granted, denied, undetermined }

public enum DictationRecorderFailure: Error, Equatable, Sendable { case denied, noMicrophone, failed, cancelled }

public enum DictationRecorderEnd: Equatable, Sendable { case limit, interrupted, failed }

@MainActor
public protocol DictationRecording: AnyObject {
  var permission: MicrophonePermission { get }
  func start(maxSeconds: Double, onLevel: @escaping @MainActor (Double) -> Void,
             onEnd: @escaping @MainActor (DictationRecorderEnd) -> Void) async throws(DictationRecorderFailure)
  func stop() async throws(DictationRecorderFailure) -> DictationClip
  func cancel()
}
