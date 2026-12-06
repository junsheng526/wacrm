package com.wacrm.android.ui.screens.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.wacrm.android.BuildConfig
import com.wacrm.android.data.model.Account
import com.wacrm.android.data.model.Profile
import com.wacrm.android.data.repository.AuthRepository
import com.wacrm.android.data.repository.DeviceTokenRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class SettingsUiState(
    val profile: Profile? = null,
    val currentAccount: Account? = null,
    val availableAccounts: List<Account> = emptyList(),
    val notificationsEnabled: Boolean = true,
    val apiBaseUrl: String = BuildConfig.API_BASE_URL,
    val appVersionName: String = BuildConfig.VERSION_NAME,
    val isSigningOut: Boolean = false,
    val signedOut: Boolean = false,
    val errorMessage: String? = null,
)

class SettingsViewModel(
    private val authRepository: AuthRepository,
    private val deviceTokenRepository: DeviceTokenRepository,
) : ViewModel() {

    private val _uiState = MutableStateFlow(SettingsUiState())
    val uiState: StateFlow<SettingsUiState> = _uiState.asStateFlow()

    init {
        observeState()
    }

    private fun observeState() {
        viewModelScope.launch {
            combine(
                authRepository.currentProfile,
                authRepository.currentAccount,
                authRepository.availableAccounts,
                deviceTokenRepository.notificationsEnabledFlow,
            ) { profile, currentAccount, accounts, notificationsEnabled ->
                Triple(profile, currentAccount, Pair(accounts, notificationsEnabled))
            }.collect { (profile, currentAccount, extra) ->
                val (accounts, notificationsEnabled) = extra
                _uiState.update { state ->
                    state.copy(
                        profile = profile,
                        currentAccount = currentAccount,
                        availableAccounts = accounts,
                        notificationsEnabled = notificationsEnabled,
                    )
                }
            }
        }
    }

    fun onToggleNotifications(enabled: Boolean) {
        viewModelScope.launch {
            deviceTokenRepository.setNotificationsEnabled(enabled)
            val userId = authRepository.currentUserIdOrNull()
            val accountId = _uiState.value.currentAccount?.id
            if (!userId.isNullOrBlank()) {
                if (enabled) {
                    val lastToken = deviceTokenRepository.getLastFcmToken()
                    if (!lastToken.isNullOrBlank() && !accountId.isNullOrBlank()) {
                        deviceTokenRepository.registerDeviceToken(
                            userId = userId,
                            accountId = accountId,
                            token = lastToken,
                        )
                    }
                } else {
                    deviceTokenRepository.unregisterDeviceToken(userId = userId)
                }
            }
        }
    }

    fun onSelectWorkspace(accountId: String) {
        viewModelScope.launch {
            authRepository.selectAccount(accountId)
            val userId = authRepository.currentUserIdOrNull()
            val lastToken = deviceTokenRepository.getLastFcmToken()
            if (_uiState.value.notificationsEnabled &&
                !userId.isNullOrBlank() &&
                !lastToken.isNullOrBlank()
            ) {
                deviceTokenRepository.registerDeviceToken(
                    userId = userId,
                    accountId = accountId,
                    token = lastToken,
                )
            }
        }
    }

    fun onSignOut() {
        if (_uiState.value.isSigningOut) return
        viewModelScope.launch {
            _uiState.update { it.copy(isSigningOut = true, errorMessage = null) }
            authRepository.signOut()
                .onSuccess {
                    _uiState.update { it.copy(isSigningOut = false, signedOut = true) }
                }
                .onFailure { error ->
                    _uiState.update {
                        it.copy(
                            isSigningOut = false,
                            errorMessage = error.message ?: "Failed to sign out.",
                        )
                    }
                }
        }
    }
}
