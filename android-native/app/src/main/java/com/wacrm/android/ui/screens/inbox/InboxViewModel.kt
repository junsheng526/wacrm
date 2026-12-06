package com.wacrm.android.ui.screens.inbox

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.wacrm.android.data.model.AccountMember
import com.wacrm.android.data.model.Conversation
import com.wacrm.android.data.repository.AuthRepository
import com.wacrm.android.data.repository.InboxRepository
import io.github.jan.supabase.realtime.PostgresAction
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant

enum class InboxFilter(val label: String) {
    ALL("All"),
    MINE("Mine"),
    UNASSIGNED("Unassigned"),
    OPEN("Open"),
    RESOLVED("Resolved"),
}

data class InboxUiState(
    val conversations: List<Conversation> = emptyList(),
    val filteredConversations: List<Conversation> = emptyList(),
    val membersById: Map<String, AccountMember> = emptyMap(),
    val currentUserId: String? = null,
    val activeWorkspaceName: String = "wacrm",
    val searchQuery: String = "",
    val selectedFilter: InboxFilter = InboxFilter.ALL,
    val isSearchExpanded: Boolean = false,
    val isLoading: Boolean = true,
    val isRefreshing: Boolean = false,
    val errorMessage: String? = null,
)

@OptIn(ExperimentalCoroutinesApi::class, FlowPreview::class)
class InboxViewModel(
    private val authRepository: AuthRepository,
    private val inboxRepository: InboxRepository,
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        InboxUiState(currentUserId = authRepository.currentUserIdOrNull()),
    )
    val uiState: StateFlow<InboxUiState> = _uiState.asStateFlow()

    private val realtimeRefreshSignal = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    private var activeAccountId: String? = null

    init {
        observeActiveWorkspace()
        observeDebouncedRealtimeRefreshes()
    }

    private fun observeActiveWorkspace() {
        viewModelScope.launch {
            authRepository.currentAccount
                .distinctUntilChanged { old, new -> old?.id == new?.id && old?.name == new?.name }
                .collectLatest { account ->
                    activeAccountId = account?.id
                    val userId = authRepository.currentUserIdOrNull()
                    _uiState.update {
                        it.copy(
                            currentUserId = userId,
                            activeWorkspaceName = account?.name ?: "wacrm",
                        )
                    }
                    if (account != null) {
                        loadInitialData(accountId = account.id, showLoading = true)
                    } else {
                        _uiState.update {
                            it.copy(
                                isLoading = false,
                                conversations = emptyList(),
                                filteredConversations = emptyList(),
                            )
                        }
                    }
                }
        }

        viewModelScope.launch {
            authRepository.currentAccount
                .distinctUntilChanged { old, new -> old?.id == new?.id }
                .flatMapLatest { account ->
                    if (account == null) {
                        flowOf()
                    } else {
                        merge(
                            inboxRepository.observeConversationChanges(account.id)
                                .map { RealtimeInboxEvent(TABLE_CONVERSATIONS, it) },
                            inboxRepository.observeMessageChanges()
                                .map { RealtimeInboxEvent(TABLE_MESSAGES, it) },
                        )
                    }
                }
                .collect { event ->
                    handleRealtimeEvent(event)
                }
        }
    }

    private fun observeDebouncedRealtimeRefreshes() {
        viewModelScope.launch {
            realtimeRefreshSignal
                .debounce(250L)
                .collect {
                    val accountId = activeAccountId ?: return@collect
                    loadConversationsInternal(accountId = accountId, silent = true)
                }
        }
    }

    private suspend fun handleRealtimeEvent(event: RealtimeInboxEvent) {
        val action = event.action
        when (event.tableName) {
            TABLE_MESSAGES -> {
                val convId = when (action) {
                    is PostgresAction.Insert -> action.record["conversation_id"]?.jsonPrimitive?.contentOrNull
                    is PostgresAction.Update -> action.record["conversation_id"]?.jsonPrimitive?.contentOrNull
                    is PostgresAction.Delete -> action.oldRecord["conversation_id"]?.jsonPrimitive?.contentOrNull
                    is PostgresAction.Select -> null
                }
                if (!convId.isNullOrBlank()) {
                    hydrateSingleConversation(convId)
                } else if (action !is PostgresAction.Select) {
                    realtimeRefreshSignal.tryEmit(Unit)
                }
            }
            TABLE_CONVERSATIONS -> when (action) {
                is PostgresAction.Insert -> {
                    val convId = action.record["id"]?.jsonPrimitive?.contentOrNull
                    if (!convId.isNullOrBlank()) {
                        hydrateSingleConversation(convId)
                    } else {
                        realtimeRefreshSignal.tryEmit(Unit)
                    }
                }
                is PostgresAction.Update -> {
                    val convId = action.record["id"]?.jsonPrimitive?.contentOrNull
                    if (!convId.isNullOrBlank()) {
                        hydrateSingleConversation(convId)
                    } else {
                        realtimeRefreshSignal.tryEmit(Unit)
                    }
                }
                is PostgresAction.Delete -> {
                    val deletedConvId = action.oldRecord["id"]?.jsonPrimitive?.contentOrNull
                    if (!deletedConvId.isNullOrBlank() &&
                        _uiState.value.conversations.any { it.id == deletedConvId }
                    ) {
                        _uiState.update { state ->
                            val updated = state.conversations.filterNot { it.id == deletedConvId }
                            state.copy(
                                conversations = updated,
                                filteredConversations = applyFilters(
                                    conversations = updated,
                                    query = state.searchQuery,
                                    filter = state.selectedFilter,
                                    currentUserId = state.currentUserId,
                                ),
                            )
                        }
                    } else {
                        realtimeRefreshSignal.tryEmit(Unit)
                    }
                }
                is PostgresAction.Select -> Unit
            }
        }
    }

    private suspend fun hydrateSingleConversation(conversationId: String) {
        inboxRepository.getConversation(conversationId)
            .onSuccess { hydrated ->
                if (hydrated == null) {
                    realtimeRefreshSignal.tryEmit(Unit)
                    return@onSuccess
                }
                val expectedAccountId = activeAccountId
                if (!expectedAccountId.isNullOrBlank() &&
                    hydrated.accountId.isNotBlank() &&
                    hydrated.accountId != expectedAccountId
                ) {
                    return@onSuccess
                }
                _uiState.update { state ->
                    val merged = (state.conversations.filterNot { it.id == hydrated.id } + hydrated)
                        .sortedByDescending { parseInstantOrEpoch(it.lastMessageAt ?: it.createdAt) }
                    state.copy(
                        conversations = merged,
                        filteredConversations = applyFilters(
                            conversations = merged,
                            query = state.searchQuery,
                            filter = state.selectedFilter,
                            currentUserId = state.currentUserId,
                        ),
                    )
                }
            }
            .onFailure {
                realtimeRefreshSignal.tryEmit(Unit)
            }
    }

    private suspend fun loadInitialData(accountId: String, showLoading: Boolean) {
        if (showLoading) {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
        }
        coroutineScope {
            val conversationsDeferred = async { inboxRepository.getConversations(accountId) }
            val membersDeferred = async { inboxRepository.getAccountMembers() }

            val convResult = conversationsDeferred.await()
            val membersResult = membersDeferred.await()

            val membersMap = membersResult.getOrNull()
                ?.associateBy { it.userId }
                ?: _uiState.value.membersById

            convResult
                .onSuccess { list ->
                    val sorted = list.sortedByDescending { parseInstantOrEpoch(it.lastMessageAt ?: it.createdAt) }
                    _uiState.update { state ->
                        state.copy(
                            conversations = sorted,
                            filteredConversations = applyFilters(
                                conversations = sorted,
                                query = state.searchQuery,
                                filter = state.selectedFilter,
                                currentUserId = state.currentUserId,
                            ),
                            membersById = membersMap,
                            isLoading = false,
                            isRefreshing = false,
                            errorMessage = null,
                        )
                    }
                }
                .onFailure { error ->
                    _uiState.update { state ->
                        state.copy(
                            membersById = membersMap,
                            isLoading = false,
                            isRefreshing = false,
                            errorMessage = error.message ?: "Failed to load conversations.",
                        )
                    }
                }
        }
    }

    private suspend fun loadConversationsInternal(accountId: String, silent: Boolean) {
        if (!silent) {
            _uiState.update { it.copy(isRefreshing = true, errorMessage = null) }
        }
        inboxRepository.getConversations(accountId)
            .onSuccess { list ->
                val sorted = list.sortedByDescending { it.lastMessageAt ?: it.createdAt }
                _uiState.update { state ->
                    state.copy(
                        conversations = sorted,
                        filteredConversations = applyFilters(
                            conversations = sorted,
                            query = state.searchQuery,
                            filter = state.selectedFilter,
                            currentUserId = state.currentUserId,
                        ),
                        isLoading = false,
                        isRefreshing = false,
                        errorMessage = null,
                    )
                }
            }
            .onFailure { error ->
                if (!silent) {
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            isRefreshing = false,
                            errorMessage = error.message ?: "Failed to refresh inbox.",
                        )
                    }
                }
            }
    }

    fun onRefresh() {
        val accountId = activeAccountId ?: return
        viewModelScope.launch {
            loadInitialData(accountId = accountId, showLoading = false)
        }
    }

    fun onToggleSearch(expanded: Boolean) {
        _uiState.update { state ->
            val nextQuery = if (expanded) state.searchQuery else ""
            state.copy(
                isSearchExpanded = expanded,
                searchQuery = nextQuery,
                filteredConversations = applyFilters(
                    conversations = state.conversations,
                    query = nextQuery,
                    filter = state.selectedFilter,
                    currentUserId = state.currentUserId,
                ),
            )
        }
    }

    fun onSearchQueryChange(query: String) {
        _uiState.update { state ->
            state.copy(
                searchQuery = query,
                filteredConversations = applyFilters(
                    conversations = state.conversations,
                    query = query,
                    filter = state.selectedFilter,
                    currentUserId = state.currentUserId,
                ),
            )
        }
    }

    fun onSelectFilter(filter: InboxFilter) {
        _uiState.update { state ->
            state.copy(
                selectedFilter = filter,
                filteredConversations = applyFilters(
                    conversations = state.conversations,
                    query = state.searchQuery,
                    filter = filter,
                    currentUserId = state.currentUserId,
                ),
            )
        }
    }

    private fun applyFilters(
        conversations: List<Conversation>,
        query: String,
        filter: InboxFilter,
        currentUserId: String?,
    ): List<Conversation> {
        val trimmedQuery = query.trim().lowercase()
        return conversations.filter { conv ->
            val passesFilter = when (filter) {
                InboxFilter.ALL -> true
                InboxFilter.MINE -> currentUserId != null && conv.assignedAgentId == currentUserId
                InboxFilter.UNASSIGNED -> conv.assignedAgentId.isNullOrBlank() && conv.status != "closed"
                InboxFilter.OPEN -> conv.status == "open" || conv.status == "pending"
                InboxFilter.RESOLVED -> conv.status == "closed"
            }
            if (!passesFilter) return@filter false

            if (trimmedQuery.isEmpty()) return@filter true

            val contact = conv.contact
            listOfNotNull(
                contact?.name,
                contact?.phone,
                contact?.waUsername,
                contact?.email,
                conv.lastMessageText,
            ).any { field -> field.lowercase().contains(trimmedQuery) }
        }
    }

    private data class RealtimeInboxEvent(
        val tableName: String,
        val action: PostgresAction,
    )

    private fun parseInstantOrEpoch(isoTimestamp: String?): Instant {
        if (isoTimestamp.isNullOrBlank()) return Instant.EPOCH
        return runCatching { Instant.parse(isoTimestamp.trim()) }.getOrDefault(Instant.EPOCH)
    }

    private companion object {
        const val TABLE_CONVERSATIONS = "conversations"
        const val TABLE_MESSAGES = "messages"
    }
}
