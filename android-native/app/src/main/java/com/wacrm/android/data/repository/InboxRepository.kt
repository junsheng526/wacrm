package com.wacrm.android.data.repository

import com.wacrm.android.data.model.AccountMember
import com.wacrm.android.data.model.Conversation
import com.wacrm.android.data.network.WacrmApiClient
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.postgrest.query.filter.FilterOperator
import io.github.jan.supabase.realtime.PostgresAction
import io.github.jan.supabase.realtime.channel
import io.github.jan.supabase.realtime.postgresChangeFlow
import io.github.jan.supabase.realtime.realtime
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch
import java.util.UUID

class InboxRepository(
    private val supabase: SupabaseClient,
    private val apiClient: WacrmApiClient,
) {
    suspend fun getConversations(
        accountId: String? = null,
        limit: Long = 100,
    ): Result<List<Conversation>> = runCatching {
        supabase.from("conversations")
            .select(Columns.raw(CONVERSATION_WITH_CONTACT_SELECT)) {
                if (!accountId.isNullOrBlank()) {
                    filter {
                        eq("account_id", accountId)
                    }
                }
                order("last_message_at", Order.DESCENDING, false)
                order("created_at", Order.DESCENDING)
                limit(limit)
            }
            .decodeList<Conversation>()
    }

    suspend fun getConversation(conversationId: String): Result<Conversation?> = runCatching {
        supabase.from("conversations")
            .select(Columns.raw(CONVERSATION_WITH_CONTACT_SELECT)) {
                filter {
                    eq("id", conversationId)
                }
            }
            .decodeSingleOrNull<Conversation>()
    }

    suspend fun getAccountMembers(): Result<List<AccountMember>> = runCatching {
        apiClient.getAccountMembers()
    }

    fun observeConversationChanges(accountId: String? = null): Flow<PostgresAction> = callbackFlow {
        val channelId = "inbox-conversations-${accountId ?: "all"}-${UUID.randomUUID()}"
        val channel = supabase.realtime.channel(channelId)

        val changesFlow = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "conversations"
            if (!accountId.isNullOrBlank()) {
                filter("account_id", FilterOperator.EQ, accountId)
            }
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
            kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.IO).launch {
                runCatching { channel.unsubscribe() }
                runCatching { supabase.realtime.removeChannel(channel) }
            }
        }
    }

    fun observeMessageChanges(): Flow<PostgresAction> = callbackFlow {
        val channelId = "inbox-messages-${UUID.randomUUID()}"
        val channel = supabase.realtime.channel(channelId)

        val changesFlow = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "messages"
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
            kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.IO).launch {
                runCatching { channel.unsubscribe() }
                runCatching { supabase.realtime.removeChannel(channel) }
            }
        }
    }

    private companion object {
        const val CONVERSATION_WITH_CONTACT_SELECT =
            "*, contact:contacts(*, contact_tags(tags(*)))"
    }
}
