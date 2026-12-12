package dev.anais.tshop

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PServiceLogcatTest {
    @Test
    fun buildsRootLogcatScriptTargetingAppUidAndCrashBuffer() {
        val script = buildLogcatScript(
            outPath = "/data/user/0/dev.anais.tshop/cache/tshop_logcat_123.log",
            uid = 10234,
            maxLines = 800,
            crashLines = 250,
        )

        assertTrue(script.startsWith("#!/system/bin/sh\n"))
        assertTrue(script.contains("OUT='/data/user/0/dev.anais.tshop/cache/tshop_logcat_123.log'"))
        assertTrue(script.contains("logcat -b main,system,crash -d -v threadtime --uid=10234 -t 800"))
        assertTrue(script.contains("logcat -b crash -d -v threadtime --uid=10234 -t 250"))
        assertFalse(script.contains("fallback logcat"))
        assertTrue(script.contains("echo 'ERR:uid-scoped logcat failed'"))
        assertTrue(script.contains("echo 'OK'"))
        assertTrue(script.contains("echo 'ERR:empty logcat output'"))
    }

    @Test
    fun buildsRootInstallScriptStreamingApkThroughStdin() {
        val script = buildInstallScript(
            apkPath = "/data/user/0/dev.anais.tshop/cache/app.apk",
            apkSize = 12345L,
        )

        assertTrue(script.startsWith("#!/system/bin/sh\n"))
        assertTrue(
            script.contains(
                "OUT=\$(cat '/data/user/0/dev.anais.tshop/cache/app.apk' | pm install -r -d -S 12345 2>&1)",
            ),
        )
        assertTrue(script.contains("echo 'OK'"))
        assertTrue(script.contains("echo \"ERR:\$LAST\""))
        assertTrue(script.contains("grep -v '^[ ]*\$'"))
    }

    @Test
    fun installScriptEscapesSingleQuotesInApkPath() {
        val script = buildInstallScript("/tmp/it's.apk", 10L)
        assertTrue(script.contains("cat '/tmp/it'\\''s.apk'"))
    }

    @Test
    fun clampsScriptLineLimitsAndEscapesSingleQuotesInOutputPath() {
        val script = buildLogcatScript(
            outPath = "/tmp/it's/out.log",
            uid = -5,
            maxLines = 99_999,
            crashLines = 1,
        )

        assertTrue(script.contains("OUT='/tmp/it'\\''s/out.log'"))
        assertTrue(script.contains("--uid=0 -t 5000"))
        assertTrue(script.contains("logcat -b crash -d -v threadtime --uid=0 -t 50"))
        assertFalse(script.contains("fallback logcat"))
    }

    @Test
    fun tailUtf8TextKeepsMostRecentCompleteLinesWithoutBreakingMultibyteChars() {
        val input = "line-1\nline-2\nline-3-émoji-🔥\nline-4-end\n"
        val bytes = input.toByteArray(Charsets.UTF_8)

        assertEquals(input, tailUtf8Text(bytes, bytes.size + 10))

        val tailed = tailUtf8Text(bytes, 24)
        assertTrue(tailed.endsWith("line-4-end\n"))
        assertFalse(tailed.contains("\uFFFD"))
        assertTrue(tailed.toByteArray(Charsets.UTF_8).size <= 24)
    }

    @Test
    fun buildCrashSummaryExtractsFirstNonEmptyLineAndTruncates() {
        assertEquals(
            "NullPointerException: boom",
            buildCrashSummary("\n  NullPointerException: boom \n  at foo.Bar.baz(Bar.kt:12)"),
        )
        val longLine = "A".repeat(250)
        assertEquals(180, buildCrashSummary(longLine).length)
    }
}
