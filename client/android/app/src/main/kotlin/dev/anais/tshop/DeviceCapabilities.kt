package dev.anais.tshop

import android.app.ActivityManager
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.display.DisplayManager
import android.os.Build
import android.view.Display
import java.util.Locale

/** Capability tag for utilities built specifically for the AYN Thor. */
const val CAPABILITY_AYN_THOR = "ayn-thor"

/** Capability tag for utilities built specifically for Retroid Pocket handhelds. */
const val CAPABILITY_RETROID_POCKET = "retroid-pocket"

/** Capability tag for apps that require more than one screen. */
const val CAPABILITY_DUAL_SCREEN = "dual-screen"

/** Capability tag for apps that require a camera. */
const val CAPABILITY_CAMERA = "camera"

/** Capability tag for apps that require more than 4 GB of RAM. */
const val CAPABILITY_HIGH_RAM = "high-ram"

/** Capability tag for apps that require a touchscreen. */
const val CAPABILITY_TOUCHSCREEN = "touchscreen"

/**
 * Devices marketed with 4 GB RAM report <= 4 GiB via [ActivityManager.MemoryInfo.totalMem],
 * while 6 GB+ devices report well above 4 GiB.
 */
internal const val HIGH_RAM_THRESHOLD_BYTES = 4L * 1024L * 1024L * 1024L

private val TOKEN_SPLIT_REGEX = Regex("[^a-z0-9]+")
private val RETROID_MODEL_PREFIXES = setOf("rpmini", "rpflip", "rpclassic", "rpduo")

/** Raw hardware and build properties used to compute met capability tags. */
internal data class DeviceCapabilitySignals(
    val manufacturer: String,
    val brand: String,
    val model: String,
    val device: String,
    val product: String,
    val totalRamBytes: Long,
    val nonPrivateDisplayCount: Int,
    val hasCamera: Boolean,
    val hasTouchscreen: Boolean,
)

/**
 * Detects hardware and device capability tags supported by the current Android host.
 */
object DeviceCapabilities {
    /**
     * Evaluates the active Android device and returns the sorted list of met
     * capability tags for the `dev.anais.tshop/app_services` channel.
     */
    fun detect(context: Context): List<String> {
        val signals = collectSignals(context)
        return evaluate(signals)
    }

    internal fun evaluate(signals: DeviceCapabilitySignals): List<String> {
        val capabilities = LinkedHashSet<String>()

        val isAynThor = matchesAynThor(signals)
        if (isAynThor) {
            capabilities.add(CAPABILITY_AYN_THOR)
        }
        if (matchesRetroidPocket(signals)) {
            capabilities.add(CAPABILITY_RETROID_POCKET)
        }
        if (isAynThor || signals.nonPrivateDisplayCount >= 2) {
            capabilities.add(CAPABILITY_DUAL_SCREEN)
        }
        if (signals.hasCamera) {
            capabilities.add(CAPABILITY_CAMERA)
        }
        if (signals.totalRamBytes > HIGH_RAM_THRESHOLD_BYTES) {
            capabilities.add(CAPABILITY_HIGH_RAM)
        }
        if (signals.hasTouchscreen) {
            capabilities.add(CAPABILITY_TOUCHSCREEN)
        }

        return capabilities.sorted()
    }

    private fun collectSignals(context: Context): DeviceCapabilitySignals {
        val pm = context.packageManager
        val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val totalRamBytes = if (activityManager != null) {
            val memInfo = ActivityManager.MemoryInfo()
            activityManager.getMemoryInfo(memInfo)
            memInfo.totalMem
        } else {
            0L
        }

        val displayManager = context.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager
        val nonPrivateDisplayCount = displayManager
            ?.displays
            ?.count { display -> (display.flags and Display.FLAG_PRIVATE) == 0 }
            ?: 1

        val hasCamera = pm.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
        val hasTouchscreen = pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)

        return DeviceCapabilitySignals(
            manufacturer = Build.MANUFACTURER.orEmpty(),
            brand = Build.BRAND.orEmpty(),
            model = Build.MODEL.orEmpty(),
            device = Build.DEVICE.orEmpty(),
            product = Build.PRODUCT.orEmpty(),
            totalRamBytes = totalRamBytes,
            nonPrivateDisplayCount = nonPrivateDisplayCount,
            hasCamera = hasCamera,
            hasTouchscreen = hasTouchscreen,
        )
    }
}

private fun matchesAynThor(signals: DeviceCapabilitySignals): Boolean {
    val combined = combinedText(signals)
    if (combined.contains("ayn thor") || combined.contains("aynthor")) {
        return true
    }
    val vendorTokens = vendorTokens(signals)
    val modelTokens = modelTokens(signals)
    val isAynVendor = "ayn" in vendorTokens || "moorechip" in vendorTokens
    return isAynVendor && "thor" in modelTokens
}

private fun matchesRetroidPocket(signals: DeviceCapabilitySignals): Boolean {
    val combined = combinedText(signals)
    if (combined.contains("retroid")) {
        return true
    }
    val vendorTokens = vendorTokens(signals)
    if ("moorechip" !in vendorTokens) {
        return false
    }
    return modelTokens(signals).any(::isRetroidModelToken)
}

private fun isRetroidModelToken(token: String): Boolean {
    if (token in RETROID_MODEL_PREFIXES) {
        return true
    }
    return token.startsWith("rp") && token.length >= 3 && token[2].isDigit()
}

private fun combinedText(signals: DeviceCapabilitySignals): String =
    listOf(
        signals.manufacturer,
        signals.brand,
        signals.model,
        signals.device,
        signals.product,
    ).joinToString(" ").lowercase(Locale.ROOT)

private fun vendorTokens(signals: DeviceCapabilitySignals): Set<String> =
    tokenize(signals.manufacturer) + tokenize(signals.brand)

private fun modelTokens(signals: DeviceCapabilitySignals): Set<String> =
    tokenize(signals.model) + tokenize(signals.device) + tokenize(signals.product)

private fun tokenize(value: String): Set<String> =
    value
        .lowercase(Locale.ROOT)
        .split(TOKEN_SPLIT_REGEX)
        .filter { it.isNotEmpty() }
        .toSet()
