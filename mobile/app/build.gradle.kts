plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Apply Google Services plugin only when real google-services.json is supplied (never fake creds)
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

android {
    namespace = "com.tropaai.mobile"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.tropaai.mobile"
        minSdk = 26
        targetSdk = 35
        versionCode = (System.getenv("ANDROID_VERSION_CODE")?.toIntOrNull()) ?: 520
        versionName = System.getenv("ANDROID_VERSION_NAME") ?: "5.2.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables { useSupportLibrary = true }

        // Official existing website & backend relay URL (never invents a new domain).
        // Empty env vars from unset optional GitHub Secrets fall back cleanly.
        val defaultOfficialUrl = "https://ais-pre-iztdgrl6nqzbgxv5w62b6r-198965435586.us-west2.run.app"
        val rawSiteUrl = System.getenv("TROPA_SITE_URL")?.trim().takeUnless { it.isNullOrEmpty() }
            ?: defaultOfficialUrl
        val rawApiBaseUrl = System.getenv("TROPA_API_BASE_URL")?.trim().takeUnless { it.isNullOrEmpty() }
            ?: rawSiteUrl

        fun validateHttpsUrl(name: String, raw: String): String {
            val normalized = raw.trim().trimEnd('/')
            if (!normalized.startsWith("https://")) {
                throw GradleException("$name must be a valid https:// URL (got: $normalized)")
            }
            return normalized
        }

        val siteUrl = validateHttpsUrl("TROPA_SITE_URL", rawSiteUrl)
        val apiBaseUrl = validateHttpsUrl("TROPA_API_BASE_URL", rawApiBaseUrl)

        // Optional override; when blank, runtime reads @string/default_web_client_id generated from google-services.json.
        val googleWebClientId = System.getenv("TROPA_GOOGLE_WEB_CLIENT_ID")?.trim().orEmpty()

        fun quoteForBuildConfig(value: String): String =
            "\"${value.replace("\\", "\\\\").replace("\"", "\\\"")}\""

        buildConfigField("String", "TROPA_SITE_URL", quoteForBuildConfig(siteUrl))
        buildConfigField("String", "TROPA_API_BASE_URL", quoteForBuildConfig(apiBaseUrl))
        buildConfigField("String", "TROPA_TERMS_VERSION", "\"2026-12-23-v1\"")
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", quoteForBuildConfig(googleWebClientId))
    }

    signingConfigs {
        val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
        if (!keystorePath.isNullOrBlank() && file(keystorePath).exists()) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val releaseSign = signingConfigs.findByName("release")
            if (releaseSign != null) {
                signingConfig = releaseSign
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    androidTestImplementation(composeBom)

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.navigation:navigation-compose:2.8.5")

    // Encrypted local token storage (Android Keystore)
    implementation("androidx.security:security-crypto:1.1.0-alpha06")

    // Official Custom Tabs for website account recovery
    implementation("androidx.browser:browser:1.8.0")

    // Official WorkManager for deferrable background sync
    implementation("androidx.work:work-runtime-ktx:2.10.0")

    // Networking & JSON
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Firebase Auth + Google Credential Manager (shares same Firebase project as Desktop)
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-auth")
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")

    testImplementation("junit:junit:4.13.2")
}
