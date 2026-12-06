package com.wacrm.android.data.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class DeviceToken(
    val id: String = "",
    @SerialName("user_id")
    val userId: String,
    @SerialName("account_id")
    val accountId: String,
    val token: String,
    val platform: String = "android",
    @SerialName("created_at")
    val createdAt: String = "",
    @SerialName("updated_at")
    val updatedAt: String = "",
)

@Serializable
data class DeviceTokenUpsertPayload(
    @SerialName("user_id")
    val userId: String,
    @SerialName("account_id")
    val accountId: String,
    val token: String,
    val platform: String = "android",
)
