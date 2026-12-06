package com.wacrm.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import coil.compose.AsyncImage
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

inline fun <reified VM : ViewModel> simpleViewModelFactory(
    crossinline creator: () -> VM,
): ViewModelProvider.Factory = object : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
        if (modelClass.isAssignableFrom(VM::class.java)) {
            return creator() as T
        }
        throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
    }
}

private val AvatarPalette = listOf(
    Color(0xFF059669),
    Color(0xFF0284C7),
    Color(0xFF7C3AED),
    Color(0xFFD97706),
    Color(0xFFDB2777),
    Color(0xFF0D9488),
    Color(0xFF4F46E5),
)

fun extractInitials(displayName: String): String {
    val clean = displayName.trim().removePrefix("@").removePrefix("+")
    if (clean.isEmpty()) return "?"
    val parts = clean.split(Regex("\\s+")).filter { it.isNotBlank() }
    return when {
        parts.size >= 2 -> "${parts[0].first()}${parts[1].first()}".uppercase(Locale.getDefault())
        clean.length >= 2 -> clean.take(2).uppercase(Locale.getDefault())
        else -> clean.uppercase(Locale.getDefault())
    }
}

@Composable
fun AvatarCircle(
    name: String,
    avatarUrl: String? = null,
    seedKey: String = name,
    size: Dp = 46.dp,
    modifier: Modifier = Modifier,
) {
    val bgColor = remember(seedKey) {
        val index = abs(seedKey.hashCode()) % AvatarPalette.size
        AvatarPalette[index]
    }
    val initials = remember(name) { extractInitials(name) }

    Box(
        modifier = modifier
            .size(size)
            .clip(CircleShape)
            .background(bgColor.copy(alpha = 0.16f)),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = initials,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = bgColor,
        )
        if (!avatarUrl.isNullOrBlank()) {
            AsyncImage(
                model = avatarUrl,
                contentDescription = name,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(size)
                    .clip(CircleShape),
            )
        }
    }
}

@Composable
fun StatusPill(
    label: String,
    containerColor: Color,
    contentColor: Color,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier,
        color = containerColor,
        shape = RoundedCornerShape(999.dp),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = contentColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
        )
    }
}

private val TimeOnlyFormatter = DateTimeFormatter.ofPattern("HH:mm", Locale.getDefault())
private val DayOfWeekFormatter = DateTimeFormatter.ofPattern("EEE", Locale.getDefault())
private val ShortDateFormatter = DateTimeFormatter.ofPattern("MMM d", Locale.getDefault())

fun formatRelativeTimestamp(isoTimestamp: String?): String {
    if (isoTimestamp.isNullOrBlank()) return ""
    return runCatching {
        val instant = Instant.parse(isoTimestamp.trim())
        val now = Instant.now()
        val minutes = Duration.between(instant, now).toMinutes()
        val zone = ZoneId.systemDefault()
        val localDateTime = instant.atZone(zone)
        val today = LocalDate.now(zone)
        val msgDate = localDateTime.toLocalDate()

        when {
            minutes < 1 -> "Now"
            minutes < 60 -> "${minutes}m"
            msgDate == today -> TimeOnlyFormatter.format(localDateTime)
            msgDate == today.minusDays(1) -> "Yesterday"
            !msgDate.isBefore(today.minusDays(6)) -> DayOfWeekFormatter.format(localDateTime)
            else -> ShortDateFormatter.format(localDateTime)
        }
    }.getOrDefault("")
}
