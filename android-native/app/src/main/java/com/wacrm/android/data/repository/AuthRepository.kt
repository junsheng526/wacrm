package com.wacrm.android.data.repository

import com.wacrm.android.data.model.Account
import com.wacrm.android.data.model.Profile
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.SignOutScope
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.providers.builtin.Email
import io.github.jan.supabase.auth.status.SessionStatus
import io.github.jan.supabase.postgrest.from
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class UserContext(
    val profile: Profile,
    val accounts: List<Account>,
    val activeAccount: Account?,
)

class AuthRepository(
    private val supabase: SupabaseClient,
    private val deviceTokenRepository: DeviceTokenRepository,
) {
    val sessionStatus: StateFlow<SessionStatus>
        get() = supabase.auth.sessionStatus

    private val _currentProfile = MutableStateFlow<Profile?>(null)
    val currentProfile: StateFlow<Profile?> = _currentProfile.asStateFlow()

    private val _availableAccounts = MutableStateFlow<List<Account>>(emptyList())
    val availableAccounts: StateFlow<List<Account>> = _availableAccounts.asStateFlow()

    private val _currentAccount = MutableStateFlow<Account?>(null)
    val currentAccount: StateFlow<Account?> = _currentAccount.asStateFlow()

    suspend fun awaitSessionInitialization() {
        supabase.auth.awaitInitialization()
    }

    fun currentAccessTokenOrNull(): String? =
        supabase.auth.currentSessionOrNull()?.accessToken

    fun currentUserIdOrNull(): String? =
        supabase.auth.currentUserOrNull()?.id

    suspend fun signIn(email: String, password: String): Result<UserContext> = runCatching {
        supabase.auth.signInWith(Email) {
            this.email = email.trim()
            this.password = password
        }
        loadCurrentUserContext().getOrThrow()
    }

    suspend fun loadCurrentUserContext(): Result<UserContext> = runCatching {
        val userId = currentUserIdOrNull()
            ?: error("No active authenticated user session")

        val profile = supabase.from("profiles")
            .select {
                filter {
                    eq("user_id", userId)
                }
            }
            .decodeSingleOrNull<Profile>()
            ?: error("User profile not found for this account")

        val accounts = supabase.from("accounts")
            .select()
            .decodeList<Account>()

        val persistedAccountId = deviceTokenRepository.getSelectedAccountId()
        val resolvedAccount = when {
            accounts.size == 1 -> accounts.first()
            !persistedAccountId.isNullOrBlank() ->
                accounts.firstOrNull { it.id == persistedAccountId }
            !profile.accountId.isNullOrBlank() && accounts.isEmpty() ->
                Account(id = profile.accountId, name = "Workspace")
            else -> null
        }

        if (resolvedAccount != null) {
            deviceTokenRepository.setSelectedAccountId(resolvedAccount.id)
        }

        _currentProfile.value = profile
        _availableAccounts.value = accounts
        _currentAccount.value = resolvedAccount

        UserContext(
            profile = profile,
            accounts = accounts,
            activeAccount = resolvedAccount,
        )
    }

    suspend fun selectAccount(accountId: String) {
        val matched = _availableAccounts.value.firstOrNull { it.id == accountId }
        deviceTokenRepository.setSelectedAccountId(accountId)
        if (matched != null) {
            _currentAccount.value = matched
        }
    }

    suspend fun signOut(): Result<Unit> = runCatching {
        val userId = currentUserIdOrNull()
        if (!userId.isNullOrBlank()) {
            runCatching { deviceTokenRepository.unregisterDeviceToken(userId) }
        }
        deviceTokenRepository.setSelectedAccountId(null)
        supabase.auth.signOut(SignOutScope.LOCAL)
        _currentProfile.value = null
        _availableAccounts.value = emptyList()
        _currentAccount.value = null
    }
}
