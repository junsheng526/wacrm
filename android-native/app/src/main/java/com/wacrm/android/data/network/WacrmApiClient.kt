package com.wacrm.android.data.network

import com.wacrm.android.data.model.AccountInfoResponse
import com.wacrm.android.data.model.AccountMember
import com.wacrm.android.data.model.ApiErrorResponse
import com.wacrm.android.data.model.Booking
import com.wacrm.android.data.model.BookingResponse
import com.wacrm.android.data.model.BookingSlotsResponse
import com.wacrm.android.data.model.BookingsResponse
import com.wacrm.android.data.model.ContactTagMutationRequest
import com.wacrm.android.data.model.CreateBookingRequest
import com.wacrm.android.data.model.MembersResponse
import com.wacrm.android.data.model.SendMessageRequest
import com.wacrm.android.data.model.SendMessageResponse
import com.wacrm.android.data.model.ToggleAiAutoreplyRequest
import com.wacrm.android.data.model.ToggleAiAutoreplyResponse
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import kotlinx.serialization.json.Json

class WacrmApiException(
    val statusCode: Int,
    override val message: String,
    val code: String? = null,
) : Exception(message)

/**
 * Authenticated Ktor client targeting the Next.js wacrm backend API routes
 * using `Authorization: Bearer <supabase_access_token>`.
 */
class WacrmApiClient(
    private val httpClient: HttpClient,
    private val json: Json,
    baseUrl: String,
    private val accessTokenProvider: suspend () -> String?,
) {
    val normalizedBaseUrl: String = baseUrl.trim().trimEnd('/')

    suspend fun sendMessage(request: SendMessageRequest): SendMessageResponse {
        val response = authorizedPost("/api/whatsapp/send") {
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        return parseOrThrow(response)
    }

    suspend fun toggleAiAutoreply(
        conversationId: String,
        paused: Boolean,
        assignToMe: Boolean? = null,
    ): ToggleAiAutoreplyResponse {
        val response = authorizedPost("/api/ai/autoreply/$conversationId") {
            contentType(ContentType.Application.Json)
            setBody(ToggleAiAutoreplyRequest(paused = paused, assignToMe = assignToMe))
        }
        return parseOrThrow(response)
    }

    suspend fun getBookings(
        contactId: String? = null,
        tab: String = "upcoming",
    ): List<Booking> {
        val response = authorizedGet("/api/bookings") {
            parameter("tab", tab)
            if (!contactId.isNullOrBlank()) {
                parameter("contactId", contactId)
            }
        }
        return parseOrThrow<BookingsResponse>(response).bookings
    }

    suspend fun getAvailableSlots(
        date: String,
        excludeBookingId: String? = null,
    ): BookingSlotsResponse {
        val response = authorizedGet("/api/bookings/slots") {
            parameter("date", date)
            if (!excludeBookingId.isNullOrBlank()) {
                parameter("excludeBookingId", excludeBookingId)
            }
        }
        return parseOrThrow(response)
    }

    suspend fun createBooking(request: CreateBookingRequest): Booking {
        val response = authorizedPost("/api/bookings") {
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        return parseOrThrow<BookingResponse>(response).booking
    }

    suspend fun cancelBooking(bookingId: String): Booking {
        val response = authorizedDelete("/api/bookings/$bookingId")
        return parseOrThrow<BookingResponse>(response).booking
    }

    suspend fun getAccountMembers(): List<AccountMember> {
        val response = authorizedGet("/api/account/members")
        return parseOrThrow<MembersResponse>(response).members
    }

    suspend fun getAccountInfo(): AccountInfoResponse {
        val response = authorizedGet("/api/account")
        return parseOrThrow(response)
    }

    suspend fun addContactTag(contactId: String, tagId: String) {
        val response = authorizedPost("/api/contacts/$contactId/tags") {
            contentType(ContentType.Application.Json)
            setBody(ContactTagMutationRequest(tagId = tagId))
        }
        ensureSuccess(response)
    }

    suspend fun removeContactTag(contactId: String, tagId: String) {
        val response = authorizedDelete("/api/contacts/$contactId/tags") {
            contentType(ContentType.Application.Json)
            setBody(ContactTagMutationRequest(tagId = tagId))
        }
        ensureSuccess(response)
    }

    fun resolveMediaUrl(rawMediaUrl: String?): String? {
        val raw = rawMediaUrl?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (raw.startsWith("https://", ignoreCase = true) ||
            raw.startsWith("http://", ignoreCase = true)
        ) {
            return raw
        }
        if (normalizedBaseUrl.isBlank()) return null
        return if (raw.startsWith("/")) {
            "$normalizedBaseUrl$raw"
        } else {
            "$normalizedBaseUrl/api/whatsapp/media/$raw"
        }
    }

    private suspend fun authorizedGet(
        path: String,
        block: HttpRequestBuilder.() -> Unit = {},
    ): HttpResponse {
        val url = requireEndpointUrl(path)
        val token = requireAccessToken()
        return httpClient.get(url) {
            header(HttpHeaders.Authorization, "Bearer $token")
            block()
        }
    }

    private suspend fun authorizedPost(
        path: String,
        block: HttpRequestBuilder.() -> Unit = {},
    ): HttpResponse {
        val url = requireEndpointUrl(path)
        val token = requireAccessToken()
        return httpClient.post(url) {
            header(HttpHeaders.Authorization, "Bearer $token")
            block()
        }
    }

    private suspend fun authorizedDelete(
        path: String,
        block: HttpRequestBuilder.() -> Unit = {},
    ): HttpResponse {
        val url = requireEndpointUrl(path)
        val token = requireAccessToken()
        return httpClient.delete(url) {
            header(HttpHeaders.Authorization, "Bearer $token")
            block()
        }
    }

    private fun requireEndpointUrl(path: String): String {
        if (normalizedBaseUrl.isBlank()) {
            throw WacrmApiException(
                statusCode = 0,
                message = "API_BASE_URL is not configured in local.properties",
            )
        }
        return "$normalizedBaseUrl${if (path.startsWith("/")) path else "/$path"}"
    }

    private suspend fun requireAccessToken(): String {
        return accessTokenProvider()?.takeIf { it.isNotBlank() }
            ?: throw WacrmApiException(
                statusCode = 401,
                message = "Not authenticated. Please sign in again.",
            )
    }

    private suspend inline fun <reified T> parseOrThrow(response: HttpResponse): T {
        ensureSuccess(response)
        return response.body()
    }

    private suspend fun ensureSuccess(response: HttpResponse) {
        if (response.status.isSuccess()) return
        val rawBody = runCatching { response.bodyAsText() }.getOrNull().orEmpty()
        val parsed = runCatching {
            json.decodeFromString(ApiErrorResponse.serializer(), rawBody)
        }.getOrNull()
        val message = parsed?.error?.takeIf { it.isNotBlank() }
            ?: "API request failed (${response.status.value})"
        throw WacrmApiException(
            statusCode = response.status.value,
            message = message,
            code = parsed?.code,
        )
    }
}
