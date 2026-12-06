package com.wacrm.android.data.repository

import com.wacrm.android.data.model.Message
import com.wacrm.android.data.model.MessageTemplate
import com.wacrm.android.data.model.QuickReply
import com.wacrm.android.data.model.SendMessageRequest
import com.wacrm.android.data.model.SendMessageResponse
import com.wacrm.android.data.network.WacrmApiClient
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.postgrest.query.filter.FilterOperator
import io.github.jan.supabase.realtime.PostgresAction
import io.github.jan.supabase.realtime.channel
import io.github.jan.supabase.realtime.postgresChangeFlow
import io.github.jan.supabase.realtime.realtime
import io.github.jan.supabase.storage.storage
import io.ktor.http.ContentType
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID

class ChatRepository(
    private val supabase: SupabaseClient,
    private val apiClient: WacrmApiClient,
) {
    suspend fun getMessages(
        conversationId: String,
        limit: Long = 200,
    ): Result<List<Message>> = runCatching {
        supabase.from("messages")
            .select {
                filter {
                    eq("conversation_id", conversationId)
                }
                order(column = "created_at", order = Order.ASCENDING)
                limit(limit)
            }
            .decodeList<Message>()
    }

    suspend fun markConversationRead(conversationId: String): Result<Unit> = runCatching {
        supabase.from("conversations")
            .update(
                {
                    set("unread_count", 0)
                },
            ) {
                filter {
                    eq("id", conversationId)
                }
            }
        Unit
    }

    suspend fun sendMessage(request: SendMessageRequest): Result<SendMessageResponse> = runCatching {
        apiClient.sendMessage(request)
    }

    suspend fun toggleAiAutoreply(
        conversationId: String,
        paused: Boolean,
        assignToMe: Boolean? = null,
    ): Result<Boolean> = runCatching {
        apiClient.toggleAiAutoreply(
            conversationId = conversationId,
            paused = paused,
            assignToMe = assignToMe,
        ).paused
    }

    suspend fun assignAgent(
        conversationId: String,
        agentId: String?,
    ): Result<Unit> = runCatching {
        supabase.from("conversations")
            .update(
                {
                    if (agentId.isNullOrBlank()) {
                        setToNull("assigned_agent_id")
                    } else {
                        set("assigned_agent_id", agentId)
                    }
                },
            ) {
                filter {
                    eq("id", conversationId)
                }
            }
        Unit
    }

    suspend fun updateConversationStatus(
        conversationId: String,
        status: String,
    ): Result<Unit> = runCatching {
        supabase.from("conversations")
            .update(
                {
                    set("status", status)
                    if (status == "closed") {
                        set("closed_at", Instant.now().toString())
                    } else {
                        setToNull("closed_at")
                    }
                },
            ) {
                filter {
                    eq("id", conversationId)
                }
            }
        Unit
    }

    /**
     * Uploads media to the `chat-media` Supabase Storage bucket respecting the RLS
     * path prefix `account-<account_id>/<timestamp>-<sanitized_filename>`.
     */
    suspend fun uploadChatMedia(
        accountId: String,
        fileName: String,
        bytes: ByteArray,
        mimeType: String? = null,
    ): Result<String> = runCatching {
        require(accountId.isNotBlank()) { "accountId is required to upload chat media" }
        val sanitized = fileName
            .trim()
            .replace(Regex("[^A-Za-z0-9._-]"), "_")
            .ifBlank { "attachment_${System.currentTimeMillis()}" }
        val objectPath = "account-$accountId/${System.currentTimeMillis()}-$sanitized"
        val bucket = supabase.storage.from(CHAT_MEDIA_BUCKET)
        val parsedContentType = mimeType
            ?.trim()
            ?.takeIf { it.contains('/') }
            ?.let { runCatching { ContentType.parse(it) }.getOrNull() }

        bucket.upload(path = objectPath, data = bytes) {
            upsert = false
            if (parsedContentType != null) {
                contentType = parsedContentType
            }
        }
        bucket.publicUrl(objectPath)
    }

    suspend fun getQuickReplies(accountId: String): Result<List<QuickReply>> = runCatching {
        supabase.from("quick_replies")
            .select {
                filter {
                    eq("account_id", accountId)
                }
                order(column = "title", order = Order.ASCENDING)
            }
            .decodeList<QuickReply>()
    }

    suspend fun getApprovedTemplates(accountId: String): Result<List<MessageTemplate>> = runCatching {
        supabase.from("message_templates")
            .select {
                filter {
                    eq("account_id", accountId)
                    eq("status", "APPROVED")
                }
                order(column = "name", order = Order.ASCENDING)
            }
            .decodeList<MessageTemplate>()
    }

    fun observeMessageChanges(conversationId: String): Flow<PostgresAction> = callbackFlow {
        val channelId = "chat-messages-$conversationId-${UUID.randomUUID()}"
        val channel = supabase.realtime.channel(channelId)

        val changesFlow = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "messages"
            filter("conversation_id", FilterOperator.EQ, conversationId)
        }

        val job = changesFlow
            .onEach { action -> trySend(action) }
            .launchIn(this)

        val subscribeJob = launch {
            runCatching { channel.subscribe() }
        }

        awaitClose {
            job.cancel()
            subscribeJob.cancel()
            CoroutineScope(Dispatchers.IO).launch {
                runCatching { channel.unsubscribe() }
                runCatching { supabase.realtime.removeChannel(channel) }
            }
        }
    }

    private companion object {
        const val CHAT_MEDIA_BUCKET = "chat-media"
    }
}
