package com.wacrm.android.data.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class Tag(
    val id: String,
    @SerialName("user_id")
    val userId: String = "",
    @SerialName("account_id")
    val accountId: String? = null,
    val name: String,
    val color: String = "#3b82f6",
    @SerialName("created_at")
    val createdAt: String = "",
)

@Serializable
data class ContactTag(
    val id: String = "",
    @SerialName("contact_id")
    val contactId: String = "",
    @SerialName("tag_id")
    val tagId: String = "",
    val tags: Tag? = null,
)

@Serializable
data class Contact(
    val id: String,
    @SerialName("user_id")
    val userId: String = "",
    @SerialName("account_id")
    val accountId: String = "",
    val phone: String = "",
    @SerialName("wa_user_id")
    val waUserId: String? = null,
    @SerialName("wa_username")
    val waUsername: String? = null,
    val name: String? = null,
    val email: String? = null,
    val company: String? = null,
    @SerialName("avatar_url")
    val avatarUrl: String? = null,
    @SerialName("created_at")
    val createdAt: String = "",
    @SerialName("updated_at")
    val updatedAt: String = "",
    @SerialName("contact_tags")
    val contactTags: List<ContactTag>? = null,
    val tags: List<Tag>? = null,
) {
    val resolvedTags: List<Tag>
        get() = tags ?: contactTags?.mapNotNull { it.tags } ?: emptyList()

    val displayName: String
        get() = name?.takeIf { it.isNotBlank() }
            ?: waUsername?.takeIf { it.isNotBlank() }?.let { "@$it" }
            ?: phone.takeIf { it.isNotBlank() }
            ?: waUserId?.takeIf { it.isNotBlank() }
            ?: "Unknown Contact"

    val displayHandle: String
        get() = phone.takeIf { it.isNotBlank() }
            ?: waUsername?.takeIf { it.isNotBlank() }?.let { "@$it" }
            ?: waUserId.orEmpty()
}

@Serializable
data class ContactNote(
    val id: String,
    @SerialName("account_id")
    val accountId: String = "",
    @SerialName("contact_id")
    val contactId: String,
    @SerialName("user_id")
    val userId: String,
    @SerialName("note_text")
    val noteText: String,
    @SerialName("created_at")
    val createdAt: String = "",
)

@Serializable
data class ContactNoteInsertPayload(
    @SerialName("account_id")
    val accountId: String,
    @SerialName("contact_id")
    val contactId: String,
    @SerialName("user_id")
    val userId: String,
    @SerialName("note_text")
    val noteText: String,
)
