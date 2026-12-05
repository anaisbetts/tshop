package dev.anais.tshop

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val GIB = 1024L * 1024L * 1024L

class DeviceCapabilitiesTest {
    @Test
    fun detectsAynThorWithDualScreenHighRamAndTouchscreen() {
        val caps = DeviceCapabilities.evaluate(
            DeviceCapabilitySignals(
                manufacturer = "AYN",
                brand = "AYN",
                model = "AYN Thor",
                device = "Thor",
                product = "Thor",
                totalRamBytes = 12L * GIB,
                nonPrivateDisplayCount = 2,
                hasCamera = false,
                hasTouchscreen = true,
            ),
        )

        assertEquals(
            listOf(
                CAPABILITY_AYN_THOR,
                CAPABILITY_DUAL_SCREEN,
                CAPABILITY_HIGH_RAM,
                CAPABILITY_TOUCHSCREEN,
            ),
            caps,
        )
    }

    @Test
    fun aynThorImpliesDualScreenEvenWhenSecondaryDisplayIsDisabled() {
        val caps = DeviceCapabilities.evaluate(
            DeviceCapabilitySignals(
                manufacturer = "Moorechip",
                brand = "AYN",
                model = "Thor",
                device = "qssi",
                product = "qssi",
                totalRamBytes = 8L * GIB,
                nonPrivateDisplayCount = 1,
                hasCamera = false,
                hasTouchscreen = true,
            ),
        )

        assertTrue(CAPABILITY_AYN_THOR in caps)
        assertTrue(CAPABILITY_DUAL_SCREEN in caps)
        assertFalse(CAPABILITY_RETROID_POCKET in caps)
    }

    @Test
    fun doesNotMisclassifyAmazonThorOrAynOdinAsAynThor() {
        val kindleFire = DeviceCapabilities.evaluate(
            DeviceCapabilitySignals(
                manufacturer = "Amazon",
                brand = "Amazon",
                model = "KFTHWI",
                device = "thor",
                product = "thor",
                totalRamBytes = 2L * GIB,
                nonPrivateDisplayCount = 1,
                hasCamera = true,
                hasTouchscreen = true,
            ),
        )
        assertFalse(CAPABILITY_AYN_THOR in kindleFire)
        assertFalse(CAPABILITY_DUAL_SCREEN in kindleFire)
        assertTrue(CAPABILITY_CAMERA in kindleFire)
        assertFalse(CAPABILITY_HIGH_RAM in kindleFire)

        val odin2 = DeviceCapabilities.evaluate(
            DeviceCapabilitySignals(
                manufacturer = "AYN",
                brand = "AYN",
                model = "Odin2",
                device = "Odin2",
                product = "Odin2",
                totalRamBytes = 8L * GIB,
                nonPrivateDisplayCount = 1,
                hasCamera = false,
                hasTouchscreen = true,
            ),
        )
        assertFalse(CAPABILITY_AYN_THOR in odin2)
        assertFalse(CAPABILITY_RETROID_POCKET in odin2)
        assertFalse(CAPABILITY_DUAL_SCREEN in odin2)
        assertTrue(CAPABILITY_HIGH_RAM in odin2)
    }

    @Test
    fun detectsRetroidPocketModelsAndExternalDualScreenAddon() {
        val rp5WithAddon = DeviceCapabilities.evaluate(
            DeviceCapabilitySignals(
                manufacturer = "Retroid",
                brand = "Retroid",
                model = "Retroid Pocket 5",
                device = "RP5",
                product = "RP5",
                totalRamBytes = 8L * GIB,
                nonPrivateDisplayCount = 2,
                hasCamera = false,
                hasTouchscreen = true,
            ),
        )
        assertEquals(
            listOf(
                CAPABILITY_DUAL_SCREEN,
                CAPABILITY_HIGH_RAM,
                CAPABILITY_RETROID_POCKET,
                CAPABILITY_TOUCHSCREEN,
            ),
            rp5WithAddon,
        )

        val moorechipRp4 = DeviceCapabilities.evaluate(
            DeviceCapabilitySignals(
                manufacturer = "Moorechip",
                brand = "Moorechip",
                model = "RP4Pro",
                device = "RP4Pro",
                product = "RP4Pro",
                totalRamBytes = 8L * GIB,
                nonPrivateDisplayCount = 1,
                hasCamera = false,
                hasTouchscreen = true,
            ),
        )
        assertTrue(CAPABILITY_RETROID_POCKET in moorechipRp4)
        assertFalse(CAPABILITY_AYN_THOR in moorechipRp4)
        assertFalse(CAPABILITY_DUAL_SCREEN in moorechipRp4)
    }

    @Test
    fun highRamRequiresStrictlyMoreThan4GiBAndExcludesTvWithoutTouchscreen() {
        val exactly4GiB = DeviceCapabilities.evaluate(
            DeviceCapabilitySignals(
                manufacturer = "Google",
                brand = "google",
                model = "Android TV",
                device = "sabrina",
                product = "sabrina",
                totalRamBytes = 4L * GIB,
                nonPrivateDisplayCount = 1,
                hasCamera = false,
                hasTouchscreen = false,
            ),
        )
        assertEquals(emptyList<String>(), exactly4GiB)

        val sixGbPhone = DeviceCapabilities.evaluate(
            DeviceCapabilitySignals(
                manufacturer = "Google",
                brand = "google",
                model = "Pixel 7",
                device = "panther",
                product = "panther",
                totalRamBytes = 6L * GIB,
                nonPrivateDisplayCount = 1,
                hasCamera = true,
                hasTouchscreen = true,
            ),
        )
        assertEquals(
            listOf(
                CAPABILITY_CAMERA,
                CAPABILITY_HIGH_RAM,
                CAPABILITY_TOUCHSCREEN,
            ),
            sixGbPhone,
        )
    }
}
