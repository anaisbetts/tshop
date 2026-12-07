package dev.anais.tshop

import android.app.Activity
import android.app.AlertDialog
import android.os.Bundle
import android.widget.Toast
import java.util.concurrent.Executors

/**
 * Isolated `:crash`-process activity that prompts the user after a fatal
 * native Android crash: "App crashed, send this to developer?".
 *
 * Completely voluntary: nothing is ever sent unless the user explicitly hits Yes.
 */
class CrashReportActivity : Activity() {
    private val executor = Executors.newSingleThreadExecutor()
    private var activeDialog: AlertDialog? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val record = CrashReporterBridge.readPendingCrashRecord(applicationContext)
        if (record == null) {
            finish()
            return
        }

        val logcatNote = when (record.logcatSource) {
            LOGCAT_SOURCE_PSERVICE_ROOT -> "Includes root logcat captured on AYN Thor."
            LOGCAT_SOURCE_APP_LOGCAT -> "Includes app logcat output."
            else -> "Includes crash stack trace."
        }
        val message = buildString {
            append(record.errorSummary)
            append("\n\n")
            append("Sending is completely voluntary. ")
            append(logcatNote)
            append(" Choose Yes to send this report to the tShop developer, or No to discard it.")
        }

        activeDialog = AlertDialog.Builder(this)
            .setTitle("App crashed, send this to developer?")
            .setMessage(message)
            .setCancelable(true)
            .setNegativeButton("No") { _, _ ->
                CrashReporterBridge.clearPendingCrashReport(applicationContext)
                finish()
            }
            .setPositiveButton("Yes") { _, _ ->
                sendReportAndFinish(record)
            }
            .setOnCancelListener {
                CrashReporterBridge.clearPendingCrashReport(applicationContext)
                finish()
            }
            .show()
    }

    override fun onDestroy() {
        activeDialog?.dismiss()
        activeDialog = null
        executor.shutdown()
        super.onDestroy()
    }

    private fun sendReportAndFinish(record: PendingCrashRecord) {
        executor.execute {
            val result = CrashReporterBridge.submitCrashReportBlocking(applicationContext, record)
            runOnUiThread {
                if (result.isSuccess) {
                    CrashReporterBridge.clearPendingCrashReport(applicationContext)
                    Toast.makeText(
                        applicationContext,
                        "Crash report sent. Thank you!",
                        Toast.LENGTH_SHORT,
                    ).show()
                } else {
                    val detail = result.exceptionOrNull()?.message ?: "Upload failed"
                    Toast.makeText(
                        applicationContext,
                        "Could not send crash report: $detail",
                        Toast.LENGTH_LONG,
                    ).show()
                }
                finish()
            }
        }
    }
}
