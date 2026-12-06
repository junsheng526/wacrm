package com.wacrm.android.di

import android.content.Context
import coil.ImageLoader
import com.wacrm.android.BuildConfig
import com.wacrm.android.data.network.CoilImageLoaderFactory
import com.wacrm.android.data.network.EncryptedSessionManager
import com.wacrm.android.data.network.WacrmApiClient
import com.wacrm.android.data.repository.AuthRepository
import com.wacrm.android.data.repository.ChatRepository
import com.wacrm.android.data.repository.ContactBookingRepository
import com.wacrm.android.data.repository.DeviceTokenRepository
import com.wacrm.android.data.repository.InboxRepository
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.createSupabaseClient
import io.github.jan.supabase.postgrest.Postgrest
import io.github.jan.supabase.realtime.Realtime
import io.github.jan.supabase.serializer.KotlinXSerializer
import io.github.jan.supabase.storage.Storage
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json

/**
 * Manual dependency injection container scoped to [com.wacrm.android.WacrmApplication].
 */
class AppContainer(context: Context) {

    private val appContext: Context = context.applicationContext

    val isConfigured: Boolean =
        BuildConfig.SUPABASE_URL.isNotBlank() &&
            BuildConfig.SUPABASE_ANON_KEY.isNotBlank()

    @OptIn(ExperimentalSerializationApi::class)
    val json: Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
    }

    val sessionManager: EncryptedSessionManager by lazy {
        EncryptedSessionManager(context = appContext, json = json)
    }

    val supabaseClient: SupabaseClient by lazy {
        val url = BuildConfig.SUPABASE_URL.trim().ifBlank { PLACEHOLDER_SUPABASE_URL }
        val key = BuildConfig.SUPABASE_ANON_KEY.trim().ifBlank { PLACEHOLDER_SUPABASE_KEY }
        createSupabaseClient(
            supabaseUrl = url,
            supabaseKey = key,
        ) {
            defaultSerializer = KotlinXSerializer(json)
            install(Auth) {
                sessionManager = this@AppContainer.sessionManager
            }
            install(Postgrest)
            install(Realtime)
            install(Storage)
        }
    }

    val httpClient: HttpClient by lazy {
        HttpClient(OkHttp) {
            install(ContentNegotiation) {
                json(json)
            }
        }
    }

    val apiClient: WacrmApiClient by lazy {
        WacrmApiClient(
            httpClient = httpClient,
            json = json,
            baseUrl = BuildConfig.API_BASE_URL,
            accessTokenProvider = { supabaseClient.auth.currentSessionOrNull()?.accessToken },
        )
    }

    val imageLoader: ImageLoader by lazy {
        CoilImageLoaderFactory.create(
            context = appContext,
            apiBaseUrl = BuildConfig.API_BASE_URL,
            accessTokenProvider = { supabaseClient.auth.currentSessionOrNull()?.accessToken },
        )
    }

    val deviceTokenRepository: DeviceTokenRepository by lazy {
        DeviceTokenRepository(context = appContext, supabase = supabaseClient)
    }

    val authRepository: AuthRepository by lazy {
        AuthRepository(
            supabase = supabaseClient,
            deviceTokenRepository = deviceTokenRepository,
        )
    }

    val inboxRepository: InboxRepository by lazy {
        InboxRepository(
            supabase = supabaseClient,
            apiClient = apiClient,
        )
    }

    val chatRepository: ChatRepository by lazy {
        ChatRepository(
            supabase = supabaseClient,
            apiClient = apiClient,
        )
    }

    val contactBookingRepository: ContactBookingRepository by lazy {
        ContactBookingRepository(
            supabase = supabaseClient,
            apiClient = apiClient,
        )
    }

    private companion object {
        const val PLACEHOLDER_SUPABASE_URL = "https://placeholder.supabase.co"
        const val PLACEHOLDER_SUPABASE_KEY = "placeholder-anon-key"
    }
}
