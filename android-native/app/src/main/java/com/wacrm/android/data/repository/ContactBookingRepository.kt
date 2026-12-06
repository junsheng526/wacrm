package com.wacrm.android.data.repository

import com.wacrm.android.data.model.Booking
import com.wacrm.android.data.model.BookingSlotsResponse
import com.wacrm.android.data.model.Contact
import com.wacrm.android.data.model.ContactNote
import com.wacrm.android.data.model.ContactNoteInsertPayload
import com.wacrm.android.data.model.ContactTag
import com.wacrm.android.data.model.CreateBookingRequest
import com.wacrm.android.data.model.Tag
import com.wacrm.android.data.network.WacrmApiClient
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order

class ContactBookingRepository(
    private val supabase: SupabaseClient,
    private val apiClient: WacrmApiClient,
) {
    suspend fun getContact(contactId: String): Result<Contact?> = runCatching {
        supabase.from("contacts")
            .select(Columns.raw("*, contact_tags(tags(*))")) {
                filter {
                    eq("id", contactId)
                }
            }
            .decodeSingleOrNull<Contact>()
    }

    suspend fun updateContact(
        contactId: String,
        name: String?,
        email: String?,
        company: String? = null,
    ): Result<Contact> = runCatching {
        supabase.from("contacts")
            .update(
                {
                    if (name.isNullOrBlank()) setToNull("name") else set("name", name.trim())
                    if (email.isNullOrBlank()) setToNull("email") else set("email", email.trim())
                    if (company != null) {
                        if (company.isBlank()) setToNull("company") else set("company", company.trim())
                    }
                },
            ) {
                filter {
                    eq("id", contactId)
                }
                select()
            }
            .decodeSingle<Contact>()
    }

    suspend fun getAllTags(accountId: String): Result<List<Tag>> = runCatching {
        supabase.from("tags")
            .select {
                filter {
                    eq("account_id", accountId)
                }
                order(column = "name", order = Order.ASCENDING)
            }
            .decodeList<Tag>()
    }

    suspend fun getContactTags(contactId: String): Result<List<Tag>> = runCatching {
        supabase.from("contact_tags")
            .select(Columns.raw("id, contact_id, tag_id, tags(*)")) {
                filter {
                    eq("contact_id", contactId)
                }
            }
            .decodeList<ContactTag>()
            .mapNotNull { it.tags }
    }

    suspend fun addContactTag(contactId: String, tagId: String): Result<Unit> = runCatching {
        apiClient.addContactTag(contactId = contactId, tagId = tagId)
    }

    suspend fun removeContactTag(contactId: String, tagId: String): Result<Unit> = runCatching {
        apiClient.removeContactTag(contactId = contactId, tagId = tagId)
    }

    suspend fun getContactNotes(contactId: String): Result<List<ContactNote>> = runCatching {
        supabase.from("contact_notes")
            .select {
                filter {
                    eq("contact_id", contactId)
                }
                order(column = "created_at", order = Order.ASCENDING)
            }
            .decodeList<ContactNote>()
    }

    suspend fun addContactNote(
        accountId: String,
        contactId: String,
        userId: String,
        noteText: String,
    ): Result<ContactNote> = runCatching {
        require(accountId.isNotBlank()) { "accountId is required" }
        val trimmed = noteText.trim()
        require(trimmed.isNotEmpty()) { "Note text cannot be empty" }
        supabase.from("contact_notes")
            .insert(
                ContactNoteInsertPayload(
                    accountId = accountId,
                    contactId = contactId,
                    userId = userId,
                    noteText = trimmed,
                ),
            ) {
                select()
            }
            .decodeSingle<ContactNote>()
    }

    suspend fun getBookings(
        contactId: String? = null,
        tab: String = "upcoming",
    ): Result<List<Booking>> = runCatching {
        apiClient.getBookings(contactId = contactId, tab = tab)
    }

    suspend fun getAvailableSlots(
        date: String,
        excludeBookingId: String? = null,
    ): Result<BookingSlotsResponse> = runCatching {
        apiClient.getAvailableSlots(date = date, excludeBookingId = excludeBookingId)
    }

    suspend fun createBooking(request: CreateBookingRequest): Result<Booking> = runCatching {
        apiClient.createBooking(request)
    }

    suspend fun cancelBooking(bookingId: String): Result<Booking> = runCatching {
        apiClient.cancelBooking(bookingId)
    }
}
