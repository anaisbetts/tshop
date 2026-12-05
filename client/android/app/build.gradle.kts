import groovy.json.JsonSlurper
import java.util.Base64
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "dev.anais.tshop"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "dev.anais.tshop"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = gitCommitCount()
        versionName = rootPackageVersion()
        manifestPlaceholders["appLabel"] = "tShop"
    }

    signingConfigs {
        create("release") {
            val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (!keystorePath.isNullOrBlank()) {
                storeFile = rootProject.file(keystorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")?.takeIf { it.isNotBlank() }
                    ?: error("ANDROID_KEYSTORE_PASSWORD is required when ANDROID_KEYSTORE_PATH is set")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")?.takeIf { it.isNotBlank() }
                    ?: error("ANDROID_KEY_ALIAS is required when ANDROID_KEYSTORE_PATH is set")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")?.takeIf { it.isNotBlank() }
                    ?: error("ANDROID_KEY_PASSWORD is required when ANDROID_KEYSTORE_PATH is set")
            }
        }
    }

    val tshopChannel = resolveTshopChannel()

    buildTypes {
        debug {
            applicationIdSuffix = ".dev"
            manifestPlaceholders["appLabel"] = "tShop Dev"
        }
        release {
            when (tshopChannel) {
                "staging" -> {
                    applicationIdSuffix = ".staging"
                    versionNameSuffix = "-staging"
                    manifestPlaceholders["appLabel"] = "tShop Staging"
                }
                "dev" -> {
                    applicationIdSuffix = ".dev"
                    versionNameSuffix = "-dev"
                    manifestPlaceholders["appLabel"] = "tShop Dev"
                }
                else -> {
                    manifestPlaceholders["appLabel"] = "tShop"
                }
            }
            val releaseSigning = signingConfigs.getByName("release")
            signingConfig = if (releaseSigning.storeFile != null) {
                releaseSigning
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}

// Needs full history: a shallow clone makes the count (and so versionCode) go backwards.
fun gitCommitCount(): Int =
    providers.exec { commandLine("git", "rev-list", "--count", "HEAD") }
        .standardOutput.asText.get().trim().toInt()

fun rootPackageVersion(): String {
    val json = JsonSlurper().parseText(
        rootProject.file("../../package.json").readText()
    ) as Map<*, *>
    return (json["version"] as? String)?.takeIf { it.isNotBlank() }
        ?: error("No \"version\" field in package.json")
}

fun resolveTshopChannel(): String? {
    val rawDefines = project.findProperty("dart-defines") as? String ?: return null
    val defines = rawDefines
        .split(",")
        .mapNotNull { entry ->
            val trimmed = entry.trim()
            if (trimmed.isEmpty()) return@mapNotNull null
            val decoded = String(Base64.getDecoder().decode(trimmed), Charsets.UTF_8)
            val eqIndex = decoded.indexOf('=')
            if (eqIndex <= 0) null else decoded.substring(0, eqIndex) to decoded.substring(eqIndex + 1)
        }
        .toMap()
    val channel = defines["TSHOP_CHANNEL"]?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
        ?: return null
    if (channel !in setOf("dev", "staging", "release")) {
        throw GradleException("Unknown TSHOP_CHANNEL \"$channel\". Expected dev, staging, or release.")
    }
    return channel
}
