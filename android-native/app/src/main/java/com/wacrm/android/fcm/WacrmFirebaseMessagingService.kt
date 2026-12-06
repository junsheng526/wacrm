package com.wacrm.android.fcm

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.wacrm.android.WacrmApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class WacrmFirebaseMessagingService : FirebaseMessagingService() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        if (token.isBlank()) return

        val app = application as? WacrmApplication ?: return
        val container = app.container

        serviceScope.launch {
            container.deviceTokenRepository.saveLastFcmToken(token)
            val notificationsEnabled = runCatching {
                container.deviceTokenRepository.notificationsEnabledFlow.first()
            }.getOrDefault(true)
            if (!notificationsEnabled) return@launch

            runCatching { container.authRepository.awaitSessionInitialization() }
            val userId = container.authRepository.currentUserIdOrNull() ?: return@launch
            val accountId = container.authRepository.currentAccount.value?.id
                ?: container.deviceTokenRepository.getSelectedAccountId()
                ?: return@launch

            container.deviceTokenRepository.registerDeviceToken(
                userId = userId,
                accountId = accountId,
                token = token,
            )
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)

        val app = application as? WacrmApplication ?: return
        val container = app.container

        serviceScope.launch {
            val notificationsEnabled = runCatching {
                container.deviceTokenRepository.notificationsEnabledFlow.first()
            }.getOrDefault(true)
            if (!notificationsEnabled) return@launch

            val data = message.data
            val title = message.notification?.title
                ?: data["title"]
                ?: "New WhatsApp message"
            val body = message.notification?.body
                ?: data["body"]
                ?: "Tap to open conversation"
            val conversationId = data[NotificationHelper.EXTRA_CONVERSATION_ID]
                ?: data[NotificationHelper.EXTRA_CONVERSATION_ID_CAMEL]
            val route = data[NotificationHelper.EXTRA_ROUTE] ?: "chat"

            NotificationHelper.showMessageNotification(
                context = applicationContext,
                title = title,
                body = body,
                conversationId = conversationId,
                route = route,
            )
        }
    }

    override fun onDestroy() {
        serviceScope.cancel()
        super.onDestroy()
    }
}
