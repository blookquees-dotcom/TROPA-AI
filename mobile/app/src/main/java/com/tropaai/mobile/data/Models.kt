package com.tropaai.mobile.data

data class PairedDevice(
    val id: String,
    val name: String,
    val osLabel: String,
    val role: String,
    val status: String,
    val executionState: String,
    val allowRemoteScreen: Boolean,
    val lastSeenAt: String,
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
)

data class DevicesOverview(
    val devices: List<PairedDevice>,
    val tasks: List<RemoteTask>,
    val pcAlarms: List<TropaAlarm>,
)
