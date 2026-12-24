package com.tropaai.mobile.data

data class DeviceLocationFix(
    val lat: Double,
    val lng: Double,
    val accuracyM: Int?,
    val updatedAt: String,
)

data class ActiveModelInfo(
    val provider: String,
    val model: String,
    val displayName: String,
    val supportsVision: Boolean,
    val visionEvidence: String = "",
)

data class TaskStreamChunk(
    val taskId: String,
    val delta: String = "",
    val fullText: String = "",
    val ttftMs: Int? = null,
    val done: Boolean = false,
)

data class PairedDevice(
    val id: String,
    val name: String,
    val osLabel: String,
    val role: String,
    val status: String,
    val executionState: String,
    val allowRemoteScreen: Boolean,
    val lastSeenAt: String,
    val pcState: String = "idle",
    val manufacturer: String? = null,
    val model: String? = null,
    val connectionType: String? = null,
    val batteryPct: Int? = null,
    val isCharging: Boolean? = null,
    val locationSharingEnabled: Boolean = false,
    val lastLocation: DeviceLocationFix? = null,
    val locationRequestedAt: String? = null,
    val activeModel: ActiveModelInfo? = null,
)

data class RemoteTask(
    val id: String,
    val title: String,
    val prompt: String,
    val kind: String,
    val status: String,
    val progressPct: Int?,
    val resultSummary: String?,
    val errorMessage: String?,
    val screenshotDataUrl: String?,
    val createdAt: String,
    val pcState: String? = null,
    val replyText: String? = null,
    val audioReplyDataUrl: String? = null,
    val audioMimeType: String? = null,
    val executedActions: List<String> = emptyList(),
    val requiresConfirmation: Boolean = false,
    val confirmationPrompt: String? = null,
    val voiceMode: Boolean = false,
)

data class SharedMessage(
    val id: String,
    val role: String,
    val text: String,
    val source: String,
    val taskId: String? = null,
    val voiceMode: Boolean = false,
    val audioReplyDataUrl: String? = null,
    val audioMimeType: String? = null,
    val createdAt: String,
)

data class TropaAlarm(
    val id: String,
    val label: String,
    val dateIso: String,
    val timeHm: String,
    val repeat: String,
    val enabled: Boolean,
    val isPhoneLocal: Boolean,
)

data class PairingPreview(
    val pairingId: String,
    val candidateId: String,
    val pcDeviceId: String,
    val pcName: String,
    val pcOsLabel: String,
    val pcManufacturer: String? = null,
    val pcModel: String? = null,
)

data class DevicesOverview(
    val devices: List<PairedDevice>,
    val tasks: List<RemoteTask>,
    val messages: List<SharedMessage>,
    val pcAlarms: List<TropaAlarm>,
)

fun normalizePairingCode(raw: String): String =
    raw.filter { it.isDigit() }.take(6)

fun isValidSixDigitPairingCode(raw: String): Boolean {
    val clean = raw.filter { it.isDigit() }
    return clean.length == 6 && raw.all { it.isDigit() || it == '-' || it == ' ' }
}
