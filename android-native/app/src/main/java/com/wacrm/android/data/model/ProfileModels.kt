package com.wacrm.android.data.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
enum class AccountRole(val wireValue: String, val rank: Int) {
    @SerialName("viewer")
    VIEWER("viewer", 1),

    @SerialName("agent")
    AGENT("agent", 2),

    @SerialName("admin")
    ADMIN("admin", 3),

    @SerialName("owner")
    OWNER("owner", 4);

    fun hasMinRole(minRole: AccountRole): Boolean = rank >= minRole.rank

    companion object {
        fun fromString(value: String?): AccountRole =
            entries.firstOrNull { it.wireValue.equals(value, ignoreCase = true) } ?: VIEWER
    }
}

@Serializable
data class Profile(
    val id: String,
    @SerialName("user_id")
    val userId: String,
    @SerialName("full_name")
    val fullName: String = "",
    val email: String = "",
    @SerialName("avatar_url")
    val avatarUrl: String? = null,
    val role: String = "user",
    @SerialName("account_id")
    val accountId: String? = null,
    @SerialName("account_role")
    val accountRole: String? = null,
    @SerialName("beta_features")
    val betaFeatures: List<String> = emptyList(),
    @SerialName("created_at")
    val createdAt: String = "",
) {
    val resolvedRole: AccountRole
        get() = AccountRole.fromString(accountRole)
}

@Serializable
data class Account(
    val id: String,
    val name: String,
    @SerialName("owner_user_id")
    val ownerUserId: String = "",
    @SerialName("created_at")
    val createdAt: String = "",
    @SerialName("updated_at")
    val updatedAt: String = "",
)

@Serializable
data class AccountMember(
    @SerialName("user_id")
    val userId: String,
    @SerialName("full_name")
    val fullName: String = "",
    val email: String? = null,
    @SerialName("avatar_url")
    val avatarUrl: String? = null,
    val role: String = "agent",
    @SerialName("joined_at")
    val joinedAt: String = "",
) {
    val displayName: String
        get() = fullName.ifBlank { email ?: "Team Member" }
}
