package com.wacrm.android.ui.screens.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.VideoCall
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.wacrm.android.data.model.AvailableSlot
import com.wacrm.android.data.model.Booking
import com.wacrm.android.data.model.BookingSlotsResponse
import com.wacrm.android.data.model.Contact
import com.wacrm.android.data.model.ContactNote
import com.wacrm.android.data.model.Tag
import com.wacrm.android.ui.components.AvatarCircle
import com.wacrm.android.ui.components.StatusPill
import com.wacrm.android.ui.components.formatRelativeTimestamp
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ContactDetailSheet(
    contact: Contact?,
    allTags: List<Tag>,
    contactTags: List<Tag>,
    contactNotes: List<ContactNote>,
    upcomingBookings: List<Booking>,
    slotsResponse: BookingSlotsResponse?,
    isLoadingSlots: Boolean,
    isCreatingBooking: Boolean,
    isUpdatingContact: Boolean,
    onDismiss: () -> Unit,
    onSaveContact: (name: String, email: String) -> Unit,
    onToggleTag: (Tag) -> Unit,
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
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current

    var nameInput by remember(contact?.id, contact?.name) {
        mutableStateOf(contact?.name.orEmpty())
    }
    var emailInput by remember(contact?.id, contact?.email) {
        mutableStateOf(contact?.email.orEmpty())
    }
    var newNoteInput by remember { mutableStateOf("") }
    var showQuickBookDialog by remember { mutableStateOf(false) }

    if (showQuickBookDialog) {
        QuickBookDialog(
            contact = contact,
            slotsResponse = slotsResponse,
            isLoadingSlots = isLoadingSlots,
            isCreatingBooking = isCreatingBooking,
            onDismiss = { showQuickBookDialog = false },
            onFetchSlots = onFetchSlots,
            onCreateBooking = { title, start, end, tz, custEmail, notes ->
                onCreateBooking(title, start, end, tz, custEmail, notes) {
                    showQuickBookDialog = false
                }
            },
        )
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AvatarCircle(
                    name = contact?.displayName ?: "Contact",
                    avatarUrl = contact?.avatarUrl,
                    seedKey = contact?.id ?: "contact",
                    size = 50.dp,
                )
                Spacer(modifier = Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = contact?.displayName ?: "Contact Details",
                        style = MaterialTheme.typography.titleLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (!contact?.displayHandle.isNullOrBlank()) {
                        Text(
                            text = contact?.displayHandle.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                if (!contact?.displayHandle.isNullOrBlank()) {
                    IconButton(
                        onClick = {
                            copyToClipboard(context, "Contact", contact?.displayHandle.orEmpty())
                        },
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.ContentCopy,
                            contentDescription = "Copy phone or handle",
                        )
                    }
                }
            }

            HorizontalDivider()

            Text(
                text = "Contact Info",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
            )

            OutlinedTextField(
                value = nameInput,
                onValueChange = { nameInput = it },
                label = { Text("Name") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = emailInput,
                onValueChange = { emailInput = it },
                label = { Text("Email") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Button(
                onClick = { onSaveContact(nameInput, emailInput) },
                enabled = !isUpdatingContact && contact != null,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.align(Alignment.End),
            ) {
                if (isUpdatingContact) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = MaterialTheme.colorScheme.onPrimary,
                    )
                } else {
                    Text("Save Contact")
                }
            }

            HorizontalDivider()

            Text(
                text = "Tags",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
            )

            if (allTags.isEmpty()) {
                Text(
                    text = "No workspace tags created yet.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                val assignedIds = remember(contactTags) { contactTags.map { it.id }.toSet() }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    allTags.forEach { tag ->
                        val selected = tag.id in assignedIds
                        val tagColor = parseHexColor(tag.color, MaterialTheme.colorScheme.primary)
                        FilterChip(
                            selected = selected,
                            onClick = { onToggleTag(tag) },
                            label = { Text(tag.name) },
                            leadingIcon = if (selected) {
                                {
                                    Icon(
                                        imageVector = Icons.Outlined.Check,
                                        contentDescription = null,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            } else {
                                null
                            },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = tagColor.copy(alpha = 0.18f),
                                selectedLabelColor = tagColor,
                                selectedLeadingIconColor = tagColor,
                            ),
                        )
                    }
                }
            }

            HorizontalDivider()

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "Upcoming Bookings",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                )
                OutlinedButton(
                    onClick = { showQuickBookDialog = true },
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Add,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("Quick Book")
                }
            }

            if (upcomingBookings.isEmpty()) {
                Text(
                    text = "No upcoming bookings for this contact.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                upcomingBookings.forEach { booking ->
                    BookingCard(
                        booking = booking,
                        onCopyLink = { url -> copyToClipboard(context, "Meeting Link", url) },
                        onOpenLink = { url ->
                            runCatching { uriHandler.openUri(url) }
                        },
                    )
                }
            }

            HorizontalDivider()

            Text(
                text = "Internal Notes",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = newNoteInput,
                    onValueChange = { newNoteInput = it },
                    placeholder = { Text("Add private team note...") },
                    modifier = Modifier.weight(1f),
                    maxLines = 3,
                )
                Button(
                    onClick = {
                        val trimmed = newNoteInput.trim()
                        if (trimmed.isNotEmpty()) {
                            onAddNote(trimmed)
                            newNoteInput = ""
                        }
                    },
                    enabled = newNoteInput.isNotBlank(),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("Add")
                }
            }

            if (contactNotes.isEmpty()) {
                Text(
                    text = "No internal notes yet.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                contactNotes.asReversed().take(10).forEach { note ->
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text(
                                text = note.noteText,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                            val ts = formatRelativeTimestamp(note.createdAt)
                            if (ts.isNotEmpty()) {
                                Spacer(modifier = Modifier.height(4.dp))
                                Text(
                                    text = ts,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun BookingCard(
    booking: Booking,
    onCopyLink: (String) -> Unit,
    onOpenLink: (String) -> Unit,
) {
    val formattedRange = remember(booking.startTime, booking.endTime, booking.timezone) {
        formatBookingRange(booking.startTime, booking.endTime, booking.timezone)
    }
    val link = booking.meetLink?.takeIf { it.isNotBlank() }
        ?: booking.locationOrLink?.takeIf { it.startsWith("http", ignoreCase = true) }

    Card(
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
        ),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.weight(1f),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Event,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = booking.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                StatusPill(
                    label = booking.status.replaceFirstChar { it.titlecase(Locale.getDefault()) },
                    containerColor = MaterialTheme.colorScheme.primaryContainer,
                    contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                )
            }

            Text(
                text = formattedRange,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            if (!link.isNullOrBlank()) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = { onCopyLink(link) },
                        shape = RoundedCornerShape(8.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.ContentCopy,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp),
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Copy Meet")
                    }
                    Button(
                        onClick = { onOpenLink(link) },
                        shape = RoundedCornerShape(8.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.VideoCall,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp),
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Join")
                        Spacer(modifier = Modifier.width(4.dp))
                        Icon(
                            imageVector = Icons.AutoMirrored.Outlined.OpenInNew,
                            contentDescription = null,
                            modifier = Modifier.size(14.dp),
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuickBookDialog(
    contact: Contact?,
    slotsResponse: BookingSlotsResponse?,
    isLoadingSlots: Boolean,
    isCreatingBooking: Boolean,
    onDismiss: () -> Unit,
    onFetchSlots: (String) -> Unit,
    onCreateBooking: (
        title: String,
        startTime: String,
        endTime: String?,
        timezone: String?,
        customerEmail: String?,
        notes: String?,
    ) -> Unit,
) {
    val workspaceZone = remember(slotsResponse?.timezone) {
        slotsResponse?.timezone
            ?.takeIf { it.isNotBlank() }
            ?.let { tz -> runCatching { ZoneId.of(tz) }.getOrNull() }
            ?: ZoneId.systemDefault()
    }
    val dates = remember(workspaceZone) {
        val today = LocalDate.now(workspaceZone)
        (0L until 14L).map { today.plusDays(it) }
    }
    var hasUserPickedDate by remember { mutableStateOf(false) }
    var selectedDate by remember { mutableStateOf(dates.first()) }
    var selectedSlot by remember { mutableStateOf<AvailableSlot?>(null) }
    var title by remember { mutableStateOf("Consultation") }
    var customerEmail by remember(contact?.email) { mutableStateOf(contact?.email.orEmpty()) }
    var notes by remember { mutableStateOf("") }

    LaunchedEffect(workspaceZone) {
        if (!hasUserPickedDate && selectedDate != dates.first()) {
            selectedDate = dates.first()
        }
    }

    val dateString = remember(selectedDate) { selectedDate.toString() }
    val chipFormatter = remember { DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault()) }

    LaunchedEffect(dateString) {
        selectedSlot = null
        onFetchSlots(dateString)
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 6.dp,
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
        ) {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "Quick Book Appointment",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                    )
                    IconButton(onClick = onDismiss) {
                        Icon(imageVector = Icons.Outlined.Close, contentDescription = "Close")
                    }
                }

                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Appointment Title") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                OutlinedTextField(
                    value = customerEmail,
                    onValueChange = { customerEmail = it },
                    label = { Text("Customer Email (for Calendar Invite)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                Text(
                    text = "Select Date",
                    style = MaterialTheme.typography.labelLarge,
                )

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    dates.forEach { date ->
                        FilterChip(
                            selected = date == selectedDate,
                            onClick = {
                                hasUserPickedDate = true
                                selectedDate = date
                            },
                            label = { Text(chipFormatter.format(date)) },
                        )
                    }
                }

                Text(
                    text = if (slotsResponse != null) {
                        "Available Slots (${slotsResponse.timezone})"
                    } else {
                        "Available Slots"
                    },
                    style = MaterialTheme.typography.labelLarge,
                )

                when {
                    isLoadingSlots -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 16.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            CircularProgressIndicator(modifier = Modifier.size(28.dp))
                        }
                    }
                    slotsResponse != null && !slotsResponse.enabled -> {
                        Text(
                            text = "Online bookings are currently disabled in workspace settings.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                    slotsResponse == null || slotsResponse.slots.isEmpty() -> {
                        Text(
                            text = "No available slots on this date. Try another day.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    else -> {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            slotsResponse.slots.forEach { slot ->
                                FilterChip(
                                    selected = selectedSlot?.start == slot.start,
                                    onClick = { selectedSlot = slot },
                                    label = { Text(slot.label) },
                                )
                            }
                        }
                    }
                }

                OutlinedTextField(
                    value = notes,
                    onValueChange = { notes = it },
                    label = { Text("Notes (optional)") },
                    maxLines = 3,
                    modifier = Modifier.fillMaxWidth(),
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = onDismiss, enabled = !isCreatingBooking) {
                        Text("Cancel")
                    }
                    Spacer(modifier = Modifier.width(8.dp))
                    Button(
                        onClick = {
                            val slot = selectedSlot ?: return@Button
                            onCreateBooking(
                                title,
                                slot.start,
                                slot.end,
                                slotsResponse?.timezone,
                                customerEmail,
                                notes,
                            )
                        },
                        enabled = !isCreatingBooking && selectedSlot != null,
                        shape = RoundedCornerShape(10.dp),
                    ) {
                        if (isCreatingBooking) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.onPrimary,
                            )
                        } else {
                            Text("Confirm Booking")
                        }
                    }
                }
            }
        }
    }
}

private fun parseHexColor(hex: String, fallback: Color): Color {
    return runCatching {
        val clean = hex.trim().removePrefix("#")
        val parsed = clean.toLong(16)
        when (clean.length) {
            6 -> Color(parsed or 0xFF000000L)
            8 -> Color(parsed)
            else -> fallback
        }
    }.getOrDefault(fallback)
}

private fun formatBookingRange(startIso: String, endIso: String, timezone: String): String {
    return runCatching {
        val zone = runCatching { ZoneId.of(timezone) }.getOrElse { ZoneId.systemDefault() }
        val start = Instant.parse(startIso).atZone(zone)
        val end = Instant.parse(endIso).atZone(zone)
        val dateFmt = DateTimeFormatter.ofPattern("EEE, MMM d · HH:mm", Locale.getDefault())
        val timeFmt = DateTimeFormatter.ofPattern("HH:mm", Locale.getDefault())
        "${dateFmt.format(start)} – ${timeFmt.format(end)} ($timezone)"
    }.getOrElse { startIso }
}

private fun copyToClipboard(context: Context, label: String, text: String) {
    val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    manager.setPrimaryClip(ClipData.newPlainText(label, text))
    Toast.makeText(context, "$label copied", Toast.LENGTH_SHORT).show()
}
