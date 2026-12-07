package dev.anais.tshop

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

private const val TAG = "CrashReporterBridge"
private const val PREFS_NAME = "tshop_crash_reporter_prefs"
private const val KEY_SERVER_BASE_URL = "server_base_url"
private const val KEY_CHANNEL = "channel"
private const val KEY_USER_AGENT = "user_agent"
private const val KEY_LAST_CRASH_PROMPT_MS = "last_crash_prompt_ms"
private const val KEY_LAST_EXIT_REASON_TS = "last_exit_reason_ts"
private const val PENDING_CRASH_FILE = "tshop_pending_crash.json"
private const val PENDING_CRASH_TMP_FILE = "tshop_pending_crash.json.tmp"
private const val CRASH_PROMPT_COOLDOWN_MS = 5_000L
private const val APP_LOGCAT_MAX_LINES = 500
private const val APP_LOGCAT_MAX_BYTES = 180_000
private const val APP_LOGCAT_TIMEOUT_SECONDS = 3L
private const val EXIT_TRACE_MAX_BYTES = 60_000
private const val UPLOAD_TIMEOUT_MS = 15_000
private const val CRASH_REPORT_ENDPOINT_PATH = "/api/crash-reports"

const val LOGCAT_SOURCE_PSERVICE_ROOT = "pservice_root"
const val LOGCAT_SOURCE_APP_LOGCAT = "app_logcat"
const val LOGCAT_SOURCE_NONE = "none"

data class LogcatCapture(
    val output: String,
    val source: String,
)

data class PendingCrashRecord(
    val crashKind: String,
    val errorSummary: String,
    val errorMessage: String,
    val stackTrace: String?,
    val logcat: String?,
    val logcatSource: String,
    val appVersionName: String?,
    val appVersionCode: Int?,
    val appPackageName: String?,
    val channel: String?,
    val platform: String,
    val androidSdkInt: Int?,
    val deviceManufacturer: String?,
    val deviceModel: String?,
    val deviceBoard: String?,
    val supportedAbis: List<String>,
    val hasPServiceBridge: Boolean,
    val occurredAt: String,
) {
    fun toJson(): JSONObject {
        val obj = JSONObject()
        obj.put("crashKind", crashKind)
        obj.put("errorSummary", errorSummary)
        obj.put("errorMessage", errorMessage)
        if (!stackTrace.isNullOrBlank()) {
            obj.put("stackTrace", stackTrace)
        }
        if (!logcat.isNullOrBlank()) {
            obj.put("logcat", logcat)
        }
        obj.put("logcatSource", logcatSource)
        if (!appVersionName.isNullOrBlank()) {
            obj.put("appVersionName", appVersionName)
        }
        if (appVersionCode != null && appVersionCode > 0) {
            obj.put("appVersionCode", appVersionCode)
        }
        if (!appPackageName.isNullOrBlank()) {
            obj.put("appPackageName", appPackageName)
        }
        if (!channel.isNullOrBlank()) {
            obj.put("channel", channel)
        }
        obj.put("platform", platform)
        if (androidSdkInt != null && androidSdkInt > 0) {
            obj.put("androidSdkInt", androidSdkInt)
        }
        if (!deviceManufacturer.isNullOrBlank()) {
            obj.put("deviceManufacturer", deviceManufacturer)
        }
        if (!deviceModel.isNullOrBlank()) {
            obj.put("deviceModel", deviceModel)
        }
        if (!deviceBoard.isNullOrBlank()) {
            obj.put("deviceBoard", deviceBoard)
        }
        val abisArray = JSONArray()
        for (abi in supportedAbis) {
            abisArray.put(abi)
        }
        obj.put("supportedAbis", abisArray)
        obj.put("hasPServiceBridge", hasPServiceBridge)
        obj.put("occurredAt", occurredAt)
        return obj
    }

    fun toChannelMap(): Map<String, Any?> = mapOf(
        "crashKind" to crashKind,
        "errorSummary" to errorSummary,
        "errorMessage" to errorMessage,
        "stackTrace" to stackTrace,
        "logcat" to logcat,
        "logcatSource" to logcatSource,
        "appVersionName" to appVersionName,
        "appVersionCode" to appVersionCode,
        "appPackageName" to appPackageName,
        "channel" to channel,
        "platform" to platform,
        "androidSdkInt" to androidSdkInt,
        "deviceManufacturer" to deviceManufacturer,
        "deviceModel" to deviceModel,
        "deviceBoard" to deviceBoard,
        "supportedAbis" to supportedAbis,
        "hasPServiceBridge" to hasPServiceBridge,
        "occurredAt" to occurredAt,
    )

    companion object {
        fun fromJson(obj: JSONObject): PendingCrashRecord? {
            val errorMessage = obj.optString("errorMessage", "").trim()
            if (errorMessage.isEmpty()) {
                return null
            }
            val abis = mutableListOf<String>()
            val rawAbis = obj.optJSONArray("supportedAbis")
            if (rawAbis != null) {
                for (i in 0 until rawAbis.length()) {
                    val value = rawAbis.optString(i, "").trim()
                    if (value.isNotEmpty()) {
                        abis.add(value)
                    }
                }
            }
            return PendingCrashRecord(
                crashKind = obj.optString("crashKind", "android").ifBlank { "android" },
                errorSummary = obj.optString("errorSummary", "").ifBlank {
                    buildCrashSummary(errorMessage)
                },
                errorMessage = errorMessage,
                stackTrace = obj.optString("stackTrace", "").ifBlank { null },
                logcat = obj.optString("logcat", "").ifBlank { null },
                logcatSource = obj.optString("logcatSource", LOGCAT_SOURCE_NONE)
                    .ifBlank { LOGCAT_SOURCE_NONE },
                appVersionName = obj.optString("appVersionName", "").ifBlank { null },
                appVersionCode = if (obj.has("appVersionCode") && !obj.isNull("appVersionCode")) {
                    obj.optInt("appVersionCode")
                } else {
                    null
                },
                appPackageName = obj.optString("appPackageName", "").ifBlank { null },
                channel = obj.optString("channel", "").ifBlank { null },
                platform = obj.optString("platform", "android").ifBlank { "android" },
                androidSdkInt = if (obj.has("androidSdkInt") && !obj.isNull("androidSdkInt")) {
                    obj.optInt("androidSdkInt")
                } else {
                    null
                },
                deviceManufacturer = obj.optString("deviceManufacturer", "").ifBlank { null },
                deviceModel = obj.optString("deviceModel", "").ifBlank { null },
                deviceBoard = obj.optString("deviceBoard", "").ifBlank { null },
                supportedAbis = abis,
                hasPServiceBridge = obj.optBoolean("hasPServiceBridge", false),
                occurredAt = obj.optString("occurredAt", "").ifBlank { nowUtcIso() },
            )
        }
    }
}

/**
 * Voluntary crash capture & AYN Thor root logcat bridge for Android.
 *
 * Never uploads crash data automatically. Captures crash traces and logcat
 * locally on crash and only sends when the user explicitly selects "Yes".
 */
object CrashReporterBridge {
    private val installLock = Any()

    @Volatile
    private var handlerInstalled = false

    fun installUncaughtExceptionHandler(applicationContext: Context) {
        synchronized(installLock) {
            if (handlerInstalled) {
                return
            }
            val appCtx = applicationContext.applicationContext
            val previousHandler = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
                try {
                    handleUncaughtException(appCtx, thread, throwable)
                } catch (t: Throwable) {
                    Log.e(TAG, "Failed while capturing uncaught crash", t)
                } finally {
                    if (previousHandler != null) {
                        previousHandler.uncaughtException(thread, throwable)
                    } else {
                        android.os.Process.killProcess(android.os.Process.myPid())
                    }
                }
            }
            handlerInstalled = true
        }
    }

    fun configure(
        context: Context,
        serverBaseUrl: String,
        channel: String,
        userAgent: String,
    ) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString(KEY_SERVER_BASE_URL, serverBaseUrl.trim().trimEnd('/'))
            .putString(KEY_CHANNEL, channel.trim())
            .putString(KEY_USER_AGENT, userAgent.trim())
            .apply()
    }

    fun configuredServerBaseUrl(context: Context): String? {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_SERVER_BASE_URL, null)?.trim()?.takeIf { it.isNotEmpty() }
    }

    fun configuredChannel(context: Context): String? {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_CHANNEL, null)?.trim()?.takeIf { it.isNotEmpty() }
    }

    fun configuredUserAgent(context: Context): String {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_USER_AGENT, null)?.trim()?.takeIf { it.isNotEmpty() }
            ?: "tShop/1.0.0 (Android)"
    }

    /**
     * Captures our logcat output, preferring AYN Thor root execution via
     * [PServiceBridge] so full app UID + crash buffers are captured.
     */
    fun captureLogcat(context: Context): LogcatCapture {
        val appCtx = context.applicationContext
        if (PServiceBridge.isAvailable()) {
            val rootResult = PServiceBridge.captureLogcat(appCtx)
            val rootOutput = rootResult.getOrNull()?.trim().orEmpty()
            if (rootOutput.isNotEmpty()) {
                return LogcatCapture(output = rootOutput, source = LOGCAT_SOURCE_PSERVICE_ROOT)
            }
            Log.w(TAG, "PServiceBridge logcat capture failed; falling back to app logcat", rootResult.exceptionOrNull())
        }

        val fallback = captureUnprivilegedLogcat()
        if (fallback.isNotEmpty()) {
            return LogcatCapture(output = fallback, source = LOGCAT_SOURCE_APP_LOGCAT)
        }
        return LogcatCapture(output = "", source = LOGCAT_SOURCE_NONE)
    }

    fun readPendingCrashRecord(context: Context): PendingCrashRecord? {
        val appCtx = context.applicationContext
        val file = pendingCrashFile(appCtx)
        if (file.exists() && file.isFile) {
            val parsed = runCatching {
                PendingCrashRecord.fromJson(JSONObject(file.readText(Charsets.UTF_8)))
            }.getOrNull()
            if (parsed != null) {
                return parsed
            }
            clearPendingCrashReport(appCtx)
        }

        val nativeExitRecord = detectUnreportedNativeExit(appCtx)
        if (nativeExitRecord != null) {
            writePendingCrashRecord(appCtx, nativeExitRecord)
            return nativeExitRecord
        }
        return null
    }

    fun readPendingCrashReport(context: Context): Map<String, Any?>? {
        return readPendingCrashRecord(context)?.toChannelMap()
    }

    fun clearPendingCrashReport(context: Context) {
        val appCtx = context.applicationContext
        runCatching { pendingCrashFile(appCtx).delete() }
        runCatching { File(appCtx.filesDir, PENDING_CRASH_TMP_FILE).delete() }
    }

    /**
     * Uploads a user-approved crash report to `<serverBaseUrl>/api/crash-reports`.
     */
    fun submitCrashReportBlocking(
        context: Context,
        record: PendingCrashRecord,
    ): Result<Unit> {
        val baseUrl = configuredServerBaseUrl(context)
            ?: return Result.failure(IllegalStateException("tShop server URL is not configured yet."))
        val endpoint = "$baseUrl$CRASH_REPORT_ENDPOINT_PATH"
        val bodyBytes = record.toJson().toString().toByteArray(Charsets.UTF_8)
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = UPLOAD_TIMEOUT_MS
                readTimeout = UPLOAD_TIMEOUT_MS
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", configuredUserAgent(context))
            }
            connection.outputStream.use { out ->
                out.write(bodyBytes)
                out.flush()
            }
            val code = connection.responseCode
            if (code in 200..299) {
                Result.success(Unit)
            } else {
                val errBody = runCatching {
                    connection.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                }.getOrNull().orEmpty().take(300)
                Result.failure(
                    IllegalStateException("Server returned HTTP $code${if (errBody.isNotEmpty()) ": $errBody" else ""}"),
                )
            }
        } catch (t: Throwable) {
            Result.failure(t)
        } finally {
            connection?.disconnect()
        }
    }

    private fun handleUncaughtException(
        context: Context,
        thread: Thread,
        throwable: Throwable,
    ) {
        val hasPService = PServiceBridge.isAvailable()
        val logcatCapture = captureLogcat(context)
        val deviceInfo = PackageScanner.deviceInfo(context, hasPService)
        val stackTrace = Log.getStackTraceString(throwable)
        val rawMessage = buildString {
            append(throwable.javaClass.name)
            val msg = throwable.message?.trim()
            if (!msg.isNullOrEmpty()) {
                append(": ").append(msg)
            }
            append(" (thread=").append(thread.name).append(')')
        }

        val record = PendingCrashRecord(
            crashKind = "android",
            errorSummary = buildCrashSummary(rawMessage),
            errorMessage = rawMessage,
            stackTrace = stackTrace.ifBlank { null },
            logcat = logcatCapture.output.ifBlank { null },
            logcatSource = logcatCapture.source,
            appVersionName = (deviceInfo["appVersionName"] as? String)?.ifBlank { null },
            appVersionCode = (deviceInfo["appVersionCode"] as? Number)?.toInt(),
            appPackageName = (deviceInfo["appPackageName"] as? String)?.ifBlank { null },
            channel = configuredChannel(context),
            platform = "android",
            androidSdkInt = Build.VERSION.SDK_INT,
            deviceManufacturer = Build.MANUFACTURER.orEmpty().ifBlank { null },
            deviceModel = Build.MODEL.orEmpty().ifBlank { null },
            deviceBoard = Build.BOARD.orEmpty().ifBlank { null },
            supportedAbis = Build.SUPPORTED_ABIS.toList(),
            hasPServiceBridge = hasPService,
            occurredAt = nowUtcIso(),
        )
        writePendingCrashRecord(context, record)

        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val nowMs = System.currentTimeMillis()
        val lastPromptMs = prefs.getLong(KEY_LAST_CRASH_PROMPT_MS, 0L)
        if (nowMs - lastPromptMs >= CRASH_PROMPT_COOLDOWN_MS) {
            prefs.edit().putLong(KEY_LAST_CRASH_PROMPT_MS, nowMs).commit()
            runCatching {
                val intent = Intent(context, CrashReportActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
                }
                context.startActivity(intent)
            }.onFailure { err ->
                Log.w(TAG, "Unable to launch CrashReportActivity; will prompt on next launch", err)
            }
        }
    }

    private fun detectUnreportedNativeExit(context: Context): PendingCrashRecord? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return null
        }
        val am = context.getSystemService(ActivityManager::class.java) ?: return null
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val lastSeenTs = prefs.getLong(KEY_LAST_EXIT_REASON_TS, 0L)
        val reasons = runCatching {
            am.getHistoricalProcessExitReasons(context.packageName, 0, 5)
        }.getOrNull().orEmpty()
        if (reasons.isEmpty()) {
            return null
        }

        val latestTs = reasons.maxOf { it.timestamp }
        // On first run before we have a baseline watermark, record the latest timestamp
        // so we don't prompt for ancient pre-upgrade exits.
        if (lastSeenTs == 0L) {
            prefs.edit().putLong(KEY_LAST_EXIT_REASON_TS, latestTs).apply()
            return null
        }

        val crashExit = reasons.firstOrNull { info ->
            info.timestamp > lastSeenTs &&
                !info.processName.endsWith(":crash") &&
                (info.reason == ApplicationExitInfo.REASON_CRASH_NATIVE ||
                    info.reason == ApplicationExitInfo.REASON_CRASH)
        }
        prefs.edit().putLong(KEY_LAST_EXIT_REASON_TS, maxOf(lastSeenTs, latestTs)).apply()
        if (crashExit == null) {
            return null
        }

        val traceText = runCatching {
            crashExit.traceInputStream?.use { stream ->
                val bytes = stream.readBytes()
                tailUtf8Text(bytes, EXIT_TRACE_MAX_BYTES)
            }
        }.getOrNull()?.ifBlank { null }

        val hasPService = PServiceBridge.isAvailable()
        val logcatCapture = captureLogcat(context)
        val deviceInfo = PackageScanner.deviceInfo(context, hasPService)
        val reasonName = if (crashExit.reason == ApplicationExitInfo.REASON_CRASH_NATIVE) {
            "Native process crash"
        } else {
            "Android process crash"
        }
        val detail = crashExit.description?.trim().orEmpty()
        val errorMessage = if (detail.isNotEmpty()) "$reasonName: $detail" else reasonName

        return PendingCrashRecord(
            crashKind = "android",
            errorSummary = buildCrashSummary(errorMessage),
            errorMessage = errorMessage,
            stackTrace = traceText,
            logcat = logcatCapture.output.ifBlank { null },
            logcatSource = logcatCapture.source,
            appVersionName = (deviceInfo["appVersionName"] as? String)?.ifBlank { null },
            appVersionCode = (deviceInfo["appVersionCode"] as? Number)?.toInt(),
            appPackageName = (deviceInfo["appPackageName"] as? String)?.ifBlank { null },
            channel = configuredChannel(context),
            platform = "android",
            androidSdkInt = Build.VERSION.SDK_INT,
            deviceManufacturer = Build.MANUFACTURER.orEmpty().ifBlank { null },
            deviceModel = Build.MODEL.orEmpty().ifBlank { null },
            deviceBoard = Build.BOARD.orEmpty().ifBlank { null },
            supportedAbis = Build.SUPPORTED_ABIS.toList(),
            hasPServiceBridge = hasPService,
            occurredAt = formatUtcIso(crashExit.timestamp),
        )
    }

    private fun captureUnprivilegedLogcat(): String {
        var process: Process? = null
        return try {
            process = ProcessBuilder(
                "logcat",
                "-b",
                "main,system,crash",
                "-d",
                "-v",
                "threadtime",
                "-t",
                APP_LOGCAT_MAX_LINES.toString(),
            )
                .redirectErrorStream(true)
                .start()
            val bytes = process.inputStream.use { it.readBytes() }
            process.waitFor(APP_LOGCAT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            tailUtf8Text(bytes, APP_LOGCAT_MAX_BYTES).trim()
        } catch (t: Throwable) {
            Log.d(TAG, "Unprivileged logcat fallback failed: ${t.javaClass.simpleName}")
            ""
        } finally {
            runCatching { process?.destroy() }
        }
    }

    private fun writePendingCrashRecord(context: Context, record: PendingCrashRecord) {
        val target = pendingCrashFile(context)
        val tmp = File(context.filesDir, PENDING_CRASH_TMP_FILE)
        tmp.writeText(record.toJson().toString(), Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            target.writeText(record.toJson().toString(), Charsets.UTF_8)
            runCatching { tmp.delete() }
        }
    }

    private fun pendingCrashFile(context: Context): File =
        File(context.filesDir, PENDING_CRASH_FILE)
}

internal fun buildCrashSummary(errorMessage: String, maxChars: Int = 180): String {
    val firstLine = errorMessage.lineSequence()
        .map { it.trim() }
        .firstOrNull { it.isNotEmpty() }
        ?: errorMessage.trim()
    if (firstLine.length <= maxChars) {
        return firstLine
    }
    return firstLine.substring(0, maxChars)
}

private fun nowUtcIso(): String = formatUtcIso(System.currentTimeMillis())

private fun formatUtcIso(epochMs: Long): String {
    val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    format.timeZone = TimeZone.getTimeZone("UTC")
    return format.format(Date(epochMs))
}
