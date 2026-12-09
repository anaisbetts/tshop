package dev.anais.tshop

import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

private const val TAG = "MainActivity"
private const val APP_SERVICES_CHANNEL = "dev.anais.tshop/app_services"
private const val INSTALL_EVENTS_CHANNEL = "dev.anais.tshop/install_events"
private const val GAMEPAD_HAT_CHANNEL = "dev.anais.tshop/gamepad_hat"
private const val CONTROLLER_LAYOUT_CHANNEL = "dev.anais.tshop/controller_layout"
private const val HAT_AXIS_THRESHOLD = 0.5f
private const val IO_THREAD_COUNT = 2

/**
 * Flutter host activity wiring Android package services, install lifecycle events,
 * controller layout detection, and gamepad `AXIS_HAT_X/Y` d-pad input into Dart.
 */
class MainActivity : FlutterActivity() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor: ExecutorService = Executors.newFixedThreadPool(IO_THREAD_COUNT)
    private lateinit var controllerLayoutMonitor: ControllerLayoutMonitor

    @Volatile
    private var installEventSink: EventChannel.EventSink? = null

    @Volatile
    private var gamepadHatSink: EventChannel.EventSink? = null

    @Volatile
    private var controllerLayoutSink: EventChannel.EventSink? = null

    private var lastHatX: Int = 0
    private var lastHatY: Int = 0
    private var lastAnalogActive: Boolean = false

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        controllerLayoutMonitor = ControllerLayoutMonitor(applicationContext, mainHandler)
        val messenger = flutterEngine.dartExecutor.binaryMessenger

        MethodChannel(messenger, APP_SERVICES_CHANNEL)
            .setMethodCallHandler(::handleMethodCall)

        EventChannel(messenger, INSTALL_EVENTS_CHANNEL)
            .setStreamHandler(
                object : EventChannel.StreamHandler {
                    override fun onListen(
                        arguments: Any?,
                        events: EventChannel.EventSink,
                    ) {
                        installEventSink = events
                    }

                    override fun onCancel(arguments: Any?) {
                        installEventSink = null
                    }
                },
            )

        EventChannel(messenger, GAMEPAD_HAT_CHANNEL)
            .setStreamHandler(
                object : EventChannel.StreamHandler {
                    override fun onListen(
                        arguments: Any?,
                        events: EventChannel.EventSink,
                    ) {
                        lastHatX = 0
                        lastHatY = 0
                        lastAnalogActive = false
                        gamepadHatSink = events
                    }

                    override fun onCancel(arguments: Any?) {
                        gamepadHatSink = null
                    }
                },
            )

        EventChannel(messenger, CONTROLLER_LAYOUT_CHANNEL)
            .setStreamHandler(
                object : EventChannel.StreamHandler {
                    override fun onListen(
                        arguments: Any?,
                        events: EventChannel.EventSink,
                    ) {
                        controllerLayoutSink = events
                        controllerLayoutMonitor.start(::emitControllerLayout)
                    }

                    override fun onCancel(arguments: Any?) {
                        controllerLayoutMonitor.stop()
                        controllerLayoutSink = null
                    }
                },
            )

        PackageInstallerBridge.setEventListener(::emitInstallEvent)
    }

    override fun onResume() {
        super.onResume()
        if (::controllerLayoutMonitor.isInitialized) {
            controllerLayoutMonitor.refresh()
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (::controllerLayoutMonitor.isInitialized && isGamepadKeySource(event)) {
            controllerLayoutMonitor.recordActiveGamepad(event.deviceId)
        }
        return super.dispatchKeyEvent(event)
    }

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        if (isGamepadMotionSource(event)) {
            if (::controllerLayoutMonitor.isInitialized) {
                controllerLayoutMonitor.recordActiveGamepad(event.deviceId)
            }
            val hatX = quantizeHatAxis(event.getAxisValue(MotionEvent.AXIS_HAT_X))
            val hatY = quantizeHatAxis(event.getAxisValue(MotionEvent.AXIS_HAT_Y))
            val hatChanged = hatX != lastHatX || hatY != lastHatY
            if (hatChanged) {
                lastHatX = hatX
                lastHatY = hatY
                emitGamepadHatEvent(hatX, hatY)
            }
            val hatActive = hatX != 0 || hatY != 0
            val analogActive = hasAnalogStickInput(event)
            val analogChanged = analogActive != lastAnalogActive
            lastAnalogActive = analogActive
            if (gamepadHatSink != null && (hatChanged || hatActive) && !analogActive && !analogChanged) {
                return true
            }
        }
        return super.dispatchGenericMotionEvent(event)
    }

    override fun onDestroy() {
        PackageInstallerBridge.setEventListener(null)
        if (::controllerLayoutMonitor.isInitialized) {
            controllerLayoutMonitor.stop()
        }
        installEventSink = null
        gamepadHatSink = null
        controllerLayoutSink = null
        ioExecutor.shutdown()
        super.onDestroy()
    }

    private fun handleMethodCall(
        call: MethodCall,
        result: MethodChannel.Result,
    ) {
        when (call.method) {
            "deviceInfo" -> {
                handleDeviceInfo(result)
            }

            "scanInstalled" -> {
                handleScanInstalled(result)
            }

            "metCapabilities" -> {
                handleMetCapabilities(result)
            }

            "controllerLayout" -> {
                handleControllerLayout(result)
            }

            "canRequestPackageInstalls" -> {
                result.success(PackageScanner.canRequestPackageInstalls(applicationContext))
            }

            "openInstallPermissionSettings" -> {
                handleOpenInstallPermissionSettings(result)
            }

            "installApkFile" -> {
                handleInstallApkFile(call, result)
            }

            "launchPendingConfirmation" -> {
                handleLaunchPendingConfirmation(call, result)
            }

            "cancelPendingConfirmation" -> {
                handleCancelPendingConfirmation(call, result)
            }

            "openInstalled" -> {
                handleOpenInstalled(call, result)
            }

            "uninstallPackage" -> {
                handleUninstallPackage(call, result)
            }

            "configureCrashReporter" -> {
                handleConfigureCrashReporter(call, result)
            }

            "captureLogcat" -> {
                handleCaptureLogcat(result)
            }

            "readPendingCrashReport" -> {
                handleReadPendingCrashReport(result)
            }

            "clearPendingCrashReport" -> {
                handleClearPendingCrashReport(result)
            }

            "exitApp" -> {
                handleExitApp(result)
            }

            else -> {
                result.notImplemented()
            }
        }
    }

    private fun handleDeviceInfo(result: MethodChannel.Result) {
        ioExecutor.execute {
            try {
                val hasPService = PServiceBridge.isAvailable()
                val info = PackageScanner.deviceInfo(applicationContext, hasPService)
                postSuccess(result, info)
            } catch (t: Throwable) {
                postError(result, "DEVICE_INFO_FAILED", t.message ?: "Failed to read device info")
            }
        }
    }

    private fun handleScanInstalled(result: MethodChannel.Result) {
        ioExecutor.execute {
            try {
                val packages = PackageScanner.scanInstalled(applicationContext)
                postSuccess(result, packages)
            } catch (t: Throwable) {
                postError(result, "SCAN_FAILED", t.message ?: "Failed to scan installed packages")
            }
        }
    }

    private fun handleMetCapabilities(result: MethodChannel.Result) {
        ioExecutor.execute {
            try {
                val capabilities = DeviceCapabilities.detect(applicationContext)
                postSuccess(result, capabilities)
            } catch (t: Throwable) {
                postError(
                    result,
                    "CAPABILITIES_FAILED",
                    t.message ?: "Failed to detect device capabilities",
                )
            }
        }
    }

    private fun handleControllerLayout(result: MethodChannel.Result) {
        try {
            result.success(controllerLayoutMonitor.currentSnapshot().toChannelMap())
        } catch (t: Throwable) {
            result.error(
                "CONTROLLER_LAYOUT_FAILED",
                t.message ?: "Failed to read controller layout",
                null,
            )
        }
    }

    private fun handleOpenInstallPermissionSettings(result: MethodChannel.Result) {
        try {
            PackageScanner.openInstallPermissionSettings(this)
            result.success(null)
        } catch (t: Throwable) {
            result.error(
                "OPEN_SETTINGS_FAILED",
                t.message ?: "Could not open install unknown apps settings",
                null,
            )
        }
    }

    private fun handleInstallApkFile(
        call: MethodCall,
        result: MethodChannel.Result,
    ) {
        val packageName = call.argument<String>("packageName")?.trim().orEmpty()
        val filePath = call.argument<String>("filePath")?.trim().orEmpty()
        if (packageName.isEmpty() || filePath.isEmpty()) {
            result.error(
                "INVALID_ARGS",
                "installApkFile requires non-empty packageName and filePath",
                null,
            )
            return
        }

        ioExecutor.execute {
            val apkFile = File(filePath)
            if (!apkFile.exists() || !apkFile.isFile) {
                postError(result, "FILE_NOT_FOUND", "APK file not found: $filePath")
                return@execute
            }

            if (PServiceBridge.isAvailable()) {
                val pserviceResult = PServiceBridge.installApk(applicationContext, apkFile)
                if (pserviceResult.isSuccess) {
                    emitInstallEvent(
                        mapOf(
                            "type" to "succeeded",
                            "packageName" to packageName,
                            "sessionId" to 0,
                        ),
                    )
                    postSuccess(result, null)
                    return@execute
                }
                val failureDetail = pserviceResult.exceptionOrNull()?.message
                if (InstallFailureClassifier.isDefinitivePmInstallFailure(failureDetail)) {
                    val classified = InstallFailureClassifier.classifyPmInstallFailure(
                        detail = failureDetail,
                        packageName = packageName,
                    )
                    Log.w(
                        TAG,
                        "PServiceBridge pm install rejected $packageName (${classified.reason}): $failureDetail",
                    )
                    emitInstallEvent(
                        mapOf(
                            "type" to "failed",
                            "packageName" to packageName,
                            "sessionId" to 0,
                            "reason" to classified.reason,
                            "message" to classified.userMessage,
                            "aborted" to classified.aborted,
                        ),
                    )
                    postSuccess(result, null)
                    return@execute
                }
                Log.w(
                    TAG,
                    "PServiceBridge install failed for $packageName; falling back to PackageInstaller",
                    pserviceResult.exceptionOrNull(),
                )
            }

            try {
                PackageInstallerBridge.startInstall(applicationContext, packageName, apkFile)
                postSuccess(result, null)
            } catch (t: Throwable) {
                postError(
                    result,
                    "INSTALL_FAILED",
                    t.message ?: "Failed to start PackageInstaller session",
                )
            }
        }
    }

    private fun handleLaunchPendingConfirmation(
        call: MethodCall,
        result: MethodChannel.Result,
    ) {
        val packageName = call.argument<String>("packageName")?.trim().orEmpty()
        if (packageName.isEmpty()) {
            result.error("INVALID_ARGS", "launchPendingConfirmation requires packageName", null)
            return
        }
        result.success(PackageInstallerBridge.launchPendingConfirmation(this, packageName))
    }

    private fun handleCancelPendingConfirmation(
        call: MethodCall,
        result: MethodChannel.Result,
    ) {
        val packageName = call.argument<String>("packageName")?.trim().orEmpty()
        if (packageName.isEmpty()) {
            result.error("INVALID_ARGS", "cancelPendingConfirmation requires packageName", null)
            return
        }
        PackageInstallerBridge.cancelPendingConfirmation(applicationContext, packageName)
        result.success(null)
    }

    private fun handleOpenInstalled(
        call: MethodCall,
        result: MethodChannel.Result,
    ) {
        val packageName = call.argument<String>("packageName")?.trim().orEmpty()
        if (packageName.isEmpty()) {
            result.error("INVALID_ARGS", "openInstalled requires packageName", null)
            return
        }
        try {
            result.success(PackageScanner.openInstalled(this, packageName))
        } catch (t: Throwable) {
            result.error("OPEN_FAILED", t.message ?: "Failed to open $packageName", null)
        }
    }

    private fun handleUninstallPackage(
        call: MethodCall,
        result: MethodChannel.Result,
    ) {
        val packageName = call.argument<String>("packageName")?.trim().orEmpty()
        if (packageName.isEmpty()) {
            result.error("INVALID_ARGS", "uninstallPackage requires packageName", null)
            return
        }
        try {
            PackageScanner.requestUninstall(this, packageName)
            result.success(null)
        } catch (t: Throwable) {
            result.error("UNINSTALL_FAILED", t.message ?: "Failed to uninstall $packageName", null)
        }
    }

    private fun handleConfigureCrashReporter(
        call: MethodCall,
        result: MethodChannel.Result,
    ) {
        val serverBaseUrl = call.argument<String>("serverBaseUrl")?.trim().orEmpty()
        val channel = call.argument<String>("channel")?.trim().orEmpty()
        val userAgent = call.argument<String>("userAgent")?.trim().orEmpty()
        if (serverBaseUrl.isEmpty()) {
            result.error("INVALID_ARGS", "configureCrashReporter requires serverBaseUrl", null)
            return
        }
        try {
            CrashReporterBridge.configure(
                context = applicationContext,
                serverBaseUrl = serverBaseUrl,
                channel = channel,
                userAgent = userAgent,
            )
            result.success(null)
        } catch (t: Throwable) {
            result.error(
                "CRASH_CONFIG_FAILED",
                t.message ?: "Failed to configure crash reporter",
                null,
            )
        }
    }

    private fun handleCaptureLogcat(result: MethodChannel.Result) {
        ioExecutor.execute {
            try {
                val capture = CrashReporterBridge.captureLogcat(applicationContext)
                postSuccess(
                    result,
                    mapOf(
                        "output" to capture.output,
                        "source" to capture.source,
                    ),
                )
            } catch (t: Throwable) {
                postError(
                    result,
                    "LOGCAT_CAPTURE_FAILED",
                    t.message ?: "Failed to capture logcat",
                )
            }
        }
    }

    private fun handleReadPendingCrashReport(result: MethodChannel.Result) {
        ioExecutor.execute {
            try {
                val pending = CrashReporterBridge.readPendingCrashReport(applicationContext)
                postSuccess(result, pending)
            } catch (t: Throwable) {
                postError(
                    result,
                    "READ_PENDING_CRASH_FAILED",
                    t.message ?: "Failed to read pending crash report",
                )
            }
        }
    }

    private fun handleClearPendingCrashReport(result: MethodChannel.Result) {
        ioExecutor.execute {
            try {
                CrashReporterBridge.clearPendingCrashReport(applicationContext)
                postSuccess(result, null)
            } catch (t: Throwable) {
                postError(
                    result,
                    "CLEAR_PENDING_CRASH_FAILED",
                    t.message ?: "Failed to clear pending crash report",
                )
            }
        }
    }

    private fun handleExitApp(result: MethodChannel.Result) {
        result.success(null)
        finishAndRemoveTask()
    }

    private fun emitInstallEvent(event: Map<String, Any?>) {
        mainHandler.post {
            installEventSink?.success(event)
        }
    }

    private fun emitGamepadHatEvent(
        x: Int,
        y: Int,
    ) {
        val payload = mapOf("x" to x, "y" to y)
        if (Looper.myLooper() == Looper.getMainLooper()) {
            gamepadHatSink?.success(payload)
        } else {
            mainHandler.post {
                gamepadHatSink?.success(payload)
            }
        }
    }

    private fun emitControllerLayout(snapshot: ControllerLayoutSnapshot) {
        val payload = snapshot.toChannelMap()
        if (Looper.myLooper() == Looper.getMainLooper()) {
            controllerLayoutSink?.success(payload)
        } else {
            mainHandler.post {
                controllerLayoutSink?.success(payload)
            }
        }
    }

    private fun postSuccess(
        result: MethodChannel.Result,
        value: Any?,
    ) {
        mainHandler.post {
            result.success(value)
        }
    }

    private fun postError(
        result: MethodChannel.Result,
        code: String,
        message: String,
    ) {
        mainHandler.post {
            result.error(code, message, null)
        }
    }
}

private fun isGamepadKeySource(event: KeyEvent): Boolean =
    event.isFromSource(InputDevice.SOURCE_GAMEPAD) ||
        event.isFromSource(InputDevice.SOURCE_JOYSTICK)

private fun isGamepadMotionSource(event: MotionEvent): Boolean =
    event.isFromSource(InputDevice.SOURCE_JOYSTICK) ||
        event.isFromSource(InputDevice.SOURCE_DPAD)

private fun hasAnalogStickInput(event: MotionEvent): Boolean =
    quantizeHatAxis(event.getAxisValue(MotionEvent.AXIS_X)) != 0 ||
        quantizeHatAxis(event.getAxisValue(MotionEvent.AXIS_Y)) != 0

private fun quantizeHatAxis(value: Float): Int =
    when {
        value <= -HAT_AXIS_THRESHOLD -> -1
        value >= HAT_AXIS_THRESHOLD -> 1
        else -> 0
    }
