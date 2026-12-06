package com.wacrm.android.ui.navigation

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.wacrm.android.NotificationDeepLink
import com.wacrm.android.di.AppContainer
import com.wacrm.android.fcm.NotificationHelper
import com.wacrm.android.ui.components.simpleViewModelFactory
import com.wacrm.android.ui.screens.chat.ChatScreen
import com.wacrm.android.ui.screens.chat.ChatViewModel
import com.wacrm.android.ui.screens.inbox.InboxListScreen
import com.wacrm.android.ui.screens.inbox.InboxViewModel
import com.wacrm.android.ui.screens.login.LoginScreen
import com.wacrm.android.ui.screens.login.LoginViewModel
import com.wacrm.android.ui.screens.settings.SettingsScreen
import com.wacrm.android.ui.screens.settings.SettingsViewModel
import io.github.jan.supabase.auth.status.SessionStatus
import kotlinx.coroutines.launch

object WacrmRoutes {
    const val LOGIN = "login"
    const val INBOX = "inbox"
    const val SETTINGS = "settings"
    const val CHAT = "chat/{conversationId}"
    const val ARG_CONVERSATION_ID = "conversationId"

    fun chat(conversationId: String): String =
        "chat/${Uri.encode(conversationId)}"
}

@Composable
fun WacrmNavGraph(
    container: AppContainer,
    pendingDeepLink: NotificationDeepLink?,
    onDeepLinkConsumed: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val navController = rememberNavController()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val sessionStatus by container.authRepository.sessionStatus.collectAsStateWithLifecycle()
    val currentAccount by container.authRepository.currentAccount.collectAsStateWithLifecycle()
    val notificationsEnabled by container.deviceTokenRepository.notificationsEnabledFlow
        .collectAsStateWithLifecycle(initialValue = true)

    LaunchedEffect(sessionStatus) {
        if (sessionStatus is SessionStatus.NotAuthenticated) {
            val currentRoute = navController.currentBackStackEntry?.destination?.route
            if (currentRoute != null && currentRoute != WacrmRoutes.LOGIN) {
                navController.navigate(WacrmRoutes.LOGIN) {
                    popUpTo(navController.graph.id) { inclusive = true }
                    launchSingleTop = true
                }
            }
        }
    }

    LaunchedEffect(sessionStatus, currentAccount, notificationsEnabled) {
        val accountId = currentAccount?.id
        val userId = container.authRepository.currentUserIdOrNull()
        if (sessionStatus is SessionStatus.Authenticated &&
            !accountId.isNullOrBlank() &&
            !userId.isNullOrBlank() &&
            notificationsEnabled
        ) {
            NotificationHelper.syncCurrentFcmToken(
                context = context,
                userId = userId,
                accountId = accountId,
                deviceTokenRepository = container.deviceTokenRepository,
            )
        }
    }

    LaunchedEffect(pendingDeepLink, sessionStatus, currentAccount) {
        val deepLink = pendingDeepLink
        if (deepLink != null &&
            deepLink.conversationId.isNotBlank() &&
            sessionStatus is SessionStatus.Authenticated &&
            currentAccount != null
        ) {
            val currentRoute = navController.currentBackStackEntry?.destination?.route
            if (currentRoute == WacrmRoutes.LOGIN || currentRoute == null) {
                navController.navigate(WacrmRoutes.INBOX) {
                    popUpTo(WacrmRoutes.LOGIN) { inclusive = true }
                    launchSingleTop = true
                }
            }
            if (deepLink.route.equals("chat", ignoreCase = true)) {
                navController.navigate(WacrmRoutes.chat(deepLink.conversationId)) {
                    launchSingleTop = true
                }
            }
            onDeepLinkConsumed()
        }
    }

    NavHost(
        navController = navController,
        startDestination = WacrmRoutes.LOGIN,
        modifier = modifier,
    ) {
        composable(WacrmRoutes.LOGIN) {
            val factory = remember(container) {
                simpleViewModelFactory {
                    LoginViewModel(
                        authRepository = container.authRepository,
                        isConfigured = container.isConfigured,
                    )
                }
            }
            val loginViewModel: LoginViewModel = viewModel(factory = factory)
            LoginScreen(
                viewModel = loginViewModel,
                onAuthenticated = {
                    val currentRoute = navController.currentBackStackEntry?.destination?.route
                    if (pendingDeepLink == null && currentRoute == WacrmRoutes.LOGIN) {
                        navController.navigate(WacrmRoutes.INBOX) {
                            popUpTo(WacrmRoutes.LOGIN) { inclusive = true }
                            launchSingleTop = true
                        }
                    }
                },
            )
        }

        composable(WacrmRoutes.INBOX) {
            val factory = remember(container) {
                simpleViewModelFactory {
                    InboxViewModel(
                        authRepository = container.authRepository,
                        inboxRepository = container.inboxRepository,
                    )
                }
            }
            val inboxViewModel: InboxViewModel = viewModel(factory = factory)
            InboxListScreen(
                viewModel = inboxViewModel,
                notificationsEnabled = notificationsEnabled,
                onNotificationPermissionGranted = {
                    scope.launch {
                        NotificationHelper.syncCurrentFcmToken(
                            context = context,
                            userId = container.authRepository.currentUserIdOrNull(),
                            accountId = container.authRepository.currentAccount.value?.id,
                            deviceTokenRepository = container.deviceTokenRepository,
                        )
                    }
                },
                onConversationClick = { conversationId ->
                    navController.navigate(WacrmRoutes.chat(conversationId)) {
                        launchSingleTop = true
                    }
                },
                onSettingsClick = {
                    navController.navigate(WacrmRoutes.SETTINGS) {
                        launchSingleTop = true
                    }
                },
            )
        }

        composable(
            route = WacrmRoutes.CHAT,
            arguments = listOf(
                navArgument(WacrmRoutes.ARG_CONVERSATION_ID) {
                    type = NavType.StringType
                },
            ),
        ) { backStackEntry ->
            val conversationId = backStackEntry.arguments
                ?.getString(WacrmRoutes.ARG_CONVERSATION_ID)
                .orEmpty()
            val factory = remember(container, conversationId) {
                simpleViewModelFactory {
                    ChatViewModel(
                        conversationId = conversationId,
                        authRepository = container.authRepository,
                        inboxRepository = container.inboxRepository,
                        chatRepository = container.chatRepository,
                        contactBookingRepository = container.contactBookingRepository,
                    )
                }
            }
            val chatViewModel: ChatViewModel = viewModel(
                key = "chat_$conversationId",
                factory = factory,
            )
            ChatScreen(
                viewModel = chatViewModel,
                onNavigateBack = { navController.popBackStack() },
            )
        }

        composable(WacrmRoutes.SETTINGS) {
            val factory = remember(container) {
                simpleViewModelFactory {
                    SettingsViewModel(
                        authRepository = container.authRepository,
                        deviceTokenRepository = container.deviceTokenRepository,
                    )
                }
            }
            val settingsViewModel: SettingsViewModel = viewModel(factory = factory)
            SettingsScreen(
                viewModel = settingsViewModel,
                onNavigateBack = { navController.popBackStack() },
                onSignedOut = {
                    navController.navigate(WacrmRoutes.LOGIN) {
                        popUpTo(navController.graph.id) { inclusive = true }
                        launchSingleTop = true
                    }
                },
            )
        }
    }
}
