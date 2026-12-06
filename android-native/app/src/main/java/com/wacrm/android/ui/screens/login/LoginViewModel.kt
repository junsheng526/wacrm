package com.wacrm.android.ui.screens.login

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.wacrm.android.data.model.Account
import com.wacrm.android.data.repository.AuthRepository
import com.wacrm.android.data.repository.UserContext
import io.github.jan.supabase.auth.status.SessionStatus
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class LoginUiState(
    val email: String = "",
    val password: String = "",
    val isPasswordVisible: Boolean = false,
    val isCheckingSession: Boolean = true,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val isConfigured: Boolean = true,
    val showWorkspacePicker: Boolean = false,
    val availableAccounts: List<Account> = emptyList(),
    val selectedAccountId: String? = null,
    val isAuthenticatedReady: Boolean = false,
)

class LoginViewModel(
    private val authRepository: AuthRepository,
    isConfigured: Boolean,
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        LoginUiState(
            isConfigured = isConfigured,
            isCheckingSession = isConfigured,
        ),
    )
    val uiState: StateFlow<LoginUiState> = _uiState.asStateFlow()

    init {
        if (isConfigured) {
            observeSessionOnLaunch()
        }
    }

    private fun observeSessionOnLaunch() {
        viewModelScope.launch {
            authRepository.sessionStatus.collectLatest { status ->
                when (status) {
                    is SessionStatus.Initializing -> {
                        _uiState.update { it.copy(isCheckingSession = true) }
                    }
                    is SessionStatus.Authenticated -> {
                        if (!_uiState.value.isAuthenticatedReady && !_uiState.value.showWorkspacePicker) {
                            resolveWorkspaceForSession()
                        }
                    }
                    is SessionStatus.NotAuthenticated,
                    is SessionStatus.RefreshFailure,
                    -> {
                        _uiState.update {
                            it.copy(
                                isCheckingSession = false,
                                isLoading = false,
                                showWorkspacePicker = false,
                                availableAccounts = emptyList(),
                                selectedAccountId = null,
                                isAuthenticatedReady = false,
                            )
                        }
                    }
                }
            }
        }
    }

    private suspend fun resolveWorkspaceForSession() {
        authRepository.loadCurrentUserContext()
            .onSuccess { context ->
                applyUserContext(context)
            }
            .onFailure { error ->
                _uiState.update {
                    it.copy(
                        isCheckingSession = false,
                        isLoading = false,
                        errorMessage = error.message ?: "Unable to load workspace profile.",
                    )
                }
            }
    }

    private fun applyUserContext(context: UserContext) {
        when {
            context.activeAccount != null -> {
                _uiState.update {
                    it.copy(
                        isCheckingSession = false,
                        isLoading = false,
                        showWorkspacePicker = false,
                        availableAccounts = context.accounts,
                        selectedAccountId = context.activeAccount.id,
                        isAuthenticatedReady = true,
                        errorMessage = null,
                    )
                }
            }
            context.accounts.size > 1 -> {
                _uiState.update {
                    it.copy(
                        isCheckingSession = false,
                        isLoading = false,
                        showWorkspacePicker = true,
                        availableAccounts = context.accounts,
                        selectedAccountId = context.accounts.first().id,
                        isAuthenticatedReady = false,
                        errorMessage = null,
                    )
                }
            }
            else -> {
                _uiState.update {
                    it.copy(
                        isCheckingSession = false,
                        isLoading = false,
                        showWorkspacePicker = false,
                        errorMessage = "No active workspace found for this account.",
                    )
                }
            }
        }
    }

    fun onEmailChange(value: String) {
        _uiState.update { it.copy(email = value, errorMessage = null) }
    }

    fun onPasswordChange(value: String) {
        _uiState.update { it.copy(password = value, errorMessage = null) }
    }

    fun onTogglePasswordVisibility() {
        _uiState.update { it.copy(isPasswordVisible = !it.isPasswordVisible) }
    }

    fun onSignIn() {
        val current = _uiState.value
        if (!current.isConfigured) {
            _uiState.update {
                it.copy(
                    errorMessage = "Configure SUPABASE_URL and SUPABASE_ANON_KEY in local.properties first.",
                )
            }
            return
        }
        val trimmedEmail = current.email.trim()
        if (trimmedEmail.isEmpty() || current.password.isEmpty()) {
            _uiState.update {
                it.copy(errorMessage = "Email and password are required.")
            }
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            authRepository.signIn(email = trimmedEmail, password = current.password)
                .onSuccess { context ->
                    applyUserContext(context)
                }
                .onFailure { error ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            isCheckingSession = false,
                            errorMessage = mapSignInError(error),
                        )
                    }
                }
        }
    }

    fun onSelectWorkspace(accountId: String) {
        _uiState.update { it.copy(selectedAccountId = accountId, errorMessage = null) }
    }

    fun onConfirmWorkspace() {
        val selectedId = _uiState.value.selectedAccountId ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            authRepository.selectAccount(selectedId)
            _uiState.update {
                it.copy(
                    isLoading = false,
                    showWorkspacePicker = false,
                    isAuthenticatedReady = true,
                )
            }
        }
    }

    fun onSwitchAccountSignOut() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true) }
            authRepository.signOut()
            _uiState.update {
                it.copy(
                    isLoading = false,
                    showWorkspacePicker = false,
                    availableAccounts = emptyList(),
                    selectedAccountId = null,
                    isAuthenticatedReady = false,
                    errorMessage = null,
                )
            }
        }
    }

    private fun mapSignInError(error: Throwable): String {
        val raw = error.message.orEmpty()
        return when {
            raw.contains("Invalid login credentials", ignoreCase = true) ->
                "Invalid email or password."
            raw.contains("Email not confirmed", ignoreCase = true) ->
                "Please confirm your email address before signing in."
            raw.contains("Unable to resolve host", ignoreCase = true) ->
                "Network unreachable. Check your connection and SUPABASE_URL."
            raw.isNotBlank() -> raw
            else -> "Sign in failed. Please try again."
        }
    }
}
