package dev.anais.tshop

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ControllerLayoutResolverTest {
    @Test
    fun thorInOdinNintendoStyleUsesDirectGlyphs() {
        val snapshot = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = 0,
                noCreateGamepad = false,
                connectedGamepads = listOf(
                    ConnectedGamepadDevice(
                        id = 10,
                        vendorId = MOORECHIP_VENDOR_ID,
                        productId = MOORECHIP_ODIN_PRODUCT_ID,
                        name = "Odin Controller",
                    ),
                ),
                lastActiveGamepadDeviceId = 10,
            ),
        )

        assertEquals(GLYPH_MODE_DIRECT, snapshot.glyphMode)
        assertEquals(SOURCE_MOORECHIP_NINTENDO, snapshot.source)
        assertFalse(snapshot.builtInDisconnected)
    }

    @Test
    fun thorInXboxStyleUsesSwappedGlyphs() {
        val snapshot = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = 1,
                noCreateGamepad = false,
                connectedGamepads = listOf(
                    ConnectedGamepadDevice(
                        id = 10,
                        vendorId = MOORECHIP_VENDOR_ID,
                        productId = MOORECHIP_XBOX_PRODUCT_ID,
                        name = "Xbox Wireless Controller",
                    ),
                ),
                lastActiveGamepadDeviceId = 10,
            ),
        )

        assertEquals(GLYPH_MODE_SWAPPED, snapshot.glyphMode)
        assertEquals(SOURCE_MOORECHIP_XBOX, snapshot.source)
        assertFalse(snapshot.builtInDisconnected)
    }

    @Test
    fun flipSettingWinsDuringQuickSettingUinputRecreationRace() {
        val toXbox = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = 1,
                noCreateGamepad = false,
                connectedGamepads = listOf(
                    ConnectedGamepadDevice(
                        id = 10,
                        vendorId = MOORECHIP_VENDOR_ID,
                        productId = MOORECHIP_ODIN_PRODUCT_ID,
                        name = "Odin Controller",
                    ),
                ),
                lastActiveGamepadDeviceId = null,
            ),
        )
        assertEquals(GLYPH_MODE_SWAPPED, toXbox.glyphMode)
        assertEquals(SOURCE_MOORECHIP_XBOX, toXbox.source)

        val toNintendo = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = 0,
                noCreateGamepad = false,
                connectedGamepads = listOf(
                    ConnectedGamepadDevice(
                        id = 11,
                        vendorId = MOORECHIP_VENDOR_ID,
                        productId = MOORECHIP_XBOX_PRODUCT_ID,
                        name = "Xbox Wireless Controller",
                    ),
                ),
                lastActiveGamepadDeviceId = null,
            ),
        )
        assertEquals(GLYPH_MODE_DIRECT, toNintendo.glyphMode)
        assertEquals(SOURCE_MOORECHIP_NINTENDO, toNintendo.source)
    }

    @Test
    fun fallsBackToMoorechipProductIdWhenSettingIsAbsent() {
        val xboxPad = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = null,
                noCreateGamepad = false,
                connectedGamepads = listOf(
                    ConnectedGamepadDevice(
                        id = 9,
                        vendorId = MOORECHIP_VENDOR_ID,
                        productId = MOORECHIP_XBOX_PRODUCT_ID,
                        name = "Xbox Wireless Controller",
                    ),
                ),
                lastActiveGamepadDeviceId = null,
            ),
        )
        assertEquals(GLYPH_MODE_SWAPPED, xboxPad.glyphMode)
        assertEquals(SOURCE_MOORECHIP_XBOX, xboxPad.source)

        val odinPad = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = null,
                noCreateGamepad = false,
                connectedGamepads = listOf(
                    ConnectedGamepadDevice(
                        id = 9,
                        vendorId = MOORECHIP_VENDOR_ID,
                        productId = MOORECHIP_ODIN_PRODUCT_ID,
                        name = "Odin Controller",
                    ),
                ),
                lastActiveGamepadDeviceId = null,
            ),
        )
        assertEquals(GLYPH_MODE_DIRECT, odinPad.glyphMode)
        assertEquals(SOURCE_MOORECHIP_NINTENDO, odinPad.source)
    }

    @Test
    fun activeExternalXboxControllerOverridesThorXboxMode() {
        val thorPad = ConnectedGamepadDevice(
            id = 10,
            vendorId = MOORECHIP_VENDOR_ID,
            productId = MOORECHIP_XBOX_PRODUCT_ID,
            name = "Xbox Wireless Controller",
        )
        val externalXbox = ConnectedGamepadDevice(
            id = 25,
            vendorId = 0x045E,
            productId = 0x0B13,
            name = "Xbox Wireless Controller",
        )

        val whileUsingExternal = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = 1,
                noCreateGamepad = false,
                connectedGamepads = listOf(thorPad, externalXbox),
                lastActiveGamepadDeviceId = 25,
            ),
        )
        assertEquals(GLYPH_MODE_DIRECT, whileUsingExternal.glyphMode)
        assertEquals(SOURCE_EXTERNAL_STANDARD, whileUsingExternal.source)
        assertFalse(whileUsingExternal.builtInDisconnected)

        val backOnBuiltIn = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = 1,
                noCreateGamepad = false,
                connectedGamepads = listOf(thorPad, externalXbox),
                lastActiveGamepadDeviceId = 10,
            ),
        )
        assertEquals(GLYPH_MODE_SWAPPED, backOnBuiltIn.glyphMode)
        assertEquals(SOURCE_MOORECHIP_XBOX, backOnBuiltIn.source)
    }

    @Test
    fun externalNintendoSwitchProControllerUsesSwappedGlyphs() {
        val snapshot = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = null,
                noCreateGamepad = false,
                connectedGamepads = listOf(
                    ConnectedGamepadDevice(
                        id = 31,
                        vendorId = NINTENDO_VENDOR_ID,
                        productId = 0x2009,
                        name = "Pro Controller",
                    ),
                ),
                lastActiveGamepadDeviceId = 31,
            ),
        )

        assertEquals(GLYPH_MODE_SWAPPED, snapshot.glyphMode)
        assertEquals(SOURCE_EXTERNAL_NINTENDO, snapshot.source)
        assertFalse(snapshot.builtInDisconnected)
    }

    @Test
    fun disconnectedBuiltInPadFallsBackToExternalOrDefault() {
        val noExternal = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = 0,
                noCreateGamepad = true,
                connectedGamepads = listOf(
                    ConnectedGamepadDevice(
                        id = 12,
                        vendorId = MOORECHIP_VENDOR_ID,
                        productId = MOORECHIP_ODIN_PRODUCT_ID,
                        name = MOORECHIP_NONE_CONTROLLER_NAME,
                    ),
                ),
                lastActiveGamepadDeviceId = null,
            ),
        )
        assertEquals(GLYPH_MODE_DIRECT, noExternal.glyphMode)
        assertEquals(SOURCE_DEFAULT, noExternal.source)
        assertTrue(noExternal.builtInDisconnected)

        val withExternalSwitch = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = 0,
                noCreateGamepad = true,
                connectedGamepads = listOf(
                    ConnectedGamepadDevice(
                        id = 12,
                        vendorId = MOORECHIP_VENDOR_ID,
                        productId = MOORECHIP_ODIN_PRODUCT_ID,
                        name = MOORECHIP_NONE_CONTROLLER_NAME,
                    ),
                    ConnectedGamepadDevice(
                        id = 40,
                        vendorId = NINTENDO_VENDOR_ID,
                        productId = 0x2009,
                        name = "Pro Controller",
                    ),
                ),
                lastActiveGamepadDeviceId = null,
            ),
        )
        assertEquals(GLYPH_MODE_SWAPPED, withExternalSwitch.glyphMode)
        assertEquals(SOURCE_EXTERNAL_NINTENDO, withExternalSwitch.source)
        assertTrue(withExternalSwitch.builtInDisconnected)
    }

    @Test
    fun nonMoorechipPhoneDefaultsToDirect() {
        val snapshot = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = null,
                noCreateGamepad = false,
                connectedGamepads = emptyList(),
                lastActiveGamepadDeviceId = null,
            ),
        )

        assertEquals(GLYPH_MODE_DIRECT, snapshot.glyphMode)
        assertEquals(SOURCE_DEFAULT, snapshot.source)
        assertFalse(snapshot.builtInDisconnected)
        assertFalse(snapshot.hasAttachedController)
        assertFalse(snapshot.requiresController)
    }

    @Test
    fun tvWithoutControllerMarksControllerRequiredAndMissing() {
        val snapshot = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = null,
                noCreateGamepad = false,
                connectedGamepads = emptyList(),
                lastActiveGamepadDeviceId = null,
                requiresController = true,
            ),
        )

        assertEquals(GLYPH_MODE_DIRECT, snapshot.glyphMode)
        assertEquals(SOURCE_DEFAULT, snapshot.source)
        assertFalse(snapshot.hasAttachedController)
        assertTrue(snapshot.requiresController)
    }

    @Test
    fun tvWithExternalControllerSatisfiesControllerRequirement() {
        val snapshot = ControllerLayoutResolver.resolve(
            ControllerLayoutSignals(
                flipButtonLayout = null,
                noCreateGamepad = false,
                connectedGamepads = listOf(
                    ConnectedGamepadDevice(
                        id = 55,
                        vendorId = 0x045E,
                        productId = 0x0B13,
                        name = "Xbox Wireless Controller",
                    ),
                ),
                lastActiveGamepadDeviceId = null,
                requiresController = true,
            ),
        )

        assertEquals(GLYPH_MODE_DIRECT, snapshot.glyphMode)
        assertEquals(SOURCE_EXTERNAL_STANDARD, snapshot.source)
        assertTrue(snapshot.hasAttachedController)
        assertTrue(snapshot.requiresController)
    }
}
