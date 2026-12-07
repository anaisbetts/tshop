package dev.anais.tshop

import android.content.pm.PackageInstaller

const val FAILURE_REASON_OTHER_SOURCE = "other_source"
const val FAILURE_REASON_CONFLICT = "conflict"
const val FAILURE_REASON_VERSION_DOWNGRADE = "version_downgrade"
const val FAILURE_REASON_USER_CANCELLED = "user_cancelled"
const val FAILURE_REASON_INCOMPATIBLE = "incompatible"
const val FAILURE_REASON_STORAGE = "storage"
const val FAILURE_REASON_INVALID_APK = "invalid_apk"
const val FAILURE_REASON_BLOCKED = "blocked"
const val FAILURE_REASON_TIMEOUT = "timeout"
const val FAILURE_REASON_INSTALLER_ERROR = "installer_error"

private const val MAX_BUILD_INFO_LENGTH = 128

private const val OTHER_SOURCE_MESSAGE =
    "Already installed from another source (like the Play Store). Uninstall the existing app first, then install from tShop."

data class ClassifiedInstallFailure(
    val reason: String,
    val userMessage: String,
    val aborted: Boolean = false,
)

/**
 * Classifies Android `PackageInstaller` statuses and `pm install` failure output
 * into canonical wire failure reasons and clear, plain-English explanations.
 */
object InstallFailureClassifier {
    fun classifyPackageInstallerFailure(
        status: Int,
        statusMessage: String?,
        packageName: String = "",
        otherPackageName: String? = null,
    ): ClassifiedInstallFailure {
        if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            return ClassifiedInstallFailure(
                reason = FAILURE_REASON_USER_CANCELLED,
                userMessage = "Install was cancelled.",
                aborted = true,
            )
        }

        val messageMatch = classifyDetailText(statusMessage, packageName, otherPackageName)
        if (messageMatch != null) {
            return messageMatch
        }

        return when (status) {
            PackageInstaller.STATUS_FAILURE_CONFLICT -> classifyConflict(
                packageName = packageName,
                otherPackageName = otherPackageName,
            )
            PackageInstaller.STATUS_FAILURE_STORAGE -> ClassifiedInstallFailure(
                reason = FAILURE_REASON_STORAGE,
                userMessage = "Not enough storage space to install this app. Free up space and retry.",
            )
            PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> ClassifiedInstallFailure(
                reason = FAILURE_REASON_INCOMPATIBLE,
                userMessage = "This app isn't compatible with this device or Android version.",
            )
            PackageInstaller.STATUS_FAILURE_INVALID -> ClassifiedInstallFailure(
                reason = FAILURE_REASON_INVALID_APK,
                userMessage = "Android couldn't install this APK because the package is invalid or corrupted.",
            )
            PackageInstaller.STATUS_FAILURE_BLOCKED -> ClassifiedInstallFailure(
                reason = FAILURE_REASON_BLOCKED,
                userMessage = "Install was blocked by Android or Play Protect.",
            )
            PackageInstaller.STATUS_FAILURE_TIMEOUT -> ClassifiedInstallFailure(
                reason = FAILURE_REASON_TIMEOUT,
                userMessage = "Install timed out waiting for Android. Tap Retry to try again.",
            )
            else -> ClassifiedInstallFailure(
                reason = FAILURE_REASON_INSTALLER_ERROR,
                userMessage = cleanFallbackDetail(statusMessage)
                    ?: "Android couldn't complete the install (error $status).",
            )
        }
    }

    fun classifyPmInstallFailure(
        detail: String?,
        packageName: String = "",
    ): ClassifiedInstallFailure {
        val matched = classifyDetailText(detail, packageName, otherPackageName = null)
        if (matched != null) {
            return matched
        }
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_INSTALLER_ERROR,
            userMessage = cleanFallbackDetail(detail)
                ?: "Android package manager couldn't complete the install.",
        )
    }

    /**
     * Returns true when `pm install` reported a definitive Android package-manager
     * rejection (`INSTALL_FAILED_*` or `INSTALL_PARSE_FAILED_*`) that falling back
     * to `PackageInstaller` would not fix.
     */
    fun isDefinitivePmInstallFailure(detail: String?): Boolean {
        if (detail.isNullOrBlank()) {
            return false
        }
        val upper = detail.uppercase()
        return upper.contains("INSTALL_FAILED_") || upper.contains("INSTALL_PARSE_FAILED_")
    }
}

/**
 * Formats coarse, non-identifying device build info (`"<Model> (<Build>)"`) for
 * failed-install diagnostics. Excludes serial numbers, fingerprints, and user IDs.
 */
internal fun formatDeviceBuildInfo(
    manufacturer: String?,
    model: String?,
    display: String?,
    buildId: String?,
): String {
    val cleanManufacturer = sanitizeBuildToken(manufacturer)
    val cleanModel = sanitizeBuildToken(model)
    val deviceLabel = when {
        cleanManufacturer.isEmpty() -> cleanModel
        cleanModel.isEmpty() -> cleanManufacturer
        cleanModel.startsWith(cleanManufacturer, ignoreCase = true) -> cleanModel
        else -> "$cleanManufacturer $cleanModel"
    }
    val buildLabel = sanitizeBuildToken(display).ifEmpty { sanitizeBuildToken(buildId) }
    val combined = when {
        deviceLabel.isNotEmpty() && buildLabel.isNotEmpty() -> "$deviceLabel ($buildLabel)"
        deviceLabel.isNotEmpty() -> deviceLabel
        else -> buildLabel
    }
    return combined.take(MAX_BUILD_INFO_LENGTH)
}

private fun classifyDetailText(
    detail: String?,
    packageName: String,
    otherPackageName: String?,
): ClassifiedInstallFailure? {
    val raw = detail?.trim().orEmpty()
    if (raw.isEmpty()) {
        return null
    }
    val upper = raw.uppercase()

    if (
        upper.contains("INSTALL_FAILED_UPDATE_INCOMPATIBLE") ||
        upper.contains("INSTALL_FAILED_SHARED_USER_INCOMPATIBLE") ||
        upper.contains("INSTALL_PARSE_FAILED_INCONSISTENT_CERTIFICATES") ||
        upper.contains("SIGNATURES DO NOT MATCH") ||
        upper.contains("INCONSISTENT CERTIFICATES")
    ) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_OTHER_SOURCE,
            userMessage = OTHER_SOURCE_MESSAGE,
        )
    }

    if (upper.contains("INSTALL_FAILED_VERSION_DOWNGRADE")) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_VERSION_DOWNGRADE,
            userMessage = "A newer version is already installed. Uninstall it first if you want to install this version.",
        )
    }

    if (
        upper.contains("INSTALL_FAILED_CONFLICTING_PROVIDER") ||
        upper.contains("INSTALL_FAILED_DUPLICATE_PERMISSION") ||
        upper.contains("INSTALL_FAILED_DUPLICATE_PACKAGE")
    ) {
        return classifyConflict(
            packageName = packageName,
            otherPackageName = otherPackageName,
            preferOtherAppConflict = true,
        )
    }

    if (upper.contains("INSTALL_FAILED_INSUFFICIENT_STORAGE")) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_STORAGE,
            userMessage = "Not enough storage space to install this app. Free up space and retry.",
        )
    }

    if (
        upper.contains("INSTALL_FAILED_NO_MATCHING_ABIS") ||
        upper.contains("INSTALL_FAILED_CPU_ABI_INCOMPATIBLE")
    ) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_INCOMPATIBLE,
            userMessage = "This APK isn't built for this device's CPU architecture.",
        )
    }

    if (upper.contains("INSTALL_FAILED_OLDER_SDK")) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_INCOMPATIBLE,
            userMessage = "This app requires a newer version of Android than this device runs.",
        )
    }

    if (upper.contains("INSTALL_FAILED_DEPRECATED_SDK_VERSION")) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_INCOMPATIBLE,
            userMessage = "Android blocked this app because it targets an older Android version.",
        )
    }

    if (
        upper.contains("INSTALL_FAILED_MISSING_SHARED_LIBRARY") ||
        upper.contains("INSTALL_FAILED_MISSING_FEATURE")
    ) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_INCOMPATIBLE,
            userMessage = "This app requires a system feature or library missing on this device.",
        )
    }

    if (
        upper.contains("INSTALL_FAILED_INVALID_APK") ||
        upper.contains("INSTALL_PARSE_FAILED_")
    ) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_INVALID_APK,
            userMessage = "Android couldn't install this APK because the package is invalid or corrupted.",
        )
    }

    if (
        upper.contains("INSTALL_FAILED_VERIFICATION_FAILURE") ||
        upper.contains("INSTALL_FAILED_USER_RESTRICTED") ||
        upper.contains("INSTALL_FAILED_BLOCKED")
    ) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_BLOCKED,
            userMessage = "Install was blocked by Android or Play Protect.",
        )
    }

    if (upper.contains("INSTALL_FAILED_VERIFICATION_TIMEOUT")) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_TIMEOUT,
            userMessage = "Install timed out waiting for Android verification. Tap Retry to try again.",
        )
    }

    if (upper.contains("INSTALL_FAILED_ABORTED")) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_USER_CANCELLED,
            userMessage = "Install was cancelled.",
            aborted = true,
        )
    }

    return null
}

private fun classifyConflict(
    packageName: String,
    otherPackageName: String?,
    preferOtherAppConflict: Boolean = false,
): ClassifiedInstallFailure {
    val conflictingPkg = otherPackageName?.trim().orEmpty()
    if (conflictingPkg.isNotEmpty() && conflictingPkg != packageName) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_CONFLICT,
            userMessage = "Conflicts with another installed app ($conflictingPkg).",
        )
    }
    if (preferOtherAppConflict) {
        return ClassifiedInstallFailure(
            reason = FAILURE_REASON_CONFLICT,
            userMessage = "Conflicts with another app already installed on this device.",
        )
    }
    return ClassifiedInstallFailure(
        reason = FAILURE_REASON_OTHER_SOURCE,
        userMessage = OTHER_SOURCE_MESSAGE,
    )
}

private fun cleanFallbackDetail(detail: String?): String? {
    val cleaned = detail
        ?.replace(Regex("[\\u0000-\\u001f\\u007f]+"), " ")
        ?.replace(Regex("\\s+"), " ")
        ?.trim()
        .orEmpty()
    return cleaned.takeIf { it.isNotEmpty() }
}

private fun sanitizeBuildToken(raw: String?): String {
    return raw
        ?.replace(Regex("[\\u0000-\\u001f\\u007f]+"), " ")
        ?.replace(Regex("\\s+"), " ")
        ?.trim()
        .orEmpty()
}
