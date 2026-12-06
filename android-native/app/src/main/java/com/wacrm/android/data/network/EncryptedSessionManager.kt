package com.wacrm.android.data.network

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import io.github.jan.supabase.auth.SessionManager
import io.github.jan.supabase.auth.user.UserSession
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import java.util.concurrent.atomic.AtomicReference

/**
 * Persists Supabase [UserSession] in AES-256-GCM EncryptedSharedPreferences
 * with automatic recovery if the Android Keystore entry becomes unreadable,
 * falling back to in-memory storage if Keystore is unavailable on a device.
 */
class EncryptedSessionManager(
    context: Context,
    private val json: Json,
) : SessionManager {

    private val appContext = context.applicationContext
    private val memoryFallback = AtomicReference<String?>(null)

    private val encryptedPrefs: SharedPreferences? by lazy {
        createEncryptedPrefsOrNull()
    }

    private fun createEncryptedPrefsOrNull(): SharedPreferences? {
        return runCatching { buildEncryptedPrefs() }
            .recoverCatching {
                appContext.deleteSharedPreferences(PREFS_NAME)
                buildEncryptedPrefs()
            }
            .getOrNull()
    }

    private fun buildEncryptedPrefs(): SharedPreferences {
        val masterKey = MasterKey.Builder(appContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        return EncryptedSharedPreferences.create(
            appContext,
            PREFS_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    override suspend fun saveSession(session: UserSession) {
        withContext(Dispatchers.IO) {
            val encoded = json.encodeToString(UserSession.serializer(), session)
            val prefs = encryptedPrefs
            if (prefs != null) {
                prefs.edit().putString(KEY_SESSION, encoded).apply()
            } else {
                memoryFallback.set(encoded)
            }
        }
    }

    override suspend fun loadSession(): UserSession? = withContext(Dispatchers.IO) {
        val raw = encryptedPrefs?.getString(KEY_SESSION, null) ?: memoryFallback.get()
        if (raw.isNullOrBlank()) return@withContext null

        runCatching {
            json.decodeFromString(UserSession.serializer(), raw)
        }.onFailure {
            clearStoredSession()
        }.getOrNull()
    }

    override suspend fun deleteSession() {
        withContext(Dispatchers.IO) {
            clearStoredSession()
        }
    }

    private fun clearStoredSession() {
        memoryFallback.set(null)
        encryptedPrefs?.edit()?.remove(KEY_SESSION)?.apply()
    }

    companion object {
        private const val PREFS_NAME = "wacrm_secure_auth"
        private const val KEY_SESSION = "supabase_user_session"
    }
}
