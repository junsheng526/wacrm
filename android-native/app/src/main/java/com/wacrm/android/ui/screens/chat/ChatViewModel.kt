package com.wacrm.android.ui.screens.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.wacrm.android.BuildConfig
import com.wacrm.android.data.model.AccountMember
import com.wacrm.android.data.model.Booking
import com.wacrm.android.data.model.BookingSlotsResponse
import com.wacrm.android.data.model.Contact
import com.wacrm.android.data.model.ContactNote
import com.wacrm.android.data.model.Conversation
import com.wacrm.android.data.model.CreateBookingRequest
import com.wacrm.android.data.model.Message
import com.wacrm.android.data.model.MessageTemplate
import com.wacrm.android.data.model.QuickReply
import com.wacrm.android.data.model.SendMessageRequest
import com.wacrm.android.data.model.Tag
import com.wacrm.android.data.repository.AuthRepository
import com.wacrm.android.data.repository.ChatRepository
import com.wacrm.android.data.repository.ContactBookingRepository
import com.wacrm.android.data.repository.InboxRepository
import io.github.jan.supabase.realtime.PostgresAction
import io.github.jan.supabase.realtime.decodeRecord
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.time.Duration
import java.time.Instant

sealed interface ChatTimelineItem {
    val itemKey: String
    val sortTimestamp: String
    val contentType: String

    data class MessageItem(val message: Message) : ChatTimelineItem {
        override val itemKey: String get() = "msg_${message.id}"
        override val sortTimestamp: String get() = message.createdAt
        override val contentType: String
            get() = when {
                message.isSystemEvent -> "system_pill"
                message.isInbound -> "inbound_msg"
                else -> "outbound_msg"
            }
    }

    data class NoteItem(
        val note: ContactNote,
        val authorName: String,
    ) : ChatTimelineItem {
        override val itemKey: String get() = "note_${note.id}"
        override val sortTimestamp: String get() = note.createdAt
        override val contentType: String get() = "internal_note"
    }
}

data class ChatUiState(
    val conversationId: String = "",
    val conversation: Conversation? = null,
    val contact: Contact? = null,
    val timelineItems: List<ChatTimelineItem> = emptyList(),
    val members: List<AccountMember> = emptyList(),
    val allTags: List<Tag> = emptyList(),
    val contactTags: List<Tag> = emptyList(),
    val contactNotes: List<ContactNote> = emptyList(),
    val upcomingBookings: List<Booking> = emptyList(),
    val quickReplies: List<QuickReply> = emptyList(),
    val approvedTemplates: List<MessageTemplate> = emptyList(),
    val slotsResponse: BookingSlotsResponse? = null,
    val isLoadingSlots: Boolean = false,
    val isCreatingBooking: Boolean = false,
    val composerText: String = "",
    val isInternalNoteMode: Boolean = false,
    val isWindowOpen: Boolean = true,
    val windowLabel: String = "",
    val apiBaseUrl: String = BuildConfig.API_BASE_URL,
    val currentUserId: String? = null,
    val isLoading: Boolean = true,
    val isSending: Boolean = false,
    val isAiToggling: Boolean = false,
    val isUpdatingContact: Boolean = false,
    val errorMessage: String? = null,
    val transientBanner: String? = null,
)

class ChatViewModel(
    private val conversationId: String,
    private val authRepository: AuthRepository,
    private val inboxRepository: InboxRepository,
    private val chatRepository: ChatRepository,
    private val contactBookingRepository: ContactBookingRepository,
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        ChatUiState(
            conversationId = conversationId,
            currentUserId = authRepository.currentUserIdOrNull(),
        ),
    )
    val uiState: StateFlow<ChatUiState> = _uiState.asStateFlow()

    private var rawMessages: List<Message> = emptyList()
    private var rawNotes: List<ContactNote> = emptyList()
    private var membersById: Map<String, AccountMember> = emptyMap()

    init {
        loadThread()
        observeRealtimeMessages()
    }

    fun loadThread() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val conv = inboxRepository.getConversation(conversationId).getOrElse { err ->
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = err.message ?: "Failed to load conversation.",
                    )
                }
                return@launch
            }

            if (conv == null) {
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = "Conversation not found.",
                    )
                }
                return@launch
            }

            val accountId = conv.accountId.ifBlank {
                authRepository.currentAccount.value?.id.orEmpty()
            }
            val contactId = conv.contactId

            if (conv.unreadCount > 0) {
                launch { chatRepository.markConversationRead(conversationId) }
            }

            if (accountId.isNotBlank()) {
                observeConversationUpdates(accountId)
            }

            coroutineScope {
                val messagesDeferred = async { chatRepository.getMessages(conversationId) }
                val membersDeferred = async { inboxRepository.getAccountMembers() }
                val notesDeferred = async { contactBookingRepository.getContactNotes(contactId) }
                val contactTagsDeferred = async { contactBookingRepository.getContactTags(contactId) }
                val allTagsDeferred = async {
                    if (accountId.isNotBlank()) contactBookingRepository.getAllTags(accountId)
                    else Result.success(emptyList())
                }
                val bookingsDeferred = async {
                    contactBookingRepository.getBookings(contactId = contactId, tab = "upcoming")
                }
                val quickRepliesDeferred = async {
                    if (accountId.isNotBlank()) chatRepository.getQuickReplies(accountId)
                    else Result.success(emptyList())
                }
                val templatesDeferred = async {
                    if (accountId.isNotBlank()) chatRepository.getApprovedTemplates(accountId)
                    else Result.success(emptyList())
                }

                val messages = messagesDeferred.await().getOrDefault(emptyList())
                val members = membersDeferred.await().getOrDefault(emptyList())
                val notes = notesDeferred.await().getOrDefault(emptyList())
                val cTags = contactTagsDeferred.await().getOrNull()
                    ?: conv.contact?.resolvedTags
                    ?: emptyList()
                val allTags = allTagsDeferred.await().getOrDefault(emptyList())
                val bookings = bookingsDeferred.await().getOrDefault(emptyList())
                val quickReplies = quickRepliesDeferred.await().getOrDefault(emptyList())
                val templates = templatesDeferred.await().getOrDefault(emptyList())

                rawMessages = messages.sortedBy { parseInstantOrEpoch(it.createdAt) }
                rawNotes = notes.sortedBy { parseInstantOrEpoch(it.createdAt) }
                membersById = members.associateBy { it.userId }

                val (windowOpen, windowText) = computeWindowStatus(conv.lastInboundAt)
                _uiState.update { state ->
                    state.copy(
                        conversation = conv,
                        contact = conv.contact,
                        timelineItems = mergeTimeline(rawMessages, rawNotes, membersById),
                        members = members,
                        allTags = allTags,
                        contactTags = cTags,
                        contactNotes = rawNotes,
                        upcomingBookings = bookings,
                        quickReplies = quickReplies,
                        approvedTemplates = templates,
                        isWindowOpen = windowOpen,
                        windowLabel = windowText,
                        isLoading = false,
                        errorMessage = null,
                    )
                }
            }
        }
    }

    private var observingConvAccountId: String? = null

    private fun observeConversationUpdates(accountId: String) {
        if (observingConvAccountId == accountId) return
        observingConvAccountId = accountId
        viewModelScope.launch {
            inboxRepository.observeConversationChanges(accountId).collect { action ->
                if (action is PostgresAction.Update) {
                    val updatedId = action.record["id"]?.jsonPrimitive?.contentOrNull
                    if (updatedId == conversationId) {
                        inboxRepository.getConversation(conversationId).onSuccess { refreshed ->
                            if (refreshed != null) {
                                val (open, label) = computeWindowStatus(refreshed.lastInboundAt)
                                _uiState.update { state ->
                                    state.copy(
                                        conversation = refreshed,
                                        contact = refreshed.contact ?: state.contact,
                                        isWindowOpen = open,
                                        windowLabel = label,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private fun observeRealtimeMessages() {
        viewModelScope.launch {
            chatRepository.observeMessageChanges(conversationId).collect { action ->
                when (action) {
                    is PostgresAction.Insert -> {
                        val decoded = runCatching { action.decodeRecord<Message>() }.getOrNull()
                        if (decoded != null) {
                            upsertMessage(decoded)
                            if (decoded.isInbound) {
                                chatRepository.markConversationRead(conversationId)
                                val (open, label) = computeWindowStatus(decoded.createdAt)
                                _uiState.update {
                                    it.copy(isWindowOpen = open, windowLabel = label)
                                }
                            }
                        } else {
                            refreshMessagesOnly()
                        }
                    }
                    is PostgresAction.Update -> {
                        val decoded = runCatching { action.decodeRecord<Message>() }.getOrNull()
                        if (decoded != null) {
                            upsertMessage(decoded)
                        } else {
                            refreshMessagesOnly()
                        }
                    }
                    is PostgresAction.Delete -> {
                        val deletedId = action.oldRecord["id"]?.jsonPrimitive?.contentOrNull
                        if (!deletedId.isNullOrBlank()) {
                            rawMessages = rawMessages.filterNot { it.id == deletedId }
                            _uiState.update {
                                it.copy(timelineItems = mergeTimeline(rawMessages, rawNotes, membersById))
                            }
                        }
                    }
                    is PostgresAction.Select -> Unit
                }
            }
        }
    }

    private fun upsertMessage(message: Message) {
        rawMessages = (rawMessages.filterNot { it.id == message.id } + message)
            .sortedBy { parseInstantOrEpoch(it.createdAt) }
        _uiState.update { state ->
            state.copy(timelineItems = mergeTimeline(rawMessages, rawNotes, membersById))
        }
    }

    private suspend fun refreshMessagesOnly() {
        chatRepository.getMessages(conversationId).onSuccess { list ->
            rawMessages = list.sortedBy { parseInstantOrEpoch(it.createdAt) }
            _uiState.update { state ->
                state.copy(timelineItems = mergeTimeline(rawMessages, rawNotes, membersById))
            }
        }
    }

    fun onComposerTextChange(text: String) {
        _uiState.update { it.copy(composerText = text, transientBanner = null) }
    }

    fun onToggleInternalNoteMode(enabled: Boolean) {
        _uiState.update { it.copy(isInternalNoteMode = enabled, transientBanner = null) }
    }

    fun onDismissBanner() {
        _uiState.update { it.copy(transientBanner = null) }
    }

    fun onShowBanner(message: String) {
        if (message.isBlank()) return
        _uiState.update { it.copy(transientBanner = message) }
    }

    fun onToggleAiPause() {
        val conv = _uiState.value.conversation ?: return
        if (_uiState.value.isAiToggling) return
        val nextPaused = !conv.aiAutoreplyDisabled

        viewModelScope.launch {
            _uiState.update { it.copy(isAiToggling = true, transientBanner = null) }
            chatRepository.toggleAiAutoreply(
                conversationId = conversationId,
                paused = nextPaused,
                assignToMe = if (nextPaused) true else null,
            ).onSuccess { resolvedPaused ->
                val userId = authRepository.currentUserIdOrNull()
                val updatedConv = conv.copy(
                    aiAutoreplyDisabled = resolvedPaused,
                    assignedAgentId = if (resolvedPaused) userId ?: conv.assignedAgentId else null,
                )
                _uiState.update {
                    it.copy(
                        conversation = updatedConv,
                        isAiToggling = false,
                        transientBanner = if (resolvedPaused) "AI paused — you took over" else "AI auto-reply resumed",
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isAiToggling = false,
                        transientBanner = err.message ?: "Failed to update AI setting.",
                    )
                }
            }
        }
    }

    fun onAssignAgent(agentId: String?) {
        val conv = _uiState.value.conversation ?: return
        viewModelScope.launch {
            chatRepository.assignAgent(conversationId, agentId)
                .onSuccess {
                    _uiState.update {
                        it.copy(
                            conversation = conv.copy(assignedAgentId = agentId),
                            transientBanner = if (agentId == null) "Conversation unassigned" else "Agent assigned",
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(transientBanner = err.message ?: "Failed to assign agent.")
                    }
                }
        }
    }

    fun onUpdateStatus(status: String) {
        val conv = _uiState.value.conversation ?: return
        viewModelScope.launch {
            chatRepository.updateConversationStatus(conversationId, status)
                .onSuccess {
                    _uiState.update {
                        it.copy(conversation = conv.copy(status = status))
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(transientBanner = err.message ?: "Failed to update status.")
                    }
                }
        }
    }

    fun onSendComposer() {
        val state = _uiState.value
        val text = state.composerText.trim()
        if (text.isEmpty() || state.isSending) return

        if (state.isInternalNoteMode) {
            sendInternalNote(text, clearComposer = true)
        } else {
            sendTextMessage(text)
        }
    }

    private fun sendTextMessage(text: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(isSending = true, transientBanner = null) }
            chatRepository.sendMessage(
                SendMessageRequest(
                    conversationId = conversationId,
                    messageType = "text",
                    contentText = text,
                ),
            ).onSuccess {
                _uiState.update { it.copy(composerText = "", isSending = false) }
                refreshMessagesOnly()
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isSending = false,
                        transientBanner = err.message ?: "Failed to send message.",
                    )
                }
            }
        }
    }

    fun sendInternalNote(noteText: String, clearComposer: Boolean = false) {
        val trimmed = noteText.trim()
        val stateSnapshot = _uiState.value
        val contactId = stateSnapshot.contact?.id ?: stateSnapshot.conversation?.contactId
        val accountId = stateSnapshot.conversation?.accountId
            ?.takeIf { it.isNotBlank() }
            ?: authRepository.currentAccount.value?.id
        val userId = authRepository.currentUserIdOrNull()
        if (trimmed.isEmpty() || contactId.isNullOrBlank() || userId.isNullOrBlank()) return
        if (accountId.isNullOrBlank()) {
            onShowBanner("Active workspace unavailable. Please reopen the conversation.")
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(isSending = true, transientBanner = null) }
            contactBookingRepository.addContactNote(
                accountId = accountId,
                contactId = contactId,
                userId = userId,
                noteText = trimmed,
            ).onSuccess { created ->
                rawNotes = (rawNotes + created).sortedBy { parseInstantOrEpoch(it.createdAt) }
                _uiState.update { state ->
                    state.copy(
                        contactNotes = rawNotes,
                        timelineItems = mergeTimeline(rawMessages, rawNotes, membersById),
                        composerText = if (clearComposer) "" else state.composerText,
                        isSending = false,
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isSending = false,
                        transientBanner = err.message ?: "Failed to save note.",
                    )
                }
            }
        }
    }

    fun sendAttachment(
        fileName: String,
        mimeType: String?,
        bytes: ByteArray,
    ) {
        val state = _uiState.value
        if (state.isSending) return
        val accountId = state.conversation?.accountId
            ?.takeIf { it.isNotBlank() }
            ?: authRepository.currentAccount.value?.id
            ?: return

        if (bytes.size > MAX_CHAT_MEDIA_BYTES) {
            _uiState.update {
                it.copy(transientBanner = "Attachment exceeds 16 MB WhatsApp upload limit.")
            }
            return
        }

        val normalizedMime = mimeType?.lowercase()?.trim().orEmpty()
        val messageType = when {
            normalizedMime.startsWith("image/") -> "image"
            normalizedMime.startsWith("video/") -> "video"
            normalizedMime.startsWith("audio/") -> "audio"
            else -> "document"
        }
        val caption = state.composerText.trim().takeIf { it.isNotEmpty() }

        viewModelScope.launch {
            _uiState.update { it.copy(isSending = true, transientBanner = null) }
            val uploadUrl = chatRepository.uploadChatMedia(
                accountId = accountId,
                fileName = fileName,
                bytes = bytes,
                mimeType = mimeType,
            ).getOrElse { err ->
                _uiState.update {
                    it.copy(
                        isSending = false,
                        transientBanner = err.message ?: "Failed to upload media.",
                    )
                }
                return@launch
            }

            chatRepository.sendMessage(
                SendMessageRequest(
                    conversationId = conversationId,
                    messageType = messageType,
                    contentText = caption,
                    mediaUrl = uploadUrl,
                    filename = fileName,
                ),
            ).onSuccess {
                _uiState.update {
                    it.copy(
                        composerText = if (caption != null) "" else it.composerText,
                        isSending = false,
                    )
                }
                refreshMessagesOnly()
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isSending = false,
                        transientBanner = err.message ?: "Failed to send attachment.",
                    )
                }
            }
        }
    }

    fun onUseQuickReply(quickReply: QuickReply) {
        if (quickReply.kind == "interactive" && quickReply.interactivePayload != null) {
            viewModelScope.launch {
                _uiState.update { it.copy(isSending = true, transientBanner = null) }
                chatRepository.sendMessage(
                    SendMessageRequest(
                        conversationId = conversationId,
                        messageType = "interactive",
                        interactivePayload = quickReply.interactivePayload,
                    ),
                ).onSuccess {
                    _uiState.update { it.copy(isSending = false) }
                    refreshMessagesOnly()
                }.onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isSending = false,
                            transientBanner = err.message ?: "Failed to send interactive quick reply.",
                        )
                    }
                }
            }
        } else {
            val snippet = quickReply.contentText.orEmpty()
            _uiState.update { state ->
                val combined = if (state.composerText.isBlank()) snippet else "${state.composerText.trimEnd()} $snippet"
                state.copy(composerText = combined, isInternalNoteMode = false)
            }
        }
    }

    fun sendTemplate(template: MessageTemplate, params: List<String>) {
        if (_uiState.value.isSending) return
        viewModelScope.launch {
            _uiState.update { it.copy(isSending = true, transientBanner = null) }
            chatRepository.sendMessage(
                SendMessageRequest(
                    conversationId = conversationId,
                    messageType = "template",
                    templateName = template.name,
                    templateLanguage = template.language,
                    templateParams = params.takeIf { it.isNotEmpty() },
                ),
            ).onSuccess {
                _uiState.update { it.copy(isSending = false) }
                refreshMessagesOnly()
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isSending = false,
                        transientBanner = err.message ?: "Failed to send template.",
                    )
                }
            }
        }
    }

    fun updateContact(name: String, email: String) {
        val contactId = _uiState.value.contact?.id ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isUpdatingContact = true, transientBanner = null) }
            contactBookingRepository.updateContact(
                contactId = contactId,
                name = name.ifBlank { null },
                email = email.ifBlank { null },
            ).onSuccess { updated ->
                _uiState.update { state ->
                    state.copy(
                        contact = updated.copy(tags = state.contactTags),
                        conversation = state.conversation?.copy(contact = updated),
                        isUpdatingContact = false,
                        transientBanner = "Contact updated",
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isUpdatingContact = false,
                        transientBanner = err.message ?: "Failed to update contact.",
                    )
                }
            }
        }
    }

    fun toggleTag(tag: Tag) {
        val contactId = _uiState.value.contact?.id ?: return
        val currentlyAssigned = _uiState.value.contactTags.any { it.id == tag.id }
        viewModelScope.launch {
            val result = if (currentlyAssigned) {
                contactBookingRepository.removeContactTag(contactId, tag.id)
            } else {
                contactBookingRepository.addContactTag(contactId, tag.id)
            }
            result.onSuccess {
                _uiState.update { state ->
                    val updatedTags = if (currentlyAssigned) {
                        state.contactTags.filterNot { it.id == tag.id }
                    } else {
                        state.contactTags + tag
                    }
                    state.copy(contactTags = updatedTags)
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(transientBanner = err.message ?: "Failed to update tag.")
                }
            }
        }
    }

    fun fetchBookingSlots(date: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingSlots = true) }
            contactBookingRepository.getAvailableSlots(date = date)
                .onSuccess { response ->
                    _uiState.update { it.copy(slotsResponse = response, isLoadingSlots = false) }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoadingSlots = false,
                            transientBanner = err.message ?: "Failed to load available slots.",
                        )
                    }
                }
        }
    }

    fun createBooking(
        title: String,
        startTime: String,
        endTime: String?,
        timezone: String?,
        customerEmail: String?,
        notes: String?,
        onSuccess: () -> Unit,
    ) {
        val state = _uiState.value
        val contact = state.contact ?: return
        if (state.isCreatingBooking) return

        viewModelScope.launch {
            _uiState.update { it.copy(isCreatingBooking = true, transientBanner = null) }
            contactBookingRepository.createBooking(
                CreateBookingRequest(
                    contactId = contact.id,
                    conversationId = conversationId,
                    assignedUserId = authRepository.currentUserIdOrNull(),
                    title = title.trim().ifBlank { "Consultation" },
                    customerName = contact.name?.takeIf { it.isNotBlank() } ?: contact.displayName,
                    customerPhone = contact.phone.takeIf { it.isNotBlank() },
                    customerEmail = customerEmail?.trim()?.takeIf { it.isNotBlank() },
                    startTime = startTime,
                    endTime = endTime,
                    timezone = timezone,
                    notes = notes?.trim()?.takeIf { it.isNotBlank() },
                ),
            ).onSuccess { created ->
                _uiState.update { current ->
                    current.copy(
                        upcomingBookings = (current.upcomingBookings + created)
                            .sortedBy { it.startTime },
                        isCreatingBooking = false,
                        transientBanner = "Booking confirmed",
                    )
                }
                refreshMessagesOnly()
                onSuccess()
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isCreatingBooking = false,
                        transientBanner = err.message ?: "Failed to create booking.",
                    )
                }
            }
        }
    }

    private fun mergeTimeline(
        messages: List<Message>,
        notes: List<ContactNote>,
        members: Map<String, AccountMember>,
    ): List<ChatTimelineItem> {
        val messageItems = messages.map { ChatTimelineItem.MessageItem(it) }
        val noteItems = notes.map { note ->
            ChatTimelineItem.NoteItem(
                note = note,
                authorName = members[note.userId]?.displayName ?: "Staff",
            )
        }
        return (messageItems + noteItems).sortedWith(
            compareBy<ChatTimelineItem>(
                { parseInstantOrEpoch(it.sortTimestamp) },
                { it.sortTimestamp },
                { it.itemKey },
            ),
        )
    }

    private fun parseInstantOrEpoch(isoTimestamp: String?): Instant {
        if (isoTimestamp.isNullOrBlank()) return Instant.EPOCH
        return runCatching { Instant.parse(isoTimestamp.trim()) }.getOrDefault(Instant.EPOCH)
    }

    private fun computeWindowStatus(lastInboundAt: String?): Pair<Boolean, String> {
        if (lastInboundAt.isNullOrBlank()) {
            return false to "No inbound customer message yet — template required"
        }
        return runCatching {
            val inbound = Instant.parse(lastInboundAt.trim())
            val closesAt = inbound.plus(Duration.ofHours(24))
            val now = Instant.now()
            if (now.isBefore(closesAt)) {
                val remainingHours = Duration.between(now, closesAt).toHours()
                val remainingMins = Duration.between(now, closesAt).toMinutes() % 60
                val label = if (remainingHours > 0) {
                    "24h window open (${remainingHours}h ${remainingMins}m left)"
                } else {
                    "24h window open (${remainingMins}m left)"
                }
                true to label
            } else {
                false to "24h window closed — send an approved template"
            }
        }.getOrElse {
            true to ""
        }
    }

    private companion object {
        const val MAX_CHAT_MEDIA_BYTES = 16 * 1024 * 1024
    }
}
