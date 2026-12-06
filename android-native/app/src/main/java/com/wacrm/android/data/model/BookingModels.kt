package com.wacrm.android.data.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class Booking(
    val id: String,
    @SerialName("account_id")
    val accountId: String = "",
    @SerialName("contact_id")
    val contactId: String,
    @SerialName("conversation_id")
    val conversationId: String? = null,
    @SerialName("assigned_user_id")
    val assignedUserId: String? = null,
    val title: String,
    @SerialName("customer_name")
    val customerName: String = "",
    @SerialName("customer_phone")
    val customerPhone: String? = null,
    @SerialName("customer_email")
    val customerEmail: String? = null,
    @SerialName("start_time")
    val startTime: String,
    @SerialName("end_time")
    val endTime: String,
    val timezone: String = "Asia/Kuala_Lumpur",
    val status: String = "confirmed",
    @SerialName("booked_by")
    val bookedBy: String = "staff",
    @SerialName("google_event_id")
    val googleEventId: String? = null,
    @SerialName("meet_link")
    val meetLink: String? = null,
    @SerialName("location_or_link")
    val locationOrLink: String? = null,
    val notes: String? = null,
    @SerialName("reminder_sent_at")
    val reminderSentAt: String? = null,
    @SerialName("created_at")
    val createdAt: String = "",
    @SerialName("updated_at")
    val updatedAt: String = "",
    val contact: Contact? = null,
)

@Serializable
data class AvailableSlot(
    val start: String,
    val end: String,
    val label: String,
)

@Serializable
data class BookingSlotsResponse(
    val date: String,
    val timezone: String = "UTC",
    val enabled: Boolean = true,
    val slotDurationMinutes: Int = 30,
    val slots: List<AvailableSlot> = emptyList(),
)
