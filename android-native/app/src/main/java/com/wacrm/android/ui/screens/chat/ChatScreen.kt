package com.wacrm.android.ui.screens.chat

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.automirrored.outlined.StickyNote2
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.CameraAlt
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Done
import androidx.compose.material.icons.outlined.DoneAll
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.PauseCircle
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.wacrm.android.data.model.Contact
import com.wacrm.android.data.model.Conversation
import com.wacrm.android.data.model.Message
import com.wacrm.android.data.model.MessageTemplate
import com.wacrm.android.data.model.QuickReply
import com.wacrm.android.ui.components.StatusPill
import com.wacrm.android.ui.theme.InboundBubbleDark
import com.wacrm.android.ui.theme.InboundBubbleLight
import com.wacrm.android.ui.theme.NoteBubbleDark
import com.wacrm.android.ui.theme.NoteBubbleLight
import com.wacrm.android.ui.theme.OutboundBubbleDark
import com.wacrm.android.ui.theme.OutboundBubbleLight
import com.wacrm.android.ui.theme.WacrmTheme
import com.wacrm.android.ui.theme.WarningAmber
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

@Composable
fun ChatScreen(
    viewModel: ChatViewModel,
    onNavigateBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }

    fun dispatchUriAttachment(uri: Uri, fallbackMime: String? = null) {
        scope.launch {
            when (val result = withContext(Dispatchers.IO) { readUriAttachment(context, uri, fallbackMime) }) {
                is AttachmentReadResult.Success -> {
                    viewModel.sendAttachment(
                        fileName = result.payload.fileName,
                        mimeType = result.payload.mimeType,
                        bytes = result.payload.bytes,
                    )
                }
                AttachmentReadResult.TooLarge -> {
                    viewModel.onShowBanner("Attachment exceeds 16 MB WhatsApp upload limit.")
                }
                AttachmentReadResult.Failed -> {
                    viewModel.onShowBanner("Unable to read selected attachment.")
                }
            }
        }
    }

    val mediaPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia(),
    ) { uri ->
        if (uri != null) {
            dispatchUriAttachment(uri)
        }
    }

    val documentPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri != null) {
            dispatchUriAttachment(uri)
        }
    }

    val cameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture(),
    ) { success ->
        val uri = pendingCameraUri
        pendingCameraUri = null
        if (success && uri != null) {
            dispatchUriAttachment(uri, fallbackMime = "image/jpeg")
        }
    }

    ChatContent(
        state = uiState,
        onNavigateBack = onNavigateBack,
        onToggleAiPause = viewModel::onToggleAiPause,
        onAssignAgent = viewModel::onAssignAgent,
        onUpdateStatus = viewModel::onUpdateStatus,
        onComposerTextChange = viewModel::onComposerTextChange,
        onToggleInternalNoteMode = viewModel::onToggleInternalNoteMode,
        onSendComposer = viewModel::onSendComposer,
        onPickVisualMedia = {
            mediaPickerLauncher.launch(
                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo),
            )
        },
        onPickDocument = {
            documentPickerLauncher.launch(arrayOf("*/*"))
        },
        onLaunchCamera = {
            runCatching {
                val photoUri = createCameraTempUri(context)
                pendingCameraUri = photoUri
                cameraLauncher.launch(photoUri)
            }.onFailure {
                pendingCameraUri = null
                viewModel.onShowBanner("Unable to open camera on this device.")
            }
        },
        onUseQuickReply = viewModel::onUseQuickReply,
        onSendTemplate = viewModel::sendTemplate,
        onSaveContact = viewModel::updateContact,
        onToggleTag = viewModel::toggleTag,
        onAddNote = { text -> viewModel.sendInternalNote(text, clearComposer = false) },
        onFetchSlots = viewModel::fetchBookingSlots,
        onCreateBooking = viewModel::createBooking,
        onDismissBanner = viewModel::onDismissBanner,
        modifier = modifier,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatContent(
    state: ChatUiState,
    onNavigateBack: () -> Unit,
    onToggleAiPause: () -> Unit,
    onAssignAgent: (String?) -> Unit,
    onUpdateStatus: (String) -> Unit,
    onComposerTextChange: (String) -> Unit,
    onToggleInternalNoteMode: (Boolean) -> Unit,
    onSendComposer: () -> Unit,
    onPickVisualMedia: () -> Unit,
    onPickDocument: () -> Unit,
    onLaunchCamera: () -> Unit,
    onUseQuickReply: (QuickReply) -> Unit,
    onSendTemplate: (MessageTemplate, List<String>) -> Unit,
    onSaveContact: (String, String) -> Unit,
    onToggleTag: (com.wacrm.android.data.model.Tag) -> Unit,
    onAddNote: (String) -> Unit,
    onFetchSlots: (String) -> Unit,
    onCreateBooking: (
        title: String,
        startTime: String,
        endTime: String?,
        timezone: String?,
        customerEmail: String?,
        notes: String?,
        onSuccess: () -> Unit,
    ) -> Unit,
    onDismissBanner: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val snackbarHostState = remember { SnackbarHostState() }
    val listState = rememberLazyListState()
    val uriHandler = LocalUriHandler.current

    var showAssignMenu by remember { mutableStateOf(false) }
    var showAttachMenu by remember { mutableStateOf(false) }
    var showContactSheet by remember { mutableStateOf(false) }
    var showQuickTemplateSheet by remember { mutableStateOf(false) }
    var initialPickerTab by remember { mutableIntStateOf(0) }
    var zoomedImageUrl by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(state.transientBanner) {
        val msg = state.transientBanner
        if (!msg.isNullOrBlank()) {
            snackbarHostState.showSnackbar(msg)
            onDismissBanner()
        }
    }

    LaunchedEffect(state.timelineItems.size) {
        if (state.timelineItems.isNotEmpty()) {
            listState.animateScrollToItem(state.timelineItems.lastIndex)
        }
    }

    if (showContactSheet) {
        ContactDetailSheet(
            contact = state.contact,
            allTags = state.allTags,
            contactTags = state.contactTags,
            contactNotes = state.contactNotes,
            upcomingBookings = state.upcomingBookings,
            slotsResponse = state.slotsResponse,
            isLoadingSlots = state.isLoadingSlots,
            isCreatingBooking = state.isCreatingBooking,
            isUpdatingContact = state.isUpdatingContact,
            onDismiss = { showContactSheet = false },
            onSaveContact = onSaveContact,
            onToggleTag = onToggleTag,
            onAddNote = onAddNote,
            onFetchSlots = onFetchSlots,
            onCreateBooking = onCreateBooking,
        )
    }

    if (showQuickTemplateSheet) {
        QuickReplyAndTemplateSheet(
            quickReplies = state.quickReplies,
            templates = state.approvedTemplates,
            isWindowOpen = state.isWindowOpen,
            windowLabel = state.windowLabel,
            initialTab = initialPickerTab,
            onDismiss = { showQuickTemplateSheet = false },
            onSelectQuickReply = { qr ->
                showQuickTemplateSheet = false
                onUseQuickReply(qr)
            },
            onSendTemplate = { template, params ->
                showQuickTemplateSheet = false
                onSendTemplate(template, params)
            },
        )
    }

    if (!zoomedImageUrl.isNullOrBlank()) {
        Dialog(onDismissRequest = { zoomedImageUrl = null }) {
            Surface(
                shape = RoundedCornerShape(16.dp),
                color = Color.Black,
            ) {
                Box(modifier = Modifier.padding(8.dp)) {
                    AsyncImage(
                        model = zoomedImageUrl,
                        contentDescription = "Full image",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 520.dp),
                    )
                    IconButton(
                        onClick = { zoomedImageUrl = null },
                        modifier = Modifier.align(Alignment.TopEnd),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Close,
                            contentDescription = "Close",
                            tint = Color.White,
                        )
                    }
                }
            }
        }
    }

    val contact = state.contact
    val conv = state.conversation
    val aiPaused = conv?.aiAutoreplyDisabled == true

    Scaffold(
        modifier = modifier
            .fillMaxSize()
            .imePadding(),
        snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onNavigateBack) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Outlined.ArrowBack,
                            contentDescription = "Back",
                        )
                    }
                },
                title = {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(enabled = contact != null) { showContactSheet = true },
                    ) {
                        Text(
                            text = contact?.displayName ?: "Conversation",
                            style = MaterialTheme.typography.titleMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (!contact?.displayHandle.isNullOrBlank()) {
                            Text(
                                text = contact?.displayHandle.orEmpty(),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                },
                actions = {
                    TextButton(
                        onClick = onToggleAiPause,
                        enabled = conv != null && !state.isAiToggling,
                    ) {
                        Icon(
                            imageVector = if (aiPaused) {
                                Icons.Outlined.PlayCircle
                            } else {
                                Icons.Outlined.PauseCircle
                            },
                            contentDescription = if (aiPaused) "Resume AI" else "Pause AI",
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(
                            text = if (aiPaused) "Resume AI" else "Pause AI",
                            style = MaterialTheme.typography.labelMedium,
                        )
                    }

                    Box {
                        IconButton(onClick = { showAssignMenu = true }) {
                            Icon(
                                imageVector = Icons.Outlined.PersonAdd,
                                contentDescription = "Assign Agent or Status",
                            )
                        }
                        DropdownMenu(
                            expanded = showAssignMenu,
                            onDismissRequest = { showAssignMenu = false },
                        ) {
                            DropdownMenuItem(
                                text = { Text("Unassigned") },
                                onClick = {
                                    showAssignMenu = false
                                    onAssignAgent(null)
                                },
                                leadingIcon = if (conv?.assignedAgentId == null) {
                                    { Icon(Icons.Outlined.Done, contentDescription = null) }
                                } else {
                                    null
                                },
                            )
                            state.members.forEach { member ->
                                val selected = conv?.assignedAgentId == member.userId
                                DropdownMenuItem(
                                    text = { Text(member.displayName) },
                                    onClick = {
                                        showAssignMenu = false
                                        onAssignAgent(member.userId)
                                    },
                                    leadingIcon = if (selected) {
                                        { Icon(Icons.Outlined.Done, contentDescription = null) }
                                    } else {
                                        null
                                    },
                                )
                            }
                            HorizontalDivider()
                            listOf("open" to "Mark Open", "pending" to "Mark Pending", "closed" to "Resolve / Close")
                                .forEach { (statusValue, label) ->
                                    val active = conv?.status == statusValue
                                    DropdownMenuItem(
                                        text = { Text(label) },
                                        onClick = {
                                            showAssignMenu = false
                                            onUpdateStatus(statusValue)
                                        },
                                        leadingIcon = if (active) {
                                            { Icon(Icons.Outlined.Done, contentDescription = null) }
                                        } else {
                                            null
                                        },
                                    )
                                }
                        }
                    }

                    IconButton(onClick = { showContactSheet = true }) {
                        Icon(
                            imageVector = Icons.Outlined.Info,
                            contentDescription = "Contact & Bookings",
                        )
                    }
                },
            )
        },
        bottomBar = {
            ChatComposerBar(
                text = state.composerText,
                isInternalNoteMode = state.isInternalNoteMode,
                isSending = state.isSending,
                isWindowOpen = state.isWindowOpen,
                showAttachMenu = showAttachMenu,
                onDismissAttachMenu = { showAttachMenu = false },
                onOpenAttachMenu = { showAttachMenu = true },
                onPickVisualMedia = {
                    showAttachMenu = false
                    onPickVisualMedia()
                },
                onPickDocument = {
                    showAttachMenu = false
                    onPickDocument()
                },
                onLaunchCamera = {
                    showAttachMenu = false
                    onLaunchCamera()
                },
                onOpenQuickReplies = {
                    initialPickerTab = if (state.isWindowOpen) 0 else 1
                    showQuickTemplateSheet = true
                },
                onTextChange = onComposerTextChange,
                onToggleInternalNote = onToggleInternalNoteMode,
                onSend = onSendComposer,
            )
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
        ) {
            if (!state.isWindowOpen && !state.isLoading) {
                Surface(
                    color = WarningAmber.copy(alpha = 0.14f),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = state.windowLabel.ifBlank {
                                "24h window closed — send an approved template"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1f),
                        )
                        TextButton(
                            onClick = {
                                initialPickerTab = 1
                                showQuickTemplateSheet = true
                            },
                        ) {
                            Text("Templates")
                        }
                    }
                }
            }

            when {
                state.isLoading -> {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator()
                    }
                }
                !state.errorMessage.isNullOrBlank() -> {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(24.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = state.errorMessage,
                            color = MaterialTheme.colorScheme.error,
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
                state.timelineItems.isEmpty() -> {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(24.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "No messages yet. Send a message or template to start.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                else -> {
                    val isDark = isSystemInDarkTheme()
                    LazyColumn(
                        state = listState,
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(
                            items = state.timelineItems,
                            key = { it.itemKey },
                            contentType = { it.contentType },
                        ) { item ->
                            when (item) {
                                is ChatTimelineItem.MessageItem -> {
                                    val msg = item.message
                                    if (msg.isSystemEvent) {
                                        SystemActivityPill(message = msg)
                                    } else {
                                        MessageBubbleRow(
                                            message = msg,
                                            apiBaseUrl = state.apiBaseUrl,
                                            isDark = isDark,
                                            onImageClick = { url -> zoomedImageUrl = url },
                                            onOpenMediaUrl = { url ->
                                                runCatching { uriHandler.openUri(url) }
                                            },
                                        )
                                    }
                                }
                                is ChatTimelineItem.NoteItem -> {
                                    InternalNoteBubble(
                                        noteText = item.note.noteText,
                                        authorName = item.authorName,
                                        createdAt = item.note.createdAt,
                                        isDark = isDark,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SystemActivityPill(message: Message) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            color = MaterialTheme.colorScheme.surfaceVariant,
            shape = RoundedCornerShape(999.dp),
        ) {
            Text(
                text = message.contentText?.takeIf { it.isNotBlank() } ?: "System update",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
            )
        }
    }
}

@Composable
private fun InternalNoteBubble(
    noteText: String,
    authorName: String,
    createdAt: String,
    isDark: Boolean,
) {
    val bgColor = if (isDark) NoteBubbleDark else NoteBubbleLight
    val time = remember(createdAt) { formatBubbleTime(createdAt) }

    Box(
        modifier = Modifier.fillMaxWidth(),
        contentAlignment = Alignment.CenterEnd,
    ) {
        Surface(
            color = bgColor,
            shape = RoundedCornerShape(14.dp),
            tonalElevation = 1.dp,
            modifier = Modifier.widthIn(max = 310.dp),
        ) {
            Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Outlined.StickyNote2,
                        contentDescription = null,
                        tint = WarningAmber,
                        modifier = Modifier.size(14.dp),
                    )
                    Text(
                        text = "Internal Note · $authorName",
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = WarningAmber,
                    )
                }
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = noteText,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                if (time.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = time,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.align(Alignment.End),
                    )
                }
            }
        }
    }
}

@Composable
private fun MessageBubbleRow(
    message: Message,
    apiBaseUrl: String,
    isDark: Boolean,
    onImageClick: (String) -> Unit,
    onOpenMediaUrl: (String) -> Unit,
) {
    val isInbound = message.isInbound
    val bubbleColor = when {
        isInbound && isDark -> InboundBubbleDark
        isInbound -> InboundBubbleLight
        !isInbound && isDark -> OutboundBubbleDark
        else -> OutboundBubbleLight
    }
    val bubbleShape = if (isInbound) {
        RoundedCornerShape(topStart = 4.dp, topEnd = 16.dp, bottomStart = 16.dp, bottomEnd = 16.dp)
    } else {
        RoundedCornerShape(topStart = 16.dp, topEnd = 4.dp, bottomStart = 16.dp, bottomEnd = 16.dp)
    }
    val resolvedMediaUrl = remember(message.mediaUrl, apiBaseUrl) {
        message.resolveMediaRequestUrl(apiBaseUrl)
    }
    val timeText = remember(message.createdAt) { formatBubbleTime(message.createdAt) }

    Box(
        modifier = Modifier.fillMaxWidth(),
        contentAlignment = if (isInbound) Alignment.CenterStart else Alignment.CenterEnd,
    ) {
        Surface(
            color = bubbleColor,
            shape = bubbleShape,
            shadowElevation = 1.dp,
            modifier = Modifier.widthIn(min = 90.dp, max = 310.dp),
        ) {
            Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                if (message.aiGenerated) {
                    StatusPill(
                        label = "AI Auto-Reply",
                        containerColor = MaterialTheme.colorScheme.tertiaryContainer,
                        contentColor = MaterialTheme.colorScheme.tertiary,
                        modifier = Modifier.padding(bottom = 4.dp),
                    )
                }

                if (message.contentType == "template" && !message.templateName.isNullOrBlank()) {
                    StatusPill(
                        label = "Template: ${message.templateName}",
                        containerColor = MaterialTheme.colorScheme.secondaryContainer,
                        contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
                        modifier = Modifier.padding(bottom = 4.dp),
                    )
                }

                if (message.contentType == "interactive" && !message.interactiveReplyId.isNullOrBlank()) {
                    StatusPill(
                        label = "Button Reply",
                        containerColor = MaterialTheme.colorScheme.primaryContainer,
                        contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                        modifier = Modifier.padding(bottom = 4.dp),
                    )
                }

                if (!resolvedMediaUrl.isNullOrBlank()) {
                    when (message.contentType) {
                        "image" -> {
                            AsyncImage(
                                model = resolvedMediaUrl,
                                contentDescription = "Image attachment",
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 140.dp, max = 240.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable { onImageClick(resolvedMediaUrl) },
                            )
                            Spacer(modifier = Modifier.height(6.dp))
                        }
                        "video", "audio", "document" -> {
                            val icon = when (message.contentType) {
                                "video" -> Icons.Outlined.Videocam
                                "audio" -> Icons.Outlined.AudioFile
                                else -> Icons.Outlined.Description
                            }
                            Surface(
                                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.65f),
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { onOpenMediaUrl(resolvedMediaUrl) },
                            ) {
                                Row(
                                    modifier = Modifier.padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(
                                        imageVector = icon,
                                        contentDescription = null,
                                        tint = MaterialTheme.colorScheme.primary,
                                    )
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = message.contentType.replaceFirstChar {
                                                it.titlecase(Locale.getDefault())
                                            },
                                            style = MaterialTheme.typography.labelLarge,
                                        )
                                        Text(
                                            text = message.mediaType ?: "Tap to open attachment",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                            }
                            Spacer(modifier = Modifier.height(6.dp))
                        }
                    }
                }

                if (!message.contentText.isNullOrBlank()) {
                    Text(
                        text = message.contentText,
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                }

                Spacer(modifier = Modifier.height(4.dp))

                Row(
                    modifier = Modifier.align(Alignment.End),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    if (timeText.isNotEmpty()) {
                        Text(
                            text = timeText,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (!isInbound) {
                        DeliveryTickIcon(status = message.status)
                    }
                }

                if (message.status == "failed" && !message.resolvedFailureReason.isNullOrBlank()) {
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = message.resolvedFailureReason.orEmpty(),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }
        }
    }
}

@Composable
private fun DeliveryTickIcon(status: String) {
    when (status) {
        "sending" -> Icon(
            imageVector = Icons.Outlined.Schedule,
            contentDescription = "Sending",
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(14.dp),
        )
        "sent" -> Icon(
            imageVector = Icons.Outlined.Done,
            contentDescription = "Sent",
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(14.dp),
        )
        "delivered" -> Icon(
            imageVector = Icons.Outlined.DoneAll,
            contentDescription = "Delivered",
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(15.dp),
        )
        "read" -> Icon(
            imageVector = Icons.Outlined.DoneAll,
            contentDescription = "Read",
            tint = Color(0xFF0EA5E9),
            modifier = Modifier.size(15.dp),
        )
        "failed" -> Icon(
            imageVector = Icons.Outlined.ErrorOutline,
            contentDescription = "Failed",
            tint = MaterialTheme.colorScheme.error,
            modifier = Modifier.size(15.dp),
        )
    }
}

@Composable
private fun ChatComposerBar(
    text: String,
    isInternalNoteMode: Boolean,
    isSending: Boolean,
    isWindowOpen: Boolean,
    showAttachMenu: Boolean,
    onDismissAttachMenu: () -> Unit,
    onOpenAttachMenu: () -> Unit,
    onPickVisualMedia: () -> Unit,
    onPickDocument: () -> Unit,
    onLaunchCamera: () -> Unit,
    onOpenQuickReplies: () -> Unit,
    onTextChange: (String) -> Unit,
    onToggleInternalNote: (Boolean) -> Unit,
    onSend: () -> Unit,
) {
    Surface(
        tonalElevation = 3.dp,
        color = if (isInternalNoteMode) {
            WarningAmber.copy(alpha = 0.12f)
        } else {
            MaterialTheme.colorScheme.surface
        },
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            HorizontalDivider(color = MaterialTheme.colorScheme.outline.copy(alpha = 0.4f))

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Outlined.StickyNote2,
                        contentDescription = null,
                        tint = if (isInternalNoteMode) WarningAmber else MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = if (isInternalNoteMode) "Internal Note (team only)" else "WhatsApp Reply",
                        style = MaterialTheme.typography.labelMedium,
                        color = if (isInternalNoteMode) WarningAmber else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Switch(
                    checked = isInternalNoteMode,
                    onCheckedChange = onToggleInternalNote,
                )
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 6.dp, end = 10.dp, bottom = 8.dp),
                verticalAlignment = Alignment.Bottom,
            ) {
                Box {
                    IconButton(
                        onClick = onOpenAttachMenu,
                        enabled = !isSending && !isInternalNoteMode && isWindowOpen,
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.AttachFile,
                            contentDescription = "Attach media",
                        )
                    }
                    DropdownMenu(
                        expanded = showAttachMenu,
                        onDismissRequest = onDismissAttachMenu,
                    ) {
                        DropdownMenuItem(
                            text = { Text("Photo or Video") },
                            leadingIcon = { Icon(Icons.Outlined.Image, contentDescription = null) },
                            onClick = onPickVisualMedia,
                        )
                        DropdownMenuItem(
                            text = { Text("Take Photo") },
                            leadingIcon = { Icon(Icons.Outlined.CameraAlt, contentDescription = null) },
                            onClick = onLaunchCamera,
                        )
                        DropdownMenuItem(
                            text = { Text("Document or Audio") },
                            leadingIcon = { Icon(Icons.Outlined.FolderOpen, contentDescription = null) },
                            onClick = onPickDocument,
                        )
                    }
                }

                IconButton(
                    onClick = onOpenQuickReplies,
                    enabled = !isSending,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Bolt,
                        contentDescription = "Quick Replies & Templates",
                    )
                }

                OutlinedTextField(
                    value = text,
                    onValueChange = onTextChange,
                    placeholder = {
                        Text(
                            text = when {
                                isInternalNoteMode -> "Write an internal note..."
                                !isWindowOpen -> "Window closed — use Templates (⚡)"
                                else -> "Type a message..."
                            },
                        )
                    },
                    maxLines = 4,
                    shape = RoundedCornerShape(22.dp),
                    modifier = Modifier.weight(1f),
                )

                Spacer(modifier = Modifier.width(6.dp))

                val canSend = text.isNotBlank() && !isSending && (isInternalNoteMode || isWindowOpen)
                FilledIconButton(
                    onClick = onSend,
                    enabled = canSend,
                    colors = IconButtonDefaults.filledIconButtonColors(
                        containerColor = if (isInternalNoteMode) {
                            WarningAmber
                        } else {
                            MaterialTheme.colorScheme.primary
                        },
                    ),
                ) {
                    if (isSending) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.onPrimary,
                        )
                    } else {
                        Icon(
                            imageVector = Icons.AutoMirrored.Outlined.Send,
                            contentDescription = "Send",
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun QuickReplyAndTemplateSheet(
    quickReplies: List<QuickReply>,
    templates: List<MessageTemplate>,
    isWindowOpen: Boolean,
    windowLabel: String,
    initialTab: Int,
    onDismiss: () -> Unit,
    onSelectQuickReply: (QuickReply) -> Unit,
    onSendTemplate: (MessageTemplate, List<String>) -> Unit,
) {
    var selectedTab by remember(initialTab) { mutableIntStateOf(initialTab) }
    var templateForParams by remember { mutableStateOf<MessageTemplate?>(null) }

    templateForParams?.let { tmpl ->
        TemplateVariableDialog(
            template = tmpl,
            onDismiss = { templateForParams = null },
            onConfirm = { params ->
                templateForParams = null
                onSendTemplate(tmpl, params)
            },
        )
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
        ) {
            if (windowLabel.isNotBlank()) {
                StatusPill(
                    label = windowLabel,
                    containerColor = if (isWindowOpen) {
                        MaterialTheme.colorScheme.primaryContainer
                    } else {
                        WarningAmber.copy(alpha = 0.2f)
                    },
                    contentColor = if (isWindowOpen) {
                        MaterialTheme.colorScheme.onPrimaryContainer
                    } else {
                        WarningAmber
                    },
                    modifier = Modifier.padding(bottom = 8.dp),
                )
            }

            PrimaryTabRow(selectedTabIndex = selectedTab) {
                Tab(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    text = { Text("Quick Replies (${quickReplies.size})") },
                )
                Tab(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    text = { Text("Templates (${templates.size})") },
                )
            }

            Spacer(modifier = Modifier.height(12.dp))

            if (selectedTab == 0) {
                if (quickReplies.isEmpty()) {
                    Text(
                        text = "No quick replies configured in this workspace.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = 24.dp),
                    )
                } else {
                    LazyColumn(
                        modifier = Modifier.heightIn(max = 360.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(
                            items = quickReplies,
                            key = { it.id },
                            contentType = { "quick_reply" },
                        ) { qr ->
                            Card(
                                onClick = { onSelectQuickReply(qr) },
                                shape = RoundedCornerShape(12.dp),
                                colors = CardDefaults.cardColors(
                                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                                ),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.padding(12.dp)) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Text(
                                            text = qr.title,
                                            style = MaterialTheme.typography.titleSmall,
                                            fontWeight = FontWeight.SemiBold,
                                        )
                                        StatusPill(
                                            label = qr.kind,
                                            containerColor = MaterialTheme.colorScheme.secondaryContainer,
                                            contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
                                        )
                                    }
                                    if (!qr.contentText.isNullOrBlank()) {
                                        Spacer(modifier = Modifier.height(4.dp))
                                        Text(
                                            text = qr.contentText,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 3,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            } else {
                if (templates.isEmpty()) {
                    Text(
                        text = "No APPROVED templates found.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = 24.dp),
                    )
                } else {
                    LazyColumn(
                        modifier = Modifier.heightIn(max = 360.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(
                            items = templates,
                            key = { it.id },
                            contentType = { "template" },
                        ) { template ->
                            Card(
                                onClick = {
                                    if (template.bodyVariableCount > 0) {
                                        templateForParams = template
                                    } else {
                                        onSendTemplate(template, emptyList())
                                    }
                                },
                                shape = RoundedCornerShape(12.dp),
                                colors = CardDefaults.cardColors(
                                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                                ),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.padding(12.dp)) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Text(
                                            text = template.name,
                                            style = MaterialTheme.typography.titleSmall,
                                            fontWeight = FontWeight.SemiBold,
                                        )
                                        StatusPill(
                                            label = "${template.category} · ${template.language}",
                                            containerColor = MaterialTheme.colorScheme.primaryContainer,
                                            contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                                        )
                                    }
                                    Spacer(modifier = Modifier.height(4.dp))
                                    Text(
                                        text = template.bodyText,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        maxLines = 4,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TemplateVariableDialog(
    template: MessageTemplate,
    onDismiss: () -> Unit,
    onConfirm: (List<String>) -> Unit,
) {
    val count = template.bodyVariableCount
    val values = remember(template.id, count) {
        mutableStateListOf(*Array(count) { "" })
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Fill Template Variables") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = template.bodyText,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                for (i in 0 until count) {
                    OutlinedTextField(
                        value = values[i],
                        onValueChange = { values[i] = it },
                        label = { Text("Variable {{${i + 1}}}") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onConfirm(values.toList()) },
                enabled = values.all { it.isNotBlank() },
            ) {
                Text("Send Template")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        },
    )
}

private const val MAX_ATTACHMENT_BYTES = 16 * 1024 * 1024

private data class AttachmentPayload(
    val fileName: String,
    val mimeType: String?,
    val bytes: ByteArray,
)

private sealed interface AttachmentReadResult {
    data class Success(val payload: AttachmentPayload) : AttachmentReadResult
    data object TooLarge : AttachmentReadResult
    data object Failed : AttachmentReadResult
}

private fun readUriAttachment(
    context: Context,
    uri: Uri,
    fallbackMime: String?,
): AttachmentReadResult {
    val resolver = context.contentResolver
    val mimeType = resolver.getType(uri) ?: fallbackMime
    var resolvedName = "attachment_${System.currentTimeMillis()}"
    var declaredSize = -1L

    resolver.query(
        uri,
        arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
        null,
        null,
        null,
    )?.use { cursor ->
        if (cursor.moveToFirst()) {
            val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (nameIdx >= 0) {
                cursor.getString(nameIdx)?.takeIf { it.isNotBlank() }?.let { resolvedName = it }
            }
            val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
            if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                declaredSize = cursor.getLong(sizeIdx)
            }
        }
    }

    if (declaredSize > MAX_ATTACHMENT_BYTES) {
        return AttachmentReadResult.TooLarge
    }

    return runCatching {
        resolver.openInputStream(uri)?.use { input ->
            val initialCapacity = if (declaredSize in 1..MAX_ATTACHMENT_BYTES) {
                declaredSize.toInt()
            } else {
                8192
            }
            val out = ByteArrayOutputStream(initialCapacity)
            val buffer = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                total += read
                if (total > MAX_ATTACHMENT_BYTES) {
                    return@use AttachmentReadResult.TooLarge
                }
                out.write(buffer, 0, read)
            }
            AttachmentReadResult.Success(
                AttachmentPayload(
                    fileName = resolvedName,
                    mimeType = mimeType,
                    bytes = out.toByteArray(),
                ),
            )
        } ?: AttachmentReadResult.Failed
    }.getOrDefault(AttachmentReadResult.Failed)
}

private fun createCameraTempUri(context: Context): Uri {
    val dir = File(context.cacheDir, "camera").apply { mkdirs() }
    val photoFile = File(dir, "capture_${System.currentTimeMillis()}.jpg")
    return FileProvider.getUriForFile(
        context,
        "${context.packageName}.fileprovider",
        photoFile,
    )
}

private val BubbleTimeFormatter = DateTimeFormatter.ofPattern("HH:mm", Locale.getDefault())

private fun formatBubbleTime(isoTimestamp: String?): String {
    if (isoTimestamp.isNullOrBlank()) return ""
    return runCatching {
        BubbleTimeFormatter.format(
            Instant.parse(isoTimestamp.trim()).atZone(ZoneId.systemDefault()),
        )
    }.getOrDefault("")
}

@Preview(showBackground = true)
@Composable
private fun ChatContentPreview() {
    WacrmTheme(dynamicColor = false) {
        ChatContent(
            state = ChatUiState(
                conversationId = "conv-1",
                conversation = Conversation(
                    id = "conv-1",
                    contactId = "c-1",
                    aiAutoreplyDisabled = false,
                ),
                contact = Contact(
                    id = "c-1",
                    name = "Aisyah Tan",
                    phone = "+60123456789",
                ),
                timelineItems = listOf(
                    ChatTimelineItem.MessageItem(
                        Message(
                            id = "m-1",
                            conversationId = "conv-1",
                            senderType = "customer",
                            contentText = "Hi! Can we schedule a consultation tomorrow?",
                            createdAt = "2026-12-06T09:10:00Z",
                        ),
                    ),
                    ChatTimelineItem.MessageItem(
                        Message(
                            id = "m-2",
                            conversationId = "conv-1",
                            senderType = "bot",
                            contentText = "Sure! What time works best for you?",
                            aiGenerated = true,
                            status = "read",
                            createdAt = "2026-12-06T09:11:00Z",
                        ),
                    ),
                ),
                isLoading = false,
                isWindowOpen = true,
            ),
            onNavigateBack = {},
            onToggleAiPause = {},
            onAssignAgent = {},
            onUpdateStatus = {},
            onComposerTextChange = {},
            onToggleInternalNoteMode = {},
            onSendComposer = {},
            onPickVisualMedia = {},
            onPickDocument = {},
            onLaunchCamera = {},
            onUseQuickReply = {},
            onSendTemplate = { _, _ -> },
            onSaveContact = { _, _ -> },
            onToggleTag = {},
            onAddNote = {},
            onFetchSlots = {},
            onCreateBooking = { _, _, _, _, _, _, _ -> },
            onDismissBanner = {},
        )
    }
}
