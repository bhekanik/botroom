#if os(iOS)
import AVFoundation
import BotroomDesign
import SwiftUI
import UIKit

struct ServerQRScannerSheet: View {
  let onScanned: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @State private var status: CameraStatus = .checking

  private enum CameraStatus: Equatable {
    case checking
    case ready
    case denied
    case unavailable
  }

  var body: some View {
    NavigationStack {
      ZStack {
        switch status {
        case .checking:
          ProgressView()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Palette.background)
        case .ready:
          QRCameraPreview { payload in
            Haptics.play(.success)
            onScanned(payload)
            dismiss()
          }
          .ignoresSafeArea()
          scannerOverlay
        case .denied:
          cameraFallback(
            title: Copy.cameraOff,
            detail: "Allow camera access for Botroom in Settings to scan your server’s QR code.",
            showSettings: true
          )
        case .unavailable:
          cameraFallback(
            title: "Camera not available",
            detail: "This device doesn’t have a camera available for scanning. Enter your server address instead.",
            showSettings: false
          )
        }
      }
      .navigationTitle(Copy.scanQRCode)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(Copy.cancel) { dismiss() }
            .accessibilityIdentifier("welcome.qr.cancel")
        }
      }
      .task { await checkCamera() }
    }
  }

  private var scannerOverlay: some View {
    VStack {
      Spacer()
      RoundedRectangle(cornerRadius: 24, style: .continuous)
        .strokeBorder(Color.white.opacity(0.9), lineWidth: 2.5)
        .frame(width: 240, height: 240)
      Text("Point your camera at the QR code in Botroom web Settings → Account.")
        .font(Typography.meta)
        .foregroundStyle(.white)
        .multilineTextAlignment(.center)
        .padding(.horizontal, 24)
        .padding(.vertical, 12)
        .background(.black.opacity(0.65), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .padding(.top, 24)
        .padding(.horizontal, 24)
      Spacer()
    }
    .allowsHitTesting(false)
  }

  private func cameraFallback(title: String, detail: String, showSettings: Bool) -> some View {
    VStack(spacing: 14) {
      Image(systemName: "qrcode.viewfinder")
        .font(.system(size: 42))
        .foregroundStyle(Palette.muted)
      Text(title)
        .font(Typography.name)
        .multilineTextAlignment(.center)
      Text(detail)
        .font(Typography.body)
        .foregroundStyle(Palette.muted)
        .multilineTextAlignment(.center)
      if showSettings, let url = URL(string: UIApplication.openSettingsURLString) {
        Button(Copy.openSettings) { openURL(url) }
          .buttonStyle(.borderedProminent)
          .tint(Palette.primary)
          .padding(.top, 6)
      }
    }
    .padding(32)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Palette.background)
  }

  private func checkCamera() async {
    guard AVCaptureDevice.default(for: .video) != nil else {
      status = .unavailable
      return
    }
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized:
      status = .ready
    case .notDetermined:
      let granted = await AVCaptureDevice.requestAccess(for: .video)
      status = granted ? .ready : .denied
    case .denied, .restricted:
      status = .denied
    @unknown default:
      status = .unavailable
    }
  }
}

private struct QRCameraPreview: UIViewControllerRepresentable {
  let onScanned: (String) -> Void

  func makeUIViewController(context: Context) -> QRScannerController {
    QRScannerController(onScanned: onScanned)
  }

  func updateUIViewController(_ uiViewController: QRScannerController, context: Context) {}
}

private final class QRSessionBox: @unchecked Sendable {
  let session = AVCaptureSession()
  let queue = DispatchQueue(label: "xyz.planetaryescape.botroom.qr")

  nonisolated func configure(delegate: any AVCaptureMetadataOutputObjectsDelegate) {
    queue.async { [self] in
      session.beginConfiguration()
      if let device = AVCaptureDevice.default(for: .video),
         let input = try? AVCaptureDeviceInput(device: device),
         session.canAddInput(input) {
        session.addInput(input)
        let output = AVCaptureMetadataOutput()
        if session.canAddOutput(output) {
          session.addOutput(output)
          output.setMetadataObjectsDelegate(delegate, queue: queue)
          output.metadataObjectTypes = [.qr]
        }
      }
      session.commitConfiguration()
    }
  }

  nonisolated func start() {
    queue.async { [self] in
      if !session.isRunning { session.startRunning() }
    }
  }

  nonisolated func stop() {
    queue.async { [self] in
      if session.isRunning { session.stopRunning() }
    }
  }
}

private final class QRScannerController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
  private let onScanned: (String) -> Void
  private let box = QRSessionBox()
  private var previewLayer: AVCaptureVideoPreviewLayer?
  private var didScan = false

  init(onScanned: @escaping (String) -> Void) {
    self.onScanned = onScanned
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black
    let layer = AVCaptureVideoPreviewLayer(session: box.session)
    layer.videoGravity = .resizeAspectFill
    layer.frame = view.bounds
    view.layer.addSublayer(layer)
    previewLayer = layer
    box.configure(delegate: self)
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    previewLayer?.frame = view.bounds
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    box.start()
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    box.stop()
  }

  nonisolated func metadataOutput(
    _ output: AVCaptureMetadataOutput,
    didOutput metadataObjects: [AVMetadataObject],
    from connection: AVCaptureConnection
  ) {
    guard let code = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
          let value = code.stringValue,
          !value.isEmpty else { return }
    Task { @MainActor [weak self] in
      guard let self, !self.didScan else { return }
      self.didScan = true
      self.box.stop()
      self.onScanned(value)
    }
  }
}
#endif
