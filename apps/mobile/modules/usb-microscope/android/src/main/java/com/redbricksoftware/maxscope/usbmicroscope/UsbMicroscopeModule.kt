package com.redbricksoftware.maxscope.usbmicroscope

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val USB_CLASS_VIDEO = 0x0E // UsbConstants.USB_CLASS_VIDEO (14)
private const val ACTION_USB_PERMISSION_SUFFIX = ".USB_MICROSCOPE_PERMISSION"
private const val EVENT_DEVICES_CHANGED = "onDevicesChanged"

class UsbMicroscopeModule : Module() {
  private val pendingLock = Any()
  private val pendingPermissions = mutableMapOf<String, MutableList<Promise>>()
  private val receiverLock = Any()
  private var receiverRegistered = false

  private val usbReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val action = intent.action ?: return
      val permissionAction = permissionAction(context)
      val device = intent.usbDeviceExtra()

      when (action) {
        permissionAction -> {
          val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
          if (device != null) {
            resolvePendingPromises(device.deviceName, granted)
          }
          // Only notify listeners on grant; emitting on denial can trigger a refresh loop
          // and attach/detach broadcasts already cover physical device list changes.
          if (granted) {
            emitDevicesChanged()
          }
        }

        UsbManager.ACTION_USB_DEVICE_ATTACHED -> {
          if (device == null || isUvcDevice(device)) {
            emitDevicesChanged()
          }
        }

        UsbManager.ACTION_USB_DEVICE_DETACHED -> {
          if (device != null) {
            resolvePendingPromises(device.deviceName, false)
          }
          emitDevicesChanged()
        }
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("UsbMicroscope")

    Events(EVENT_DEVICES_CHANGED)

    OnCreate {
      registerUsbReceiver()
    }

    OnDestroy {
      unregisterUsbReceiver()
      resolveAllPendingPromises(false)
    }

    AsyncFunction("isUsbUvcSupported") {
      hasUsbHostSupport()
    }

    AsyncFunction("listUsbDevices") {
      listUvcDevices()
    }

    AsyncFunction("requestPermission") { deviceId: String, promise: Promise ->
      val context = appContext.reactContext
      val usbManager = getUsbManager()
      if (context == null || usbManager == null || !hasUsbHostSupport()) {
        promise.resolve(false)
        return@AsyncFunction
      }

      val target = usbManager.deviceList.values.firstOrNull { device ->
        device.deviceName == deviceId && isUvcDevice(device)
      }
      if (target == null) {
        promise.resolve(false)
        return@AsyncFunction
      }

      if (usbManager.hasPermission(target)) {
        promise.resolve(true)
        return@AsyncFunction
      }

      registerUsbReceiver()
      synchronized(pendingLock) {
        val list = pendingPermissions.getOrPut(target.deviceName) { mutableListOf() }
        list.add(promise)
      }

      try {
        val permissionIntent = Intent(permissionAction(context)).apply {
          setPackage(context.packageName)
        }
        // Android 12+ requires mutability so UsbManager can populate EXTRA_DEVICE and
        // EXTRA_PERMISSION_GRANTED; Android 14+ forbids mutable PendingIntents with implicit intents,
        // so the intent above is explicitly scoped to this app's package.
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        } else {
          PendingIntent.FLAG_UPDATE_CURRENT
        }
        val pendingIntent = PendingIntent.getBroadcast(context, target.deviceId, permissionIntent, flags)
        usbManager.requestPermission(target, pendingIntent)
      } catch (_: Exception) {
        if (removePendingPromise(target.deviceName, promise)) {
          promise.resolve(false)
        }
      }
    }
  }

  private fun permissionAction(context: Context): String {
    return "${context.packageName}$ACTION_USB_PERMISSION_SUFFIX"
  }

  private fun getUsbManager(): UsbManager? {
    val context = appContext.reactContext ?: return null
    return context.getSystemService(Context.USB_SERVICE) as? UsbManager
  }

  private fun hasUsbHostSupport(): Boolean {
    val context = appContext.reactContext ?: return false
    return context.packageManager.hasSystemFeature(PackageManager.FEATURE_USB_HOST) &&
      getUsbManager() != null
  }

  private fun isUvcDevice(device: UsbDevice): Boolean {
    if (device.deviceClass == USB_CLASS_VIDEO || device.deviceClass == UsbConstants.USB_CLASS_VIDEO) {
      return true
    }
    for (index in 0 until device.interfaceCount) {
      val ifaceClass = device.getInterface(index).interfaceClass
      if (ifaceClass == USB_CLASS_VIDEO || ifaceClass == UsbConstants.USB_CLASS_VIDEO) {
        return true
      }
    }
    return false
  }

  private fun listUvcDevices(): List<Map<String, Any>> {
    val usbManager = getUsbManager() ?: return emptyList()
    if (!hasUsbHostSupport()) {
      return emptyList()
    }
    return usbManager.deviceList.values
      .filter { isUvcDevice(it) }
      .map { device ->
        val fallbackName = "USB Microscope (${device.vendorId.toString(16).padStart(4, '0')}:${device.productId.toString(16).padStart(4, '0')})"
        val displayName = device.productName?.takeIf { it.isNotBlank() }
          ?: device.manufacturerName?.takeIf { it.isNotBlank() }
          ?: fallbackName

        mapOf(
          "id" to device.deviceName,
          "name" to displayName,
          "source" to "usb-uvc",
          "vendorId" to device.vendorId,
          "productId" to device.productId,
          "hasPermission" to usbManager.hasPermission(device)
        )
      }
  }

  private fun registerUsbReceiver() {
    synchronized(receiverLock) {
      val context = appContext.reactContext ?: return
      if (receiverRegistered) {
        return
      }
      val filter = IntentFilter().apply {
        addAction(permissionAction(context))
        addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
        addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        @Suppress("DEPRECATION")
        context.registerReceiver(usbReceiver, filter)
      }
      receiverRegistered = true
    }
  }

  private fun unregisterUsbReceiver() {
    synchronized(receiverLock) {
      if (!receiverRegistered) {
        return
      }
      val context = appContext.reactContext
      if (context != null) {
        try {
          context.unregisterReceiver(usbReceiver)
        } catch (_: IllegalArgumentException) {
          // Receiver may already be unregistered by the system.
        }
      }
      receiverRegistered = false
    }
  }

  private fun emitDevicesChanged() {
    sendEvent(
      EVENT_DEVICES_CHANGED,
      mapOf("devices" to listUvcDevices())
    )
  }

  private fun removePendingPromise(deviceId: String, promise: Promise): Boolean {
    return synchronized(pendingLock) {
      val list = pendingPermissions[deviceId] ?: return@synchronized false
      val removed = list.remove(promise)
      if (list.isEmpty()) {
        pendingPermissions.remove(deviceId)
      }
      removed
    }
  }

  private fun resolvePendingPromises(deviceId: String, granted: Boolean) {
    val promises = synchronized(pendingLock) {
      pendingPermissions.remove(deviceId)
    } ?: return
    for (promise in promises) {
      promise.resolve(granted)
    }
  }

  private fun resolveAllPendingPromises(granted: Boolean) {
    val allPromises = synchronized(pendingLock) {
      val snapshot = pendingPermissions.values.flatten()
      pendingPermissions.clear()
      snapshot
    }
    for (promise in allPromises) {
      promise.resolve(granted)
    }
  }

  private fun Intent.usbDeviceExtra(): UsbDevice? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
    } else {
      @Suppress("DEPRECATION")
      getParcelableExtra(UsbManager.EXTRA_DEVICE)
    }
  }
}
