package com.wacrm.android.data.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
data class Conversation(
    val id: String,
    @SerialName("user_id")
    val userId: String = "",
    @SerialName("account_id")
    val accountId: String = "",
    @SerialName("contact_id")
    val contactId: String,
    val status: String = "open",
    @SerialName("assigned_agent_id")
    val assignedAgentId: String? = null,
    @SerialName("last_message_text")
    val lastMessageText: String? = null,
    @SerialName("last_message_at")
    val lastMessageAt: String? = null,
    @SerialName("unread_count")
    val unreadCount: Int = 0,
    @SerialName("last_inbound_at")
    val lastInboundAt: String? = null,
    @SerialName("last_reply_at")
    val lastReplyAt: String? = null,
    @SerialName("closed_at")
    val closedAt: String? = null,
    @SerialName("ai_autoreply_disabled")
    val aiAutoreplyDisabled: Boolean = false,
    @SerialName("ai_reply_count")
    val aiReplyCount: Int = 0,
    @SerialName("ai_handoff_summary")
    val aiHandoffSummary: String? = null,
    @SerialName("created_at")
    val createdAt: String = "",
    @SerialName("updated_at")
    val updatedAt: String = "",
    val contact: Contact? = null,
)

@Serializable
data class Message(
    val id: String,
    @SerialName("conversation_id")
    val conversationId: String,
    @SerialName("sender_type")
    val senderType: String,
    @SerialName("sender_id")
    val senderId: String? = null,
    @SerialName("content_type")
    val contentType: String = "text",
    @SerialName("content_text")
    val contentText: String? = null,
    @SerialName("media_url")
    val mediaUrl: String? = null,
    @SerialName("media_type")
    val mediaType: String? = null,
    @SerialName("template_name")
    val templateName: String? = null,
    @SerialName("message_id")
    val messageId: String? = null,
    val status: String = "sent",
    @SerialName("failure_reason")
    val failureReason: String? = null,
    @SerialName("error_code")
    val errorCode: Int? = null,
    @SerialName("error_title")
    val errorTitle: String? = null,
    @SerialName("error_details")
    val errorDetails: String? = null,
    @SerialName("reply_to_message_id")
    val replyToMessageId: String? = null,
    @SerialName("interactive_reply_id")
    val interactiveReplyId: String? = null,
    @SerialName("interactive_payload")
    val interactivePayload: JsonElement? = null,
    @SerialName("ai_generated")
    val aiGenerated: Boolean = false,
    @SerialName("created_at")
    val createdAt: String = "",
) {
    val isInbound: Boolean
        get() = senderType == "customer"

    val isSystemEvent: Boolean
        get() = senderType == "system"

    val resolvedFailureReason: String?
        get() = failureReason?.takeIf { it.isNotBlank() }
            ?: listOfNotNull(
                errorCode?.let { "[$it]" },
                errorTitle?.takeIf { it.isNotBlank() },
                errorDetails?.takeIf { it.isNotBlank() },
            ).joinToString(" ").takeIf { it.isNotBlank() }

    /**
     * Inbound WhatsApp media may store either a full Supabase Storage URL,
     * a relative proxy path (`/api/whatsapp/media/<mediaId>`), or a raw Meta media ID.
     */
    fun resolveMediaRequestUrl(apiBaseUrl: String): String? {
        val raw = mediaUrl?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (raw.startsWith("https://", ignoreCase = true) ||
            raw.startsWith("http://", ignoreCase = true)
        ) {
            return raw
        }
        val base = apiBaseUrl.trim().trimEnd('/')
        if (base.isEmpty()) return null
        return if (raw.startsWith("/")) {
            "$base$raw"
        } else {
            "$base/api/whatsapp/media/$raw"
        }
    }
}

@Serializable
data class MessageTemplate(
    val id: String,
    @SerialName("user_id")
    val userId: String = "",
    @SerialName("account_id")
    val accountId: String = "",
    val name: String,
    val language: String = "en_US",
    val category: String = "Utility",
    val status: String = "APPROVED",
    @SerialName("body_text")
    val bodyText: String = "",
    @SerialName("header_type")
    val headerType: String? = null,
    @SerialName("header_text")
    val headerText: String? = null,
    @SerialName("header_content")
    val headerContent: String? = null,
    @SerialName("footer_text")
    val footerText: String? = null,
    val components: JsonElement? = null,
    val buttons: JsonElement? = null,
    @SerialName("sample_values")
    val sampleValues: JsonElement? = null,
    @SerialName("created_at")
    val createdAt: String = "",
    @SerialName("updated_at")
    val updatedAt: String = "",
) {
    val resolvedHeaderText: String?
        get() = headerText?.takeIf { it.isNotBlank() } ?: headerContent?.takeIf { it.isNotBlank() }

    /**
     * Counts distinct positional placeholders such as `{{1}}`, `{{2}}` in the body text.
     */
    val bodyVariableCount: Int
        get() = Regex("\\{\\{(\\d+)\\}\\}")
            .findAll(bodyText)
            .mapNotNull { it.groupValues.getOrNull(1)?.toIntOrNull() }
            .maxOrNull()
            ?: 0
}

@Serializable
data class QuickReply(
    val id: String,
    @SerialName("account_id")
    val accountId: String = "",
    @SerialName("user_id")
    val userId: String = "",
    val title: String,
    val kind: String = "text",
    @SerialName("content_text")
    val contentText: String? = null,
    @SerialName("interactive_payload")
    val interactivePayload: JsonElement? = null,
    @SerialName("created_at")
    val createdAt: String = "",
    @SerialName("updated_at")
    val updatedAt: String = "",
)
