import Foundation
import SwiftUI
#if canImport(UIKit)
import CoreHaptics
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

public enum HapticsPreference {
  public static let storageKey = "appearance.haptics"
}

public struct HapticStep: Equatable, Sendable {
  public let time: Double
  public let intensity: Float
  public let sharpness: Float
  public let duration: Double

  public init(time: Double = 0, intensity: Float, sharpness: Float, duration: Double = 0) {
    self.time = time
    self.intensity = intensity
    self.sharpness = sharpness
    self.duration = duration
  }

  public var isContinuous: Bool { duration > 0 }
}

public struct HapticPattern: Equatable, Sendable {
  public let steps: [HapticStep]

  public init(_ steps: [HapticStep]) {
    self.steps = steps
  }
}

public enum Haptics {
  public enum Kind: Sendable, Hashable, CaseIterable {
    case tap
    case soft
    case selection
    case send
    case stop
    case approve
    case arrival
    case decisionArrived
    case detent
    case reaction
    case copy
    case impact
    case success
    case warning
    case error
  }

  public static var performer: ((Kind) -> Void)?
  public static var enabledProvider: () -> Bool = {
    UserDefaults.standard.object(forKey: HapticsPreference.storageKey) as? Bool ?? true
  }

  public static var isEnabled: Bool { enabledProvider() }

  public static func pattern(for kind: Kind) -> HapticPattern {
    switch kind {
    case .tap:
      HapticPattern([HapticStep(time: 0, intensity: 0.56, sharpness: 0.62)])
    case .soft:
      HapticPattern([HapticStep(time: 0, intensity: 0.42, sharpness: 0.26)])
    case .selection:
      HapticPattern([HapticStep(time: 0, intensity: 0.44, sharpness: 0.88)])
    case .detent:
      HapticPattern([HapticStep(time: 0, intensity: 0.78, sharpness: 0.94)])
    case .send:
      HapticPattern([
        HapticStep(time: 0, intensity: 0.86, sharpness: 0.68),
        HapticStep(time: 0.048, intensity: 0.36, sharpness: 0.32),
      ])
    case .stop:
      HapticPattern([
        HapticStep(time: 0, intensity: 0.95, sharpness: 0.36),
        HapticStep(time: 0.015, intensity: 0.44, sharpness: 0.22, duration: 0.055),
      ])
    case .approve:
      HapticPattern([
        HapticStep(time: 0, intensity: 0.66, sharpness: 0.52),
        HapticStep(time: 0.085, intensity: 0.9, sharpness: 0.78),
      ])
    case .arrival:
      HapticPattern([
        HapticStep(time: 0, intensity: 0.46, sharpness: 0.28),
        HapticStep(time: 0.11, intensity: 0.66, sharpness: 0.48),
      ])
    case .decisionArrived:
      HapticPattern([
        HapticStep(time: 0, intensity: 0.72, sharpness: 0.42),
        HapticStep(time: 0.14, intensity: 0.78, sharpness: 0.46),
      ])
    case .reaction:
      HapticPattern([
        HapticStep(time: 0, intensity: 0.62, sharpness: 0.76),
        HapticStep(time: 0.055, intensity: 0.34, sharpness: 0.92),
      ])
    case .copy:
      HapticPattern([
        HapticStep(time: 0, intensity: 0.52, sharpness: 0.82),
        HapticStep(time: 0.05, intensity: 0.72, sharpness: 0.86),
      ])
    case .impact:
      HapticPattern([HapticStep(time: 0, intensity: 0.85, sharpness: 0.5)])
    case .success:
      HapticPattern([
        HapticStep(time: 0, intensity: 0.58, sharpness: 0.55),
        HapticStep(time: 0.09, intensity: 0.82, sharpness: 0.72),
      ])
    case .warning:
      HapticPattern([
        HapticStep(time: 0, intensity: 0.74, sharpness: 0.45),
        HapticStep(time: 0.12, intensity: 0.64, sharpness: 0.38),
      ])
    case .error:
      HapticPattern([
        HapticStep(time: 0, intensity: 0.86, sharpness: 0.52),
        HapticStep(time: 0.072, intensity: 0.74, sharpness: 0.48),
        HapticStep(time: 0.144, intensity: 0.54, sharpness: 0.4),
      ])
    }
  }

  #if canImport(UIKit)
  private static let corePlayer = CoreHapticsPlayer()
  private static let lightImpact = UIImpactFeedbackGenerator(style: .light)
  private static let mediumImpact = UIImpactFeedbackGenerator(style: .medium)
  private static let rigidImpact = UIImpactFeedbackGenerator(style: .rigid)
  private static let softImpact = UIImpactFeedbackGenerator(style: .soft)
  private static let selectionGenerator = UISelectionFeedbackGenerator()
  private static let notificationGenerator = UINotificationFeedbackGenerator()
  #endif

  public static func play(_ kind: Kind) {
    guard isEnabled else { return }
    if let performer {
      performer(kind)
      return
    }
    #if canImport(UIKit)
    if corePlayer.play(pattern(for: kind)) { return }
    playFallback(kind)
    #elseif canImport(AppKit)
    let pattern: NSHapticFeedbackManager.FeedbackPattern = switch kind {
    case .tap, .send, .copy, .approve, .arrival, .success: .generic
    case .soft, .selection, .reaction, .detent: .alignment
    case .stop, .decisionArrived, .impact, .warning, .error: .levelChange
    }
    NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now)
    #endif
  }

  #if canImport(UIKit)
  private static func playFallback(_ kind: Kind) {
    switch kind {
    case .tap, .copy:
      lightImpact.prepare()
      lightImpact.impactOccurred(intensity: 0.72)
    case .soft:
      softImpact.prepare()
      softImpact.impactOccurred(intensity: 0.75)
    case .selection, .reaction:
      selectionGenerator.prepare()
      selectionGenerator.selectionChanged()
    case .detent:
      rigidImpact.prepare()
      rigidImpact.impactOccurred(intensity: 0.82)
    case .send:
      lightImpact.prepare()
      lightImpact.impactOccurred(intensity: 0.9)
    case .stop, .impact, .decisionArrived:
      mediumImpact.prepare()
      mediumImpact.impactOccurred(intensity: 0.88)
    case .approve, .arrival, .success:
      notificationGenerator.prepare()
      notificationGenerator.notificationOccurred(.success)
    case .warning:
      notificationGenerator.prepare()
      notificationGenerator.notificationOccurred(.warning)
    case .error:
      notificationGenerator.prepare()
      notificationGenerator.notificationOccurred(.error)
    }
  }
  #endif
}

#if canImport(UIKit)
private final class CoreHapticsPlayer {
  private var engine: CHHapticEngine?
  private var running = false
  private let supported = CHHapticEngine.capabilitiesForHardware().supportsHaptics

  func play(_ pattern: HapticPattern) -> Bool {
    guard supported, !pattern.steps.isEmpty else { return false }
    guard let engine = readyEngine() else { return false }
    let events = pattern.steps.map { step -> CHHapticEvent in
      let params = [
        CHHapticEventParameter(parameterID: .hapticIntensity, value: step.intensity),
        CHHapticEventParameter(parameterID: .hapticSharpness, value: step.sharpness),
      ]
      if step.isContinuous {
        return CHHapticEvent(eventType: .hapticContinuous, parameters: params, relativeTime: step.time, duration: step.duration)
      }
      return CHHapticEvent(eventType: .hapticTransient, parameters: params, relativeTime: step.time)
    }
    do {
      let haptic = try CHHapticPattern(events: events, parameters: [])
      let player = try engine.makePlayer(with: haptic)
      try player.start(atTime: CHHapticTimeImmediate)
      return true
    } catch {
      running = false
      return false
    }
  }

  private func readyEngine() -> CHHapticEngine? {
    if engine == nil {
      guard let created = try? CHHapticEngine() else { return nil }
      created.playsHapticsOnly = true
      created.isAutoShutdownEnabled = true
      created.stoppedHandler = { [weak self] _ in
        Task { @MainActor in self?.running = false }
      }
      created.resetHandler = { [weak self] in
        Task { @MainActor in self?.running = false }
      }
      engine = created
    }
    guard let engine else { return nil }
    if !running {
      do {
        try engine.start()
        running = true
      } catch {
        running = false
        return nil
      }
    }
    return engine
  }
}
#endif

public extension View {
  func hapticFeedback<T: Equatable>(_ kind: Haptics.Kind, trigger: T) -> some View {
    onChange(of: trigger) { _, _ in Haptics.play(kind) }
  }
}
