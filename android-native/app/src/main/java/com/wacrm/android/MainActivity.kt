package com.wacrm.android

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.wacrm.android.fcm.NotificationHelper
import com.wacrm.android.ui.navigation.WacrmNavGraph
import com.wacrm.android.ui.theme.WacrmTheme
import kotlinx.coroutines.flow.MutableStateFlow

data class NotificationDeepLink(
    val conversationId: String,
    val route: String = "chat",
)

class MainActivity : ComponentActivity() {

    private val pendingDeepLink = MutableStateFlow<NotificationDeepLink?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        NotificationHelper.ensureChannel(this)
        extractDeepLink(intent)

        val appContainer = (application as WacrmApplication).container
        setContent {
            WacrmTheme {
                val deepLink by pendingDeepLink.collectAsStateWithLifecycle()
                WacrmNavGraph(
                    container = appContainer,
                    pendingDeepLink = deepLink,
                    onDeepLinkConsumed = { pendingDeepLink.value = null },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        extractDeepLink(intent)
    }

    private fun extractDeepLink(intent: Intent?) {
        if (intent == null) return
        val convId = intent.getStringExtra(NotificationHelper.EXTRA_CONVERSATION_ID)
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?: intent.getStringExtra(NotificationHelper.EXTRA_CONVERSATION_ID_CAMEL)
                ?.trim()
                ?.takeIf { it.isNotEmpty() }
            ?: return

        if (!UUID_REGEX.matches(convId)) return

        val routeExtra = intent.getStringExtra(NotificationHelper.EXTRA_ROUTE)?.trim()
        if (!routeExtra.isNullOrEmpty() && !routeExtra.equals("chat", ignoreCase = true)) {
            return
        }

        pendingDeepLink.value = NotificationDeepLink(
            conversationId = convId,
            route = "chat",
        )
    }

    private companion object {
        val UUID_REGEX = Regex(
            "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
        )
    }
}
