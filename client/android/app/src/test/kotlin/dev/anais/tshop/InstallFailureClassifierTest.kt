package dev.anais.tshop

import android.content.pm.PackageInstaller
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class InstallFailureClassifierTest {
    @Test
    fun classifiesSignatureMismatchAsOtherSourceWithPlayStoreGuidance() {
        val result = InstallFailureClassifier.classifyPackageInstallerFailure(
            status = PackageInstaller.STATUS_FAILURE_CONFLICT,
            statusMessage = "INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package org.ppsspp.ppsspp signatures do not match newer version; ignoring!",
            packageName = "org.ppsspp.ppsspp",
        )

        assertEquals(FAILURE_REASON_OTHER_SOURCE, result.reason)
        assertFalse(result.aborted)
        assertTrue(result.userMessage.contains("Play Store"))
        assertTrue(result.userMessage.contains("Uninstall"))
    }

    @Test
    fun classifiesConflictWithDifferentPackageAsConflict() {
        val result = InstallFailureClassifier.classifyPackageInstallerFailure(
            status = PackageInstaller.STATUS_FAILURE_CONFLICT,
            statusMessage = "INSTALL_FAILED_CONFLICTING_PROVIDER",
            packageName = "org.example.app",
            otherPackageName = "org.other.app",
        )

        assertEquals(FAILURE_REASON_CONFLICT, result.reason)
        assertTrue(result.userMessage.contains("org.other.app"))
    }

    @Test
    fun classifiesStorageIncompatibleDowngradeAndAborted() {
        val storage = InstallFailureClassifier.classifyPackageInstallerFailure(
            status = PackageInstaller.STATUS_FAILURE_STORAGE,
            statusMessage = null,
        )
        assertEquals(FAILURE_REASON_STORAGE, storage.reason)

        val abi = InstallFailureClassifier.classifyPmInstallFailure(
            "Failure [INSTALL_FAILED_NO_MATCHING_ABIS: Failed to extract native libraries]",
        )
        assertEquals(FAILURE_REASON_INCOMPATIBLE, abi.reason)
        assertTrue(abi.userMessage.contains("CPU"))

        val downgrade = InstallFailureClassifier.classifyPmInstallFailure(
            "Failure [INSTALL_FAILED_VERSION_DOWNGRADE]",
        )
        assertEquals(FAILURE_REASON_VERSION_DOWNGRADE, downgrade.reason)

        val cancelled = InstallFailureClassifier.classifyPackageInstallerFailure(
            status = PackageInstaller.STATUS_FAILURE_ABORTED,
            statusMessage = "User rejected permissions",
        )
        assertEquals(FAILURE_REASON_USER_CANCELLED, cancelled.reason)
        assertTrue(cancelled.aborted)
    }

    @Test
    fun detectsDefinitivePmInstallFailuresVsTransportErrors() {
        assertTrue(
            InstallFailureClassifier.isDefinitivePmInstallFailure(
                "Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match]",
            ),
        )
        assertTrue(
            InstallFailureClassifier.isDefinitivePmInstallFailure(
                "Failure [INSTALL_PARSE_FAILED_INCONSISTENT_CERTIFICATES]",
            ),
        )
        assertFalse(
            InstallFailureClassifier.isDefinitivePmInstallFailure(
                "PServerBinder transact failed or unavailable",
            ),
        )
        assertFalse(InstallFailureClassifier.isDefinitivePmInstallFailure(null))
    }

    @Test
    fun formatsDeviceBuildInfoWithoutDuplicateManufacturerPrefix() {
        assertEquals(
            "AYN Thor (Thor_V1.0.3)",
            formatDeviceBuildInfo("AYN", "AYN Thor", "Thor_V1.0.3", "TKQ1.220829.002"),
        )
        assertEquals(
            "Retroid Pocket 5 (RP5_1.0)",
            formatDeviceBuildInfo("Retroid", "Pocket 5", "RP5_1.0", "UKQ1"),
        )
        assertEquals(
            "Google Pixel 8 (AP2A.240905.003)",
            formatDeviceBuildInfo("Google", "Pixel 8", "", "AP2A.240905.003"),
        )
    }
}
