package com.wacrm.android.fcm

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.wacrm.android.MainActivity
import com.wacrm.android.R
import com.wacrm.android.data.repository.DeviceTokenRepository
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

object NotificationHelper {

    const val CHANNEL_ID = "wacrm_leads"
    const val EXTRA_CONVERSATION_ID = "conversation_id"
    const val EXTRA_CONVERSATION_ID_CAMEL = "conversationId"
    const val EXTRA_ROUTE = "route"

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return
        val existing = manager.getNotificationChannel(CHANNEL_ID)
        if (existing != null) return

        val channel = NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.notification_channel_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = context.getString(R.string.notification_channel_description)
            enableVibration(true)
        }
        manager.createNotificationChannel(channel)
    }

    fun hasNotificationPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun showMessageNotification(
        context: Context,
        title: String,
        body: String,
        conversationId: String?,
        route: String?,
    ) {
        ensureChannel(context)
        if (!hasNotificationPermission(context)) return

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (!conversationId.isNullOrBlank()) {
                putExtra(EXTRA_CONVERSATION_ID, conversationId)
                putExtra(EXTRA_CONVERSATION_ID_CAMEL, conversationId)
            }
            putExtra(EXTRA_ROUTE, route?.takeIf { it.isNotBlank() } ?: "chat")
        }

        val notificationId = (conversationId?.takeIf { it.isNotBlank() } ?: title).hashCode()
        val pendingIntent = PendingIntent.getActivity(
            context,
            notificationId,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        runCatching {
            NotificationManagerCompat.from(context).notify(notificationId, notification)
        }
    }

    suspend fun syncCurrentFcmToken(
        context: Context,
        userId: String?,
        accountId: String?,
        deviceTokenRepository: DeviceTokenRepository,
    ) {
        if (userId.isNullOrBlank() || accountId.isNullOrBlank()) return
        val appContext = context.applicationContext
        val firebaseInitialized = runCatching {
            FirebaseApp.getApps(appContext).isNotEmpty()
        }.getOrDefault(false)
        if (!firebaseInitialized) return

        val token = fetchFirebaseTokenOrNull() ?: return
        deviceTokenRepository.registerDeviceToken(
            userId = userId,
            accountId = accountId,
            token = token,
        )
    }

    private suspend fun fetchFirebaseTokenOrNull(): String? =
        suspendCancellableCoroutine { continuation ->
            runCatching {
                FirebaseMessaging.getInstance().token
                    .addOnCompleteListener { task ->
                        if (continuation.isActive) {
                            val token = if (task.isSuccessful) task.result else null
                            continuation.resume(token?.takeIf { it.isNotBlank() })
                        }
                    }
            }.onFailure {
                if (continuation.isActive) {
                    continuation.resume(null)
                }
            }
        }
}
