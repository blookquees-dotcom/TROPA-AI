package com.tropaai.mobile.data

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * Stores sensitive device tokens & session metadata using Android Keystore encryption.
 * Never persists passwords or tokens in plaintext SharedPreferences.
 */
class SecureStore(context: Context) {
    private val prefs = EncryptedSharedPreferences.create(
        context,
        "tropa_ai_secure_store",
        MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    var deviceId: String?
        get() = prefs.getString("device_id", null)
        set(value) = prefs.edit().putString("device_id", value).apply()

    var accessToken: String?
        get() = prefs.getString("access_token", null)
        set(value) = prefs.edit().putString("access_token", value).apply()

    var refreshToken: String?
        get() = prefs.getString("refresh_token", null)
        set(value) = prefs.edit().putString("refresh_token", value).apply()

    var pairedPcId: String?
        get() = prefs.getString("paired_pc_id", null)
        set(value) = prefs.edit().putString("paired_pc_id", value).apply()

    var pairedPcName: String?
        get() = prefs.getString("paired_pc_name", null)
        set(value) = prefs.edit().putString("paired_pc_name", value).apply()

    var pairedPcOsLabel: String?
        get() = prefs.getString("paired_pc_os_label", null)
        set(value) = prefs.edit().putString("paired_pc_os_label", value).apply()

    var pairedPcManufacturer: String?
        get() = prefs.getString("paired_pc_manufacturer", null)
        set(value) = prefs.edit().putString("paired_pc_manufacturer", value).apply()

    var pairedPcModel: String?
        get() = prefs.getString("paired_pc_model", null)
        set(value) = prefs.edit().putString("paired_pc_model", value).apply()

    var locationSharingEnabled: Boolean
        get() = prefs.getBoolean("location_sharing_enabled", false)
        set(value) = prefs.edit().putBoolean("location_sharing_enabled", value).apply()

    var lastLocationUpdatedAt: String?
        get() = prefs.getString("last_location_updated_at", null)
        set(value) = prefs.edit().putString("last_location_updated_at", value).apply()

    var acceptedTermsVersion: String?
        get() = prefs.getString("accepted_terms_version", null)
        set(value) = prefs.edit().putString("accepted_terms_version", value).apply()

    var accountId: String?
        get() = prefs.getString("account_id", null)
        set(value) = prefs.edit().putString("account_id", value).apply()

    var accountEmail: String?
        get() = prefs.getString("account_email", null)
        set(value) = prefs.edit().putString("account_email", value).apply()

    // Opt-in foreground wake word ("Tropa") — NEVER enabled silently without user consent
    var wakeWordEnabled: Boolean
        get() = prefs.getBoolean("wake_word_enabled", false)
        set(value) = prefs.edit().putBoolean("wake_word_enabled", value).apply()

    // Simultaneous sentence-by-sentence streaming voice reply on Android
    var autoSpeakEnabled: Boolean
        get() = prefs.getBoolean("auto_speak_enabled", true)
        set(value) = prefs.edit().putBoolean("auto_speak_enabled", value).apply()

    fun clearPairing() {
        prefs.edit()
            .remove("device_id")
            .remove("access_token")
            .remove("refresh_token")
            .remove("paired_pc_id")
            .remove("paired_pc_name")
            .remove("paired_pc_os_label")
            .remove("paired_pc_manufacturer")
            .remove("paired_pc_model")
            .remove("location_sharing_enabled")
            .remove("last_location_updated_at")
            .apply()
    }

    fun clearAll() {
        prefs.edit().clear().apply()
    }
}
