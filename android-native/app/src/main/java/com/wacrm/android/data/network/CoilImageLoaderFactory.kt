package com.wacrm.android.data.network

import android.content.Context
import coil.ImageLoader
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient

/**
 * Creates a Coil [ImageLoader] that attaches `Authorization: Bearer <accessToken>`
 * exclusively for requests matching the wacrm backend's scheme, host, and port
 * (e.g. `/api/whatsapp/media/{id}`), leaving Supabase Storage and third-party URLs unauthenticated.
 */
object CoilImageLoaderFactory {

    fun create(
        context: Context,
        apiBaseUrl: String,
        accessTokenProvider: () -> String?,
    ): ImageLoader {
        val apiUrl = apiBaseUrl.trim().toHttpUrlOrNull()

        val okHttpClient = OkHttpClient.Builder()
            .addInterceptor { chain ->
                val request = chain.request()
                val shouldAttachAuth = apiUrl != null &&
                    request.url.scheme.equals(apiUrl.scheme, ignoreCase = true) &&
                    request.url.host.equals(apiUrl.host, ignoreCase = true) &&
                    request.url.port == apiUrl.port
                val token = if (shouldAttachAuth) accessTokenProvider() else null

                val nextRequest = if (!token.isNullOrBlank()) {
                    request.newBuilder()
                        .header("Authorization", "Bearer $token")
                        .build()
                } else {
                    request
                }
                chain.proceed(nextRequest)
            }
            .build()

        return ImageLoader.Builder(context.applicationContext)
            .okHttpClient(okHttpClient)
            .crossfade(true)
            .build()
    }
}
