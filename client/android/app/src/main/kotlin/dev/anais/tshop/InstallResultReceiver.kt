package dev.anais.tshop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

private const val UNKNOWN_SESSION_ID = -1

/**
 * Receives `PackageInstaller` session commit results and forwards normalized
 * lifecycle events to [PackageInstallerBridge].
 *
 * On `STATUS_PENDING_USER_ACTION`, stores the confirmation `Intent` without
 * launching it automatically so browsing is never interrupted.
 */
class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(
            PackageInstaller.EXTRA_STATUS,
            PackageInstaller.STATUS_FAILURE,
        )
        val sessionId = intent.getIntExtra(
            PackageInstaller.EXTRA_SESSION_ID,
            intent.getIntExtra(EXTRA_TSHOP_SESSION_ID, UNKNOWN_SESSION_ID),
        )
        val packageName = intent.getStringExtra(PackageInstaller.EXTRA_PACKAGE_NAME)
            ?.takeIf { it.isNotEmpty() }
            ?: intent.getStringExtra(EXTRA_TSHOP_PACKAGE_NAME).orEmpty()
        val statusMessage = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        val otherPackageName = intent.getStringExtra(PackageInstaller.EXTRA_OTHER_PACKAGE_NAME)

        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirmIntent = extractConfirmIntent(intent)
                if (confirmIntent != null && packageName.isNotEmpty()) {
                    PackageInstallerBridge.storePendingConfirmation(
                        packageName = packageName,
                        sessionId = sessionId,
                        confirmIntent = confirmIntent,
                    )
                    PackageInstallerBridge.emitEvent(
                        mapOf(
                            "type" to "awaiting_confirmation",
                            "packageName" to packageName,
                            "sessionId" to sessionId,
                        ),
                    )
                } else {
                    PackageInstallerBridge.emitEvent(
                        mapOf(
                            "type" to "failed",
                            "packageName" to packageName,
                            "sessionId" to sessionId,
                            "reason" to FAILURE_REASON_INSTALLER_ERROR,
                            "message" to "Android didn't return an install confirmation prompt.",
                            "aborted" to false,
                        ),
                    )
                }
            }

            PackageInstaller.STATUS_SUCCESS -> {
                if (packageName.isNotEmpty()) {
                    PackageInstallerBridge.clearPendingConfirmation(packageName)
                }
                PackageInstallerBridge.emitEvent(
                    mapOf(
                        "type" to "succeeded",
                        "packageName" to packageName,
                        "sessionId" to sessionId,
                    ),
                )
            }

            else -> {
                if (packageName.isNotEmpty()) {
                    PackageInstallerBridge.clearPendingConfirmation(packageName)
                }
                val classified = InstallFailureClassifier.classifyPackageInstallerFailure(
                    status = status,
                    statusMessage = statusMessage,
                    packageName = packageName,
                    otherPackageName = otherPackageName,
                )
                PackageInstallerBridge.emitEvent(
                    mapOf(
                        "type" to "failed",
                        "packageName" to packageName,
                        "sessionId" to sessionId,
                        "reason" to classified.reason,
                        "message" to classified.userMessage,
                        "aborted" to classified.aborted,
                    ),
                )
            }
        }
    }
}

private fun extractConfirmIntent(intent: Intent): Intent? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
    } else {
        @Suppress("DEPRECATION")
        intent.getParcelableExtra(Intent.EXTRA_INTENT)
    }
}
