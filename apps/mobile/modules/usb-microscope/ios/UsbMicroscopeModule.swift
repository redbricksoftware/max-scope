import AVFoundation
import ExpoModulesCore
import UIKit

public final class UsbMicroscopeModule: Module {
  private var observers: [NSObjectProtocol] = []

  public func definition() -> ModuleDefinition {
    Name("UsbMicroscope")

    Events("onDevicesChanged")

    OnStartObserving {
      self.startObservingDevices()
    }

    OnStopObserving {
      self.stopObservingDevices()
    }

    OnDestroy {
      self.stopObservingDevices()
    }

    AsyncFunction("isUsbUvcSupported") { () -> Bool in
      return self.isExternalCameraSupported()
    }

    AsyncFunction("listUsbDevices") { () -> [[String: Any]] in
      return self.discoverExternalDevices()
    }

    AsyncFunction("requestPermission") { (deviceId: String, promise: Promise) in
      guard self.isExternalCameraSupported(), !deviceId.isEmpty else {
        promise.resolve(false)
        return
      }

      switch AVCaptureDevice.authorizationStatus(for: .video) {
      case .authorized:
        let exists = self.discoverExternalDevices().contains { ($0["id"] as? String) == deviceId }
        promise.resolve(exists)
      case .notDetermined:
        AVCaptureDevice.requestAccess(for: .video) { granted in
          guard granted else {
            promise.resolve(false)
            return
          }
          let exists = self.discoverExternalDevices().contains { ($0["id"] as? String) == deviceId }
          promise.resolve(exists)
        }
      case .denied, .restricted:
        promise.resolve(false)
      @unknown default:
        promise.resolve(false)
      }
    }
  }

  private func currentInterfaceIdiom() -> UIUserInterfaceIdiom {
    if Thread.isMainThread {
      return UIDevice.current.userInterfaceIdiom
    }
    return DispatchQueue.main.sync {
      UIDevice.current.userInterfaceIdiom
    }
  }

  private func isExternalCameraSupported() -> Bool {
    guard currentInterfaceIdiom() == .pad else {
      return false
    }
    if #available(iOS 17.0, *) {
      return true
    }
    return false
  }

  private func discoverExternalDevices() -> [[String: Any]] {
    guard isExternalCameraSupported() else {
      return []
    }
    if #available(iOS 17.0, *) {
      let authorized = AVCaptureDevice.authorizationStatus(for: .video) == .authorized
      let session = AVCaptureDevice.DiscoverySession(
        deviceTypes: [.external],
        mediaType: .video,
        position: .unspecified
      )
      return session.devices.map { device in
        [
          "id": device.uniqueID,
          "name": device.localizedName,
          "source": "usb-uvc",
          "hasPermission": authorized
        ]
      }
    }
    return []
  }

  private func startObservingDevices() {
    guard observers.isEmpty, isExternalCameraSupported() else {
      return
    }
    let center = NotificationCenter.default
    let connected = center.addObserver(
      forName: AVCaptureDevice.wasConnectedNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.emitDevicesChanged()
    }
    let disconnected = center.addObserver(
      forName: AVCaptureDevice.wasDisconnectedNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.emitDevicesChanged()
    }
    observers = [connected, disconnected]
  }

  private func stopObservingDevices() {
    let center = NotificationCenter.default
    for observer in observers {
      center.removeObserver(observer)
    }
    observers.removeAll()
  }

  private func emitDevicesChanged() {
    guard isExternalCameraSupported() else {
      return
    }
    sendEvent("onDevicesChanged", [
      "devices": discoverExternalDevices()
    ])
  }
}
