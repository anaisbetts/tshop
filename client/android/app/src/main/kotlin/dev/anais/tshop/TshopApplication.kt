package dev.anais.tshop

import android.app.Application
import android.os.Build

/**
 * Custom [Application] installing the voluntary native crash handler on startup
 * for the main process (skipped inside the isolated `:crash` dialog process).
 */
class TshopApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        if (!isCrashDialogProcess()) {
            CrashReporterBridge.installUncaughtExceptionHandler(applicationContext)
        }
    }

    private fun isCrashDialogProcess(): Boolean {
        val processName = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getProcessName()
        } else {
            ""
        }
        return processName.endsWith(":crash")
    }
}
