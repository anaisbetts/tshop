package dev.anais.tshop

import android.app.UiModeManager
import android.content.ContentResolver
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.database.ContentObserver
import android.hardware.input.InputManager
import android.net.Uri
import android.os.Handler
import android.provider.Settings
import android.view.InputDevice

internal const val MOORECHIP_VENDOR_ID = 0x2020
internal const val MOORECHIP_ODIN_PRODUCT_ID = 0x0111
internal const val MOORECHIP_XBOX_PRODUCT_ID = 0x0112
internal const val MOORECHIP_NONE_CONTROLLER_NAME = "None Controller"

internal const val NINTENDO_VENDOR_ID = 0x057E
internal val NINTENDO_SWITCH_PRODUCT_IDS = setOf(
    0x2006, // Joy-Con (L)
    0x2007, // Joy-Con (R)
    0x2009, // Pro Controller
    0x200E, // Charging Grip
)

internal const val SETTING_FLIP_BUTTON_LAYOUT = "flip_button_layout"
internal const val SETTING_NO_CREATE_GAMEPAD = "no_create_gamepad_button_layout"

internal const val GLYPH_MODE_DIRECT = "direct"
internal const val GLYPH_MODE_SWAPPED = "swapped"

internal const val SOURCE_MOORECHIP_XBOX = "moorechip-xbox"
internal const val SOURCE_MOORECHIP_NINTENDO = "moorechip-nintendo"
internal const val SOURCE_EXTERNAL_NINTENDO = "external-nintendo"
internal const val SOURCE_EXTERNAL_STANDARD = "external-standard"
internal const val SOURCE_DEFAULT = "default"

/** Snapshot of a connected Android gamepad device relevant to face-button layout. */
internal data class ConnectedGamepadDevice(
    val id: Int,
    val vendorId: Int,
    val productId: Int,
    val name: String,
)

/** Raw platform signals used to resolve the active face-button glyph mode. */
internal data class ControllerLayoutSignals(
    val flipButtonLayout: Int?,
    val noCreateGamepad: Boolean,
    val connectedGamepads: List<ConnectedGamepadDevice>,
    val lastActiveGamepadDeviceId: Int?,
    val requiresController: Boolean = false,
)

/** Resolved controller button layout sent over the Flutter platform channel. */
data class ControllerLayoutSnapshot(
    val glyphMode: String,
    val source: String,
    val builtInDisconnected: Boolean,
    val hasAttachedController: Boolean,
    val requiresController: Boolean,
) {
    fun toChannelMap(): Map<String, Any> =
        mapOf(
            "glyphMode" to glyphMode,
            "source" to source,
            "builtInDisconnected" to builtInDisconnected,
            "hasAttachedController" to hasAttachedController,
            "requiresController" to requiresController,
        )
}

/**
 * Observes AYN/Moorechip `Settings.System` layout keys, connected Android
 * `InputDevice`s, and the most recently active gamepad device so tShop can
 * display truthful face-button glyphs live without root.
 */
class ControllerLayoutMonitor(
    private val context: Context,
    private val mainHandler: Handler,
) {
    private val inputManager: InputManager? =
        context.getSystemService(Context.INPUT_SERVICE) as? InputManager

    @Volatile
    private var lastActiveGamepadDeviceId: Int? = null

    private var listener: ((ControllerLayoutSnapshot) -> Unit)? = null
    private var lastEmitted: ControllerLayoutSnapshot? = null
    private var observersRegistered = false

    private val settingsObserver =
        object : ContentObserver(mainHandler) {
            override fun onChange(selfChange: Boolean) {
                emitIfChanged()
            }

            override fun onChange(
                selfChange: Boolean,
                uri: Uri?,
            ) {
                emitIfChanged()
            }
        }

    private val inputDeviceListener =
        object : InputManager.InputDeviceListener {
            override fun onInputDeviceAdded(deviceId: Int) {
                emitIfChanged()
            }

            override fun onInputDeviceChanged(deviceId: Int) {
                emitIfChanged()
            }

            override fun onInputDeviceRemoved(deviceId: Int) {
                if (lastActiveGamepadDeviceId == deviceId) {
                    lastActiveGamepadDeviceId = null
                }
                emitIfChanged()
            }
        }

    /** Computes the current controller layout snapshot immediately. */
    fun currentSnapshot(): ControllerLayoutSnapshot =
        ControllerLayoutResolver.resolve(collectSignals())

    /**
     * Starts observing system settings and input devices, immediately pushing
     * the current snapshot to [onChange] on the main thread.
     */
    fun start(onChange: (ControllerLayoutSnapshot) -> Unit) {
        listener = onChange
        registerObservers()
        val snapshot = currentSnapshot()
        lastEmitted = snapshot
        onChange(snapshot)
    }

    /** Stops observing settings and input devices and clears the listener. */
    fun stop() {
        listener = null
        lastEmitted = null
        unregisterObservers()
    }

    /** Re-evaluates all signals and emits if anything changed while inactive. */
    fun refresh() {
        emitIfChanged()
    }

    /** Records the device ID of the most recent gamepad input event. */
    fun recordActiveGamepad(deviceId: Int) {
        if (deviceId <= 0 || deviceId == lastActiveGamepadDeviceId) {
            return
        }
        val device = inputManager?.getInputDevice(deviceId) ?: return
        if (!isGamepadInputDevice(device)) {
            return
        }
        lastActiveGamepadDeviceId = deviceId
        emitIfChanged()
    }

    private fun registerObservers() {
        if (observersRegistered) {
            return
        }
        observersRegistered = true
        val resolver = context.contentResolver
        runCatching {
            resolver.registerContentObserver(
                Settings.System.getUriFor(SETTING_FLIP_BUTTON_LAYOUT),
                false,
                settingsObserver,
            )
            resolver.registerContentObserver(
                Settings.System.getUriFor(SETTING_NO_CREATE_GAMEPAD),
                false,
                settingsObserver,
            )
        }
        inputManager?.registerInputDeviceListener(inputDeviceListener, mainHandler)
    }

    private fun unregisterObservers() {
        if (!observersRegistered) {
            return
        }
        observersRegistered = false
        runCatching {
            context.contentResolver.unregisterContentObserver(settingsObserver)
        }
        inputManager?.unregisterInputDeviceListener(inputDeviceListener)
    }

    private fun emitIfChanged() {
        val activeListener = listener ?: return
        val snapshot = currentSnapshot()
        if (snapshot == lastEmitted) {
            return
        }
        lastEmitted = snapshot
        activeListener(snapshot)
    }

    private fun collectSignals(): ControllerLayoutSignals {
        val resolver = context.contentResolver
        val flipButtonLayout = readSystemIntOrNull(resolver, SETTING_FLIP_BUTTON_LAYOUT)
        val noCreateGamepad = (readSystemIntOrNull(resolver, SETTING_NO_CREATE_GAMEPAD) ?: 0) != 0

        val gamepads = mutableListOf<ConnectedGamepadDevice>()
        val manager = inputManager
        if (manager != null) {
            for (deviceId in manager.inputDeviceIds) {
                val device = manager.getInputDevice(deviceId) ?: continue
                if (!isGamepadInputDevice(device)) {
                    continue
                }
                gamepads.add(
                    ConnectedGamepadDevice(
                        id = device.id,
                        vendorId = device.vendorId,
                        productId = device.productId,
                        name = device.name.orEmpty(),
                    ),
                )
            }
        }

        return ControllerLayoutSignals(
            flipButtonLayout = flipButtonLayout,
            noCreateGamepad = noCreateGamepad,
            connectedGamepads = gamepads,
            lastActiveGamepadDeviceId = lastActiveGamepadDeviceId,
            requiresController = isControllerRequiredHost(context),
        )
    }
}

/**
 * Pure resolution rules mapping raw Android settings and connected gamepad
 * descriptors to a [ControllerLayoutSnapshot].
 */
internal object ControllerLayoutResolver {
    fun resolve(signals: ControllerLayoutSignals): ControllerLayoutSnapshot {
        val moorechipPad = signals.connectedGamepads.firstOrNull { it.vendorId == MOORECHIP_VENDOR_ID }
        val builtInDisconnected =
            signals.noCreateGamepad ||
                (moorechipPad != null && isMoorechipNoneController(moorechipPad))

        val hasMoorechipBuiltIn =
            !builtInDisconnected &&
                (signals.flipButtonLayout != null || moorechipPad != null)
        val hasExternalGamepad =
            signals.connectedGamepads.any { it.vendorId != MOORECHIP_VENDOR_ID }
        val hasAttachedController = hasMoorechipBuiltIn || hasExternalGamepad

        val lastActiveExternal =
            signals.lastActiveGamepadDeviceId
                ?.let { activeId -> signals.connectedGamepads.firstOrNull { it.id == activeId } }
                ?.takeIf { it.vendorId != MOORECHIP_VENDOR_ID }

        if (lastActiveExternal != null) {
            return resolveExternalDevice(
                device = lastActiveExternal,
                builtInDisconnected = builtInDisconnected,
                hasAttachedController = hasAttachedController,
                requiresController = signals.requiresController,
            )
        }

        if (hasMoorechipBuiltIn) {
            val isXboxStyle =
                when {
                    signals.flipButtonLayout != null -> signals.flipButtonLayout != 0
                    moorechipPad != null -> moorechipPad.productId == MOORECHIP_XBOX_PRODUCT_ID
                    else -> false
                }
            return if (isXboxStyle) {
                ControllerLayoutSnapshot(
                    glyphMode = GLYPH_MODE_SWAPPED,
                    source = SOURCE_MOORECHIP_XBOX,
                    builtInDisconnected = false,
                    hasAttachedController = true,
                    requiresController = signals.requiresController,
                )
            } else {
                ControllerLayoutSnapshot(
                    glyphMode = GLYPH_MODE_DIRECT,
                    source = SOURCE_MOORECHIP_NINTENDO,
                    builtInDisconnected = false,
                    hasAttachedController = true,
                    requiresController = signals.requiresController,
                )
            }
        }

        val fallbackExternal =
            signals.connectedGamepads.firstOrNull { it.vendorId != MOORECHIP_VENDOR_ID }
        if (fallbackExternal != null) {
            return resolveExternalDevice(
                device = fallbackExternal,
                builtInDisconnected = builtInDisconnected,
                hasAttachedController = hasAttachedController,
                requiresController = signals.requiresController,
            )
        }

        return ControllerLayoutSnapshot(
            glyphMode = GLYPH_MODE_DIRECT,
            source = SOURCE_DEFAULT,
            builtInDisconnected = builtInDisconnected,
            hasAttachedController = hasAttachedController,
            requiresController = signals.requiresController,
        )
    }

    private fun resolveExternalDevice(
        device: ConnectedGamepadDevice,
        builtInDisconnected: Boolean,
        hasAttachedController: Boolean,
        requiresController: Boolean,
    ): ControllerLayoutSnapshot =
        if (isNintendoSwitchController(device)) {
            ControllerLayoutSnapshot(
                glyphMode = GLYPH_MODE_SWAPPED,
                source = SOURCE_EXTERNAL_NINTENDO,
                builtInDisconnected = builtInDisconnected,
                hasAttachedController = hasAttachedController,
                requiresController = requiresController,
            )
        } else {
            ControllerLayoutSnapshot(
                glyphMode = GLYPH_MODE_DIRECT,
                source = SOURCE_EXTERNAL_STANDARD,
                builtInDisconnected = builtInDisconnected,
                hasAttachedController = hasAttachedController,
                requiresController = requiresController,
            )
        }
}

private fun isNintendoSwitchController(device: ConnectedGamepadDevice): Boolean =
    device.vendorId == NINTENDO_VENDOR_ID && device.productId in NINTENDO_SWITCH_PRODUCT_IDS

private fun isMoorechipNoneController(device: ConnectedGamepadDevice): Boolean =
    device.vendorId == MOORECHIP_VENDOR_ID &&
        device.name.equals(MOORECHIP_NONE_CONTROLLER_NAME, ignoreCase = true)

private fun readSystemIntOrNull(
    resolver: ContentResolver,
    key: String,
): Int? =
    try {
        Settings.System.getInt(resolver, key)
    } catch (_: Settings.SettingNotFoundException) {
        null
    } catch (_: SecurityException) {
        null
    }

private fun isGamepadInputDevice(device: InputDevice): Boolean =
    !device.isVirtual &&
        (device.sources and InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD

private fun isControllerRequiredHost(context: Context): Boolean {
    val pm = context.packageManager
    val hasTouchscreen = pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)
    val uiModeManager = context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
    val isTelevision =
        uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
            pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
    return isTelevision || !hasTouchscreen
}
