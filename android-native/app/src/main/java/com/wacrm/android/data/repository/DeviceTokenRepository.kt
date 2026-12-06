package com.wacrm.android.data.repository

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.wacrm.android.data.model.DeviceTokenUpsertPayload
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.wacrmDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "wacrm_preferences",
)

class DeviceTokenRepository(
    context: Context,
    private val supabase: SupabaseClient,
) {
    private val dataStore = context.applicationContext.wacrmDataStore

    val notificationsEnabledFlow: Flow<Boolean> = dataStore.data.map { prefs ->
        prefs[KEY_NOTIFICATIONS_ENABLED] ?: true
    }

    val selectedAccountIdFlow: Flow<String?> = dataStore.data.map { prefs ->
        prefs[KEY_SELECTED_ACCOUNT_ID]
    }

    val lastFcmTokenFlow: Flow<String?> = dataStore.data.map { prefs ->
        prefs[KEY_LAST_FCM_TOKEN]
    }

    suspend fun getSelectedAccountId(): String? = selectedAccountIdFlow.first()

    suspend fun setSelectedAccountId(accountId: String?) {
        dataStore.edit { prefs ->
            if (accountId.isNullOrBlank()) {
                prefs.remove(KEY_SELECTED_ACCOUNT_ID)
            } else {
                prefs[KEY_SELECTED_ACCOUNT_ID] = accountId
            }
        }
    }

    suspend fun setNotificationsEnabled(enabled: Boolean) {
        dataStore.edit { prefs ->
            prefs[KEY_NOTIFICATIONS_ENABLED] = enabled
        }
    }

    suspend fun saveLastFcmToken(token: String) {
        if (token.isBlank()) return
        dataStore.edit { prefs ->
            prefs[KEY_LAST_FCM_TOKEN] = token
        }
    }

    suspend fun getLastFcmToken(): String? = lastFcmTokenFlow.first()

    suspend fun registerDeviceToken(
        userId: String,
        accountId: String,
        token: String,
    ): Result<Unit> = runCatching {
        require(userId.isNotBlank()) { "userId is required" }
        require(accountId.isNotBlank()) { "accountId is required" }
        require(token.isNotBlank()) { "FCM token is required" }

        saveLastFcmToken(token)
        supabase.from("device_tokens").upsert(
            DeviceTokenUpsertPayload(
                userId = userId,
                accountId = accountId,
                token = token,
                platform = "android",
            ),
        ) {
            onConflict = "user_id,token"
        }
        Unit
    }

    suspend fun unregisterDeviceToken(
        userId: String,
        token: String? = null,
    ): Result<Unit> = runCatching {
        val targetToken = token?.takeIf { it.isNotBlank() } ?: getLastFcmToken()
        if (userId.isBlank() || targetToken.isNullOrBlank()) return@runCatching

        supabase.from("device_tokens").delete {
            filter {
                eq("user_id", userId)
                eq("token", targetToken)
            }
        }
        dataStore.edit { prefs ->
            prefs.remove(KEY_LAST_FCM_TOKEN)
        }
    }

    private companion object {
        val KEY_NOTIFICATIONS_ENABLED = booleanPreferencesKey("notifications_enabled")
        val KEY_LAST_FCM_TOKEN = stringPreferencesKey("last_fcm_token")
        val KEY_SELECTED_ACCOUNT_ID = stringPreferencesKey("selected_account_id")
    }
}
