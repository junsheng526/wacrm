package com.wacrm.android.data.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
data class SendMessageRequest(
    @SerialName("conversation_id")
    val conversationId: String? = null,
    @SerialName("contact_id")
    val contactId: String? = null,
    @SerialName("message_type")
    val messageType: String,
    @SerialName("content_text")
    val contentText: String? = null,
    @SerialName("media_url")
    val mediaUrl: String? = null,
    val filename: String? = null,
    @SerialName("template_name")
    val templateName: String? = null,
    @SerialName("template_language")
    val templateLanguage: String? = null,
    @SerialName("template_params")
    val templateParams: List<String>? = null,
    @SerialName("interactive_payload")
    val interactivePayload: JsonElement? = null,
    @SerialName("reply_to_message_id")
    val replyToMessageId: String? = null,
)

@Serializable
data class SendMessageResponse(
    val success: Boolean = false,
    @SerialName("message_id")
    val messageId: String? = null,
    val message: Message? = null,
    @SerialName("whatsapp_message_id")
    val whatsappMessageId: String? = null,
    val error: String? = null,
)

@Serializable
data class ToggleAiAutoreplyRequest(
    val paused: Boolean,
    @SerialName("assign_to_me")
    val assignToMe: Boolean? = null,
)

@Serializable
data class ToggleAiAutoreplyResponse(
    val success: Boolean = false,
    val paused: Boolean = false,
    val error: String? = null,
)

@Serializable
data class BookingsResponse(
    val bookings: List<Booking> = emptyList(),
)

@Serializable
data class CreateBookingRequest(
    @SerialName("contact_id")
    val contactId: String,
    @SerialName("conversation_id")
    val conversationId: String? = null,
    @SerialName("assigned_user_id")
    val assignedUserId: String? = null,
    val title: String,
    @SerialName("customer_name")
    val customerName: String,
    @SerialName("customer_phone")
    val customerPhone: String? = null,
    @SerialName("customer_email")
    val customerEmail: String? = null,
    @SerialName("start_time")
    val startTime: String,
    @SerialName("end_time")
    val endTime: String? = null,
    val timezone: String? = null,
    @SerialName("location_or_link")
    val locationOrLink: String? = null,
    val notes: String? = null,
)

@Serializable
data class BookingResponse(
    val booking: Booking,
)

@Serializable
data class MembersResponse(
    val members: List<AccountMember> = emptyList(),
)

@Serializable
data class AccountInfoResponse(
    val account: Account,
    val role: String = "viewer",
)

@Serializable
data class ContactTagMutationRequest(
    @SerialName("tag_id")
    val tagId: String,
)

@Serializable
data class ApiErrorResponse(
    val error: String? = null,
    val code: String? = null,
)
