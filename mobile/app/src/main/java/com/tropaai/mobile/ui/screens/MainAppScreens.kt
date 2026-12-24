package com.tropaai.mobile.ui.screens

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.BatteryChargingFull
import androidx.compose.material.icons.filled.BatteryStd
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.LinkOff
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material.icons.filled.Wifi
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.tropaai.mobile.BuildConfig
import com.tropaai.mobile.data.ActiveModelInfo
import com.tropaai.mobile.data.DeviceTelemetry
import com.tropaai.mobile.data.PairedDevice
import com.tropaai.mobile.data.PairingPreview
import com.tropaai.mobile.data.PhoneTelemetrySnapshot
import com.tropaai.mobile.data.RemoteTask
import com.tropaai.mobile.data.SecureStore
import com.tropaai.mobile.data.SharedMessage
import com.tropaai.mobile.data.TropaApiClient
import com.tropaai.mobile.data.isValidSixDigitPairingCode
import com.tropaai.mobile.data.normalizePairingCode
import com.tropaai.mobile.ui.components.OrbVisualState
import com.tropaai.mobile.ui.components.TropaOrb
import com.tropaai.mobile.ui.theme.TropaAmber
import com.tropaai.mobile.ui.theme.TropaBlack
import com.tropaai.mobile.ui.theme.TropaGreen
import com.tropaai.mobile.ui.theme.TropaMuted
import com.tropaai.mobile.ui.theme.TropaRed
import com.tropaai.mobile.ui.theme.TropaSurface
import com.tropaai.mobile.ui.theme.TropaSurfaceBorder
import com.tropaai.mobile.voice.TropaStreamingTts
import com.tropaai.mobile.voice.VoiceUiState
import com.tropaai.mobile.voice.mapSpeechErrorToMessage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

private enum class MainTab(val label: String) {
    AI("AI"),
    CONNECT("CONECTAR"),
}

@Composable
private fun tropaFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = TropaRed,
    unfocusedBorderColor = TropaSurfaceBorder,
    focusedTextColor = Color.White,
    unfocusedTextColor = Color.White,
    cursorColor = TropaRed,
    focusedLabelColor = TropaRed,
    unfocusedLabelColor = TropaMuted,
)

@Composable
fun MainAppScaffold(
    accountId: String,
    email: String,
    store: SecureStore,
    api: TropaApiClient,
    onLogout: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var currentTab by remember { mutableStateOf(MainTab.AI) }
    var devices by remember { mutableStateOf<List<PairedDevice>>(emptyList()) }
    var tasks by remember { mutableStateOf<List<RemoteTask>>(emptyList()) }
    var messages by remember { mutableStateOf<List<SharedMessage>>(emptyList()) }
    var phoneTelemetry by remember { mutableStateOf(DeviceTelemetry.readSnapshot(context)) }
    var pairedPcId by remember { mutableStateOf(store.pairedPcId) }
    var pairedPcName by remember { mutableStateOf(store.pairedPcName) }
    var locationSharing by remember { mutableStateOf(store.locationSharingEnabled) }
    var lastLocationSent by remember { mutableStateOf(store.lastLocationUpdatedAt) }
    var isSyncing by remember { mutableStateOf(false) }
    var lastSyncError by remember { mutableStateOf<String?>(null) }

    // Pairing flow state (6-digit code)
    var pendingPreview by remember { mutableStateOf<PairingPreview?>(null) }
    var pairingFeedback by remember { mutableStateOf<String?>(null) }

    // Voice playback, streaming TTS & microphone states
    var isListening by remember { mutableStateOf(false) }
    var isSpeaking by remember { mutableStateOf(false) }
    var playingMessageId by remember { mutableStateOf<String?>(null) }
    var lastAutoPlayedTaskId by remember { mutableStateOf<String?>(null) }
    var activeMediaPlayer by remember { mutableStateOf<MediaPlayer?>(null) }
    var activeAudioFile by remember { mutableStateOf<File?>(null) }
    var voiceStatusError by remember { mutableStateOf<String?>(null) }
    var wakeWordEnabled by remember { mutableStateOf(store.wakeWordEnabled) }
    var autoSpeakEnabled by remember { mutableStateOf(store.autoSpeakEnabled) }
    var streamingTaskId by remember { mutableStateOf<String?>(null) }
    var streamingText by remember { mutableStateOf("") }
    var streamingTtftMs by remember { mutableStateOf<Int?>(null) }

    val streamingTts = remember {
        TropaStreamingTts(
            context = context,
            onSpeakingChanged = { speaking ->
                if (!speaking && activeMediaPlayer == null) {
                    isSpeaking = false
                } else if (speaking) {
                    isSpeaking = true
                }
            },
            onError = { msg ->
                voiceStatusError = msg
            }
        )
    }

    fun stopAudioPlayback() {
        streamingTts.stop()
        runCatching { activeMediaPlayer?.stop() }
        runCatching { activeMediaPlayer?.release() }
        activeMediaPlayer = null
        runCatching { activeAudioFile?.delete() }
        activeAudioFile = null
        isSpeaking = false
        playingMessageId = null
    }

    fun playAudioDataUrl(dataUrl: String, messageKey: String) {
        stopAudioPlayback()
        runCatching {
            val commaIdx = dataUrl.indexOf(',')
            if (commaIdx <= 0) return
            val header = dataUrl.substring(0, commaIdx)
            val b64 = dataUrl.substring(commaIdx + 1)
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            val ext = when {
                header.contains("wav") -> "wav"
                header.contains("ogg") -> "ogg"
                header.contains("mp4") || header.contains("m4a") -> "m4a"
                else -> "mp3"
            }
            val tmp = File(context.cacheDir, "tropa_reply_${System.currentTimeMillis()}.$ext")
            FileOutputStream(tmp).use { it.write(bytes) }
            activeAudioFile = tmp

            val mp = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                setDataSource(tmp.absolutePath)
                setOnCompletionListener { stopAudioPlayback() }
                setOnErrorListener { _, _, _ ->
                    stopAudioPlayback()
                    true
                }
                prepare()
                start()
            }
            activeMediaPlayer = mp
            isSpeaking = true
            playingMessageId = messageKey
        }.onFailure {
            stopAudioPlayback()
            voiceStatusError = "Não foi possível reproduzir o áudio da resposta."
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            stopAudioPlayback()
            streamingTts.shutdown()
        }
    }

    suspend fun uploadLocationIfAuthorized() {
        if (!store.locationSharingEnabled) return
        if (!DeviceTelemetry.hasLocationPermission(context)) return
        val fix = DeviceTelemetry.readBestLastKnownLocation(context) ?: return
        api.sendLocationFix(fix).onSuccess { updatedAt ->
            if (updatedAt.isNotBlank()) lastLocationSent = updatedAt
        }
    }

    suspend fun refreshOverview() {
        isSyncing = true
        phoneTelemetry = DeviceTelemetry.readSnapshot(context)
        api.fetchOverview(accountId).onSuccess { ov ->
            devices = ov.devices
            tasks = ov.tasks
            messages = ov.messages
            lastSyncError = null

            // Check if paired PC was revoked remotely
            val currentPc = store.pairedPcId
            val currentDev = store.deviceId
            if (!currentPc.isNullOrBlank() && ov.devices.none { it.id == currentPc && it.role == "desktop_host" }) {
                if (currentDev.isNullOrBlank() || ov.devices.none { it.id == currentDev }) {
                    store.clearPairing()
                    pairedPcId = null
                    pairedPcName = null
                    locationSharing = false
                    lastLocationSent = null
                }
            } else if (!currentPc.isNullOrBlank()) {
                val pcDev = ov.devices.firstOrNull { it.id == currentPc }
                if (pcDev != null) {
                    pairedPcName = pcDev.name
                    store.pairedPcName = pcDev.name
                    if (pcDev.osLabel.isNotBlank()) store.pairedPcOsLabel = pcDev.osLabel
                    if (!pcDev.manufacturer.isNullOrBlank()) store.pairedPcManufacturer = pcDev.manufacturer
                    if (!pcDev.model.isNullOrBlank()) store.pairedPcModel = pcDev.model
                }
            }

            // Auto-play fresh voice reply synthesized on PC using the user's configured TROPA AI voice
            val newestVoiceReply = ov.tasks.firstOrNull {
                it.status == "completed" &&
                    it.voiceMode &&
                    !it.audioReplyDataUrl.isNullOrBlank() &&
                    it.id != lastAutoPlayedTaskId
            }
            if (newestVoiceReply != null && !newestVoiceReply.audioReplyDataUrl.isNullOrBlank()) {
                lastAutoPlayedTaskId = newestVoiceReply.id
                playAudioDataUrl(newestVoiceReply.audioReplyDataUrl, newestVoiceReply.id)
            }
        }.onFailure { err ->
            lastSyncError = err.message
        }
        isSyncing = false
    }

    // Real-time SSE listener with automatic reconnect + fallback polling
    LaunchedEffect(accountId, pairedPcId) {
        refreshOverview()
        launch {
            while (isActive) {
                runCatching {
                    api.listenEvents(accountId) { evt, dataJson ->
                        withContext(Dispatchers.Main) {
                            when (evt) {
                                "task_stream" -> {
                                    val obj = runCatching { JSONObject(dataJson) }.getOrNull()
                                    if (obj != null) {
                                        val tId = obj.optString("taskId", "")
                                        val delta = obj.optString("delta", "")
                                        val full = obj.optString("fullText", "")
                                        val done = obj.optBoolean("done", false)
                                        val ttft = if (obj.has("ttftMs") && !obj.isNull("ttftMs")) obj.optInt("ttftMs") else null
                                        if (tId.isNotBlank()) {
                                            if (streamingTaskId != tId) {
                                                streamingTaskId = tId
                                                streamingText = full.ifBlank { delta }
                                                if (autoSpeakEnabled) {
                                                    streamingTts.startTaskStream(tId)
                                                }
                                            } else {
                                                streamingText = if (full.isNotBlank()) full else (streamingText + delta)
                                            }
                                            if (ttft != null) streamingTtftMs = ttft
                                            if (autoSpeakEnabled && (delta.isNotEmpty() || done)) {
                                                lastAutoPlayedTaskId = tId
                                                streamingTts.feedDelta(tId, delta, done)
                                            }
                                            if (done) {
                                                streamingTaskId = null
                                                streamingText = ""
                                                refreshOverview()
                                            }
                                        }
                                    }
                                }
                                "messages_cleared" -> {
                                    messages = emptyList()
                                    streamingTaskId = null
                                    streamingText = ""
                                }
                                "location_requested" -> {
                                    uploadLocationIfAuthorized()
                                    refreshOverview()
                                }
                                "pairing_updated",
                                "device_updated",
                                "device_revoked",
                                "task_queued",
                                "task_updated",
                                "message_created",
                                "location_updated" -> refreshOverview()
                            }
                        }
                    }
                }
                delay(4000)
            }
        }
        launch {
            while (isActive) {
                if (!store.deviceId.isNullOrBlank()) {
                    val snap = DeviceTelemetry.readSnapshot(context)
                    phoneTelemetry = snap
                    val locRequestedAt = api.sendHeartbeat(snap).getOrNull()
                    if (locRequestedAt != null && store.locationSharingEnabled) {
                        uploadLocationIfAuthorized()
                    }
                }
                delay(20_000)
            }
        }
        launch {
            while (isActive) {
                delay(8_000)
                refreshOverview()
            }
        }
    }

    // Pending pairing claim loop (auto-hides 6-digit code panel the instant PC confirms!)
    LaunchedEffect(pendingPreview?.pairingId) {
        val prev = pendingPreview ?: return@LaunchedEffect
        while (isActive && pendingPreview?.pairingId == prev.pairingId) {
            delay(2000)
            val status = api.claimPairing(prev.pairingId, prev.candidateId).getOrNull() ?: "pending"
            when (status) {
                "confirmed" -> {
                    pairedPcId = store.pairedPcId
                    pairedPcName = store.pairedPcName
                    pendingPreview = null
                    pairingFeedback = "Computador conectado com sucesso!"
                    refreshOverview()
                    val snap = DeviceTelemetry.readSnapshot(context)
                    api.sendHeartbeat(snap)
                }
                "rejected" -> {
                    pendingPreview = null
                    pairingFeedback = "Conexão recusada no computador."
                }
                "expired" -> {
                    pendingPreview = null
                    pairingFeedback = "Código expirado. Gere um novo código de 6 dígitos no PC."
                }
            }
        }
    }

    val pairedPc: PairedDevice? = remember(devices, pairedPcId) {
        devices.firstOrNull { it.id == pairedPcId && it.role == "desktop_host" }
            ?: devices.firstOrNull { it.role == "desktop_host" }
    }
    val isPaired = !pairedPcId.isNullOrBlank() && !store.deviceId.isNullOrBlank()
    val isPcOnline = isPaired && pairedPc?.status == "online"

    val latestActiveTask = remember(tasks) {
        tasks.firstOrNull { it.status == "queued" || it.status == "running" }
    }
    val pendingConfirmationTask = remember(tasks) {
        tasks.firstOrNull { it.status == "awaiting_confirmation" }
    }

    val orbState = remember(isListening, isSpeaking, isPaired, isPcOnline, latestActiveTask, pairedPc?.pcState) {
        when {
            isListening -> OrbVisualState.LISTENING
            isSpeaking -> OrbVisualState.SPEAKING
            !isPaired || !isPcOnline -> OrbVisualState.OFFLINE
            latestActiveTask != null -> when (latestActiveTask.pcState ?: pairedPc?.pcState) {
                "executing" -> OrbVisualState.EXECUTING
                "speaking" -> OrbVisualState.SPEAKING
                else -> OrbVisualState.THINKING
            }
            pairedPc?.pcState == "executing" -> OrbVisualState.EXECUTING
            pairedPc?.pcState == "thinking" -> OrbVisualState.THINKING
            pairedPc?.pcState == "speaking" -> OrbVisualState.SPEAKING
            else -> OrbVisualState.IDLE
        }
    }

    val orbStatusText = remember(orbState, isPaired, isPcOnline, pairedPcName) {
        when (orbState) {
            OrbVisualState.LISTENING -> "OUVINDO SUA VOZ..."
            OrbVisualState.SPEAKING -> "FALANDO RESPOSTA..."
            OrbVisualState.EXECUTING -> "EXECUTANDO NO PC..."
            OrbVisualState.THINKING -> "PROCESSANDO NO PC..."
            OrbVisualState.OFFLINE -> if (!isPaired) "SEM PC CONECTADO" else "PC OFFLINE"
            OrbVisualState.IDLE -> "CONECTADO A ${pairedPcName ?: pairedPc?.name ?: "PC"}"
        }
    }

    Scaffold(
        containerColor = TropaBlack,
        bottomBar = {
            // Strictly 2 tabs as requested: AI and CONECTAR
            NavigationBar(containerColor = TropaSurface) {
                MainTab.entries.forEach { tab ->
                    NavigationBarItem(
                        selected = currentTab == tab,
                        onClick = { currentTab = tab },
                        icon = {
                            Icon(
                                imageVector = when (tab) {
                                    MainTab.AI -> Icons.Default.AutoAwesome
                                    MainTab.CONNECT -> Icons.Default.Link
                                },
                                contentDescription = tab.label
                            )
                        },
                        label = {
                            Text(
                                text = tab.label,
                                fontWeight = if (currentTab == tab) FontWeight.Bold else FontWeight.Normal,
                                fontSize = 12.sp
                            )
                        },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = Color.White,
                            selectedTextColor = Color.White,
                            indicatorColor = TropaRed,
                            unselectedIconColor = TropaMuted,
                            unselectedTextColor = TropaMuted,
                        )
                    )
                }
            }
        }
    ) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .background(TropaBlack)
        ) {
            when (currentTab) {
                MainTab.AI -> AiTabScreen(
                    isPaired = isPaired,
                    isPcOnline = isPcOnline,
                    pcName = pairedPc?.name ?: pairedPcName,
                    activeModel = pairedPc?.activeModel,
                    allowRemoteScreen = pairedPc?.allowRemoteScreen ?: false,
                    orbState = orbState,
                    orbStatusText = orbStatusText,
                    messages = messages,
                    streamingTaskId = streamingTaskId,
                    streamingText = streamingText,
                    streamingTtftMs = streamingTtftMs,
                    pendingConfirmationTask = pendingConfirmationTask,
                    isListening = isListening,
                    isSpeaking = isSpeaking,
                    playingMessageId = playingMessageId,
                    wakeWordEnabled = wakeWordEnabled,
                    autoSpeakEnabled = autoSpeakEnabled,
                    voiceError = voiceStatusError,
                    syncError = lastSyncError,
                    onOpenConnectTab = { currentTab = MainTab.CONNECT },
                    onClearVoiceError = { voiceStatusError = null },
                    onListeningChange = { isListening = it },
                    onVoiceError = { voiceStatusError = it },
                    onToggleWakeWord = { enabled ->
                        wakeWordEnabled = enabled
                        store.wakeWordEnabled = enabled
                    },
                    onToggleAutoSpeak = { enabled ->
                        autoSpeakEnabled = enabled
                        store.autoSpeakEnabled = enabled
                        if (!enabled) streamingTts.stop()
                    },
                    onClearMessages = {
                        scope.launch {
                            stopAudioPlayback()
                            api.clearSharedMessages(accountId).onSuccess {
                                messages = emptyList()
                                streamingTaskId = null
                                streamingText = ""
                                streamingTtftMs = null
                            }.onFailure { err ->
                                voiceStatusError = err.message ?: "Erro ao limpar memória."
                            }
                        }
                    },
                    onSendPrompt = { text, voiceMode ->
                        val targetId = pairedPc?.id ?: pairedPcId
                        if (targetId.isNullOrBlank()) {
                            voiceStatusError = "Conecte um computador na aba CONECTAR primeiro."
                        } else if (!isPcOnline) {
                            voiceStatusError = "Seu PC está offline no momento. Abra o TROPA AI no Windows para executar comandos."
                        } else {
                            scope.launch {
                                val kind = if (voiceMode) "voice_command" else "chat"
                                streamingTtftMs = null
                                api.sendRemoteTask(
                                    targetPcId = targetId,
                                    kind = kind,
                                    title = text.take(64),
                                    prompt = text,
                                    voiceMode = voiceMode
                                ).onSuccess { task ->
                                    voiceStatusError = null
                                    streamingTaskId = task.id
                                    streamingText = ""
                                    refreshOverview()
                                }.onFailure { err ->
                                    voiceStatusError = err.message ?: "Erro ao enviar comando ao PC."
                                }
                            }
                        }
                    },
                    onRequestVisionScreen = {
                        val targetId = pairedPc?.id ?: pairedPcId
                        val model = pairedPc?.activeModel
                        if (model?.supportsVision != true) {
                            voiceStatusError = "O modelo ativo no PC não possui capacidade de visão confirmada."
                        } else if (targetId.isNullOrBlank() || !isPcOnline) {
                            voiceStatusError = "Conecte seu PC Windows para usar a visão de tela."
                        } else if (pairedPc?.allowRemoteScreen != true) {
                            voiceStatusError = "Ative a permissão de captura remota de tela no computador antes de usar o olho."
                        } else {
                            scope.launch {
                                api.sendRemoteTask(
                                    targetPcId = targetId,
                                    kind = "capture_screen",
                                    title = "Olhar tela do PC",
                                    prompt = "Capture e descreva o que está aparecendo na tela do computador agora.",
                                    voiceMode = autoSpeakEnabled
                                ).onSuccess {
                                    voiceStatusError = null
                                    refreshOverview()
                                }.onFailure { err ->
                                    voiceStatusError = err.message ?: "Falha ao solicitar captura de tela."
                                }
                            }
                        }
                    },
                    onConfirmTask = { taskId, approved ->
                        scope.launch {
                            api.confirmRemoteTask(taskId, approved)
                            refreshOverview()
                        }
                    },
                    onPlayAudio = { dataUrl, key -> playAudioDataUrl(dataUrl, key) },
                    onSpeakText = { text, key ->
                        stopAudioPlayback()
                        playingMessageId = key
                        streamingTts.speakImmediate(text)
                    },
                    onStopAudio = { stopAudioPlayback() },
                )

                MainTab.CONNECT -> ConnectTabScreen(
                    email = email,
                    isPaired = isPaired,
                    isPcOnline = isPcOnline,
                    pairedPc = pairedPc,
                    storedPcName = pairedPcName,
                    storedPcOs = store.pairedPcOsLabel,
                    storedPcManufacturer = store.pairedPcManufacturer,
                    storedPcModel = store.pairedPcModel,
                    phoneTelemetry = phoneTelemetry,
                    pendingPreview = pendingPreview,
                    feedback = pairingFeedback,
                    isSyncing = isSyncing,
                    locationSharingEnabled = locationSharing,
                    lastLocationSentAt = lastLocationSent,
                    onRefresh = { scope.launch { refreshOverview() } },
                    onSubmitCode = { code ->
                        scope.launch {
                            pairingFeedback = null
                            val snap = DeviceTelemetry.readSnapshot(context)
                            phoneTelemetry = snap
                            api.redeemPairingCode(code, snap)
                                .onSuccess { preview ->
                                    pendingPreview = preview
                                    pairingFeedback = "Confirme este celular na janela do TROPA AI no computador."
                                }
                                .onFailure { err ->
                                    pairingFeedback = err.message ?: "Código inválido ou expirado."
                                }
                        }
                    },
                    onCancelPending = {
                        pendingPreview = null
                        pairingFeedback = null
                    },
                    onToggleLocationSharing = { enabled ->
                        scope.launch {
                            if (enabled && !DeviceTelemetry.hasLocationPermission(context)) {
                                pairingFeedback = "Permissão de localização necessária para ativar este recurso."
                                return@launch
                            }
                            api.setLocationSharing(enabled)
                                .onSuccess {
                                    locationSharing = enabled
                                    if (enabled) {
                                        uploadLocationIfAuthorized()
                                        pairingFeedback = "Localização autorizada e ativada."
                                    } else {
                                        lastLocationSent = null
                                        pairingFeedback = "Compartilhamento de localização desativado."
                                    }
                                }
                                .onFailure { err ->
                                    pairingFeedback = err.message ?: "Não foi possível alterar a localização."
                                }
                        }
                    },
                    onSendLocationNow = {
                        scope.launch {
                            uploadLocationIfAuthorized()
                            pairingFeedback = "Solicitação de envio de localização concluída."
                        }
                    },
                    onDisconnect = {
                        scope.launch {
                            val devId = store.deviceId ?: pairedPcId
                            if (!devId.isNullOrBlank()) {
                                api.revokeDevice(accountId, devId)
                            }
                            store.clearPairing()
                            pairedPcId = null
                            pairedPcName = null
                            locationSharing = false
                            lastLocationSent = null
                            pendingPreview = null
                            pairingFeedback = "Computador desconectado."
                            refreshOverview()
                        }
                    },
                    onLogout = {
                        stopAudioPlayback()
                        onLogout()
                    }
                )
            }
        }
    }
}

@Composable
private fun AiTabScreen(
    isPaired: Boolean,
    isPcOnline: Boolean,
    pcName: String?,
    activeModel: ActiveModelInfo?,
    allowRemoteScreen: Boolean,
    orbState: OrbVisualState,
    orbStatusText: String,
    messages: List<SharedMessage>,
    streamingTaskId: String?,
    streamingText: String,
    streamingTtftMs: Int?,
    pendingConfirmationTask: RemoteTask?,
    isListening: Boolean,
    isSpeaking: Boolean,
    playingMessageId: String?,
    wakeWordEnabled: Boolean,
    autoSpeakEnabled: Boolean,
    voiceError: String?,
    syncError: String?,
    onOpenConnectTab: () -> Unit,
    onClearVoiceError: () -> Unit,
    onListeningChange: (Boolean) -> Unit,
    onVoiceError: (String) -> Unit,
    onToggleWakeWord: (Boolean) -> Unit,
    onToggleAutoSpeak: (Boolean) -> Unit,
    onClearMessages: () -> Unit,
    onSendPrompt: (text: String, voiceMode: Boolean) -> Unit,
    onRequestVisionScreen: () -> Unit,
    onConfirmTask: (taskId: String, approved: Boolean) -> Unit,
    onPlayAudio: (dataUrl: String, key: String) -> Unit,
    onSpeakText: (text: String, key: String) -> Unit,
    onStopAudio: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var inputText by remember { mutableStateOf("") }
    var voiceState by remember { mutableStateOf(VoiceUiState.IDLE) }
    var partialTranscript by remember { mutableStateOf("") }
    var showClearDialog by remember { mutableStateOf(false) }
    var activeRecognizer by remember { mutableStateOf<SpeechRecognizer?>(null) }
    var wakeModeActive by remember { mutableStateOf(false) }
    var pendingWakePermission by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()

    fun destroyRecognizer() {
        val sr = activeRecognizer
        activeRecognizer = null
        if (sr != null) {
            runCatching { sr.cancel() }
            runCatching { sr.destroy() }
        }
    }

    DisposableEffect(Unit) {
        onDispose { destroyRecognizer() }
    }

    // Fallback system activity launcher when inline SpeechRecognizer is unavailable or blocked
    val fallbackSpeechLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        voiceState = VoiceUiState.IDLE
        onListeningChange(false)
        partialTranscript = ""
        if (result.resultCode == Activity.RESULT_OK) {
            val spoken = result.data
                ?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull()
                ?.trim()
                .orEmpty()
            if (spoken.isNotBlank()) {
                voiceState = VoiceUiState.PROCESSING
                onSendPrompt(spoken, true)
                voiceState = VoiceUiState.IDLE
            }
        }
    }

    fun launchFallbackSpeechDialog() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
            putExtra(RecognizerIntent.EXTRA_PROMPT, "Fale com o TROPA AI")
        }
        runCatching {
            fallbackSpeechLauncher.launch(intent)
        }.onFailure {
            voiceState = VoiceUiState.ERROR
            onVoiceError("Nenhum serviço de voz disponível neste Android. Instale ou ative o app Google.")
        }
    }

    fun startVoiceCapture(forWakeWord: Boolean = false) {
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            if (forWakeWord) {
                onToggleWakeWord(false)
                onVoiceError("Reconhecimento de voz indisponível neste aparelho para palavra de ativação.")
            } else {
                launchFallbackSpeechDialog()
            }
            return
        }

        // Always destroy previous instance to prevent ERROR_RECOGNIZER_BUSY / stuck states
        destroyRecognizer()
        if (!forWakeWord) {
            onClearVoiceError()
            onStopAudio()
        }
        partialTranscript = ""
        wakeModeActive = forWakeWord
        voiceState = VoiceUiState.LISTENING
        onListeningChange(!forWakeWord)

        val sr = runCatching { SpeechRecognizer.createSpeechRecognizer(context) }.getOrNull()
        if (sr == null) {
            voiceState = VoiceUiState.ERROR
            onListeningChange(false)
            if (!forWakeWord) launchFallbackSpeechDialog()
            return
        }
        activeRecognizer = sr

        sr.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                voiceState = VoiceUiState.LISTENING
                if (!forWakeWord) onListeningChange(true)
            }

            override fun onBeginningOfSpeech() {
                voiceState = VoiceUiState.LISTENING
            }

            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}

            override fun onEndOfSpeech() {
                voiceState = VoiceUiState.RECOGNIZING
                if (!forWakeWord) onListeningChange(false)
            }

            override fun onError(error: Int) {
                destroyRecognizer()
                onListeningChange(false)
                partialTranscript = ""
                if (forWakeWord) {
                    if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                        onToggleWakeWord(false)
                        wakeModeActive = false
                        voiceState = VoiceUiState.ERROR
                        onVoiceError(mapSpeechErrorToMessage(error))
                        return
                    }
                    // Restart opt-in foreground wake loop cleanly after brief backoff
                    if (wakeWordEnabled && !isSpeaking) {
                        scope.launch {
                            delay(if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) 1200L else 600L)
                            if (wakeWordEnabled && !isSpeaking && activeRecognizer == null) {
                                startVoiceCapture(forWakeWord = true)
                            }
                        }
                    } else {
                        voiceState = VoiceUiState.IDLE
                    }
                    return
                }
                voiceState = VoiceUiState.ERROR
                onVoiceError(mapSpeechErrorToMessage(error))
            }

            override fun onResults(results: Bundle?) {
                destroyRecognizer()
                onListeningChange(false)
                val spoken = results
                    ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()
                    ?.trim()
                    .orEmpty()
                partialTranscript = ""

                if (forWakeWord) {
                    val lower = spoken.lowercase()
                    if (lower.contains("tropa")) {
                        val after = lower.substringAfter("tropa").trim(' ', ',', ':', '.', '!')
                        wakeModeActive = false
                        if (after.isNotBlank()) {
                            voiceState = VoiceUiState.PROCESSING
                            onSendPrompt(after, true)
                            voiceState = VoiceUiState.IDLE
                        } else {
                            // Heard bare "Tropa" -> open active command listening immediately
                            startVoiceCapture(forWakeWord = false)
                        }
                    } else if (wakeWordEnabled && !isSpeaking) {
                        scope.launch {
                            delay(350L)
                            if (wakeWordEnabled && !isSpeaking && activeRecognizer == null) {
                                startVoiceCapture(forWakeWord = true)
                            }
                        }
                    } else {
                        voiceState = VoiceUiState.IDLE
                    }
                    return
                }

                if (spoken.isNotBlank()) {
                    voiceState = VoiceUiState.PROCESSING
                    onSendPrompt(spoken, true)
                    voiceState = VoiceUiState.IDLE
                } else {
                    voiceState = VoiceUiState.IDLE
                }
            }

            override fun onPartialResults(partialResults: Bundle?) {
                val partial = partialResults
                    ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()
                    ?.trim()
                    .orEmpty()
                if (partial.isNotBlank() && !forWakeWord) {
                    partialTranscript = partial
                }
            }

            override fun onEvent(eventType: Int, params: Bundle?) {}
        })

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_PROMPT, "Fale com o TROPA AI")
        }
        runCatching { sr.startListening(intent) }.onFailure {
            destroyRecognizer()
            voiceState = VoiceUiState.ERROR
            onListeningChange(false)
            if (!forWakeWord) launchFallbackSpeechDialog()
        }
    }

    val micPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val wasWake = pendingWakePermission
        pendingWakePermission = false
        if (granted) {
            if (wasWake) {
                onToggleWakeWord(true)
                startVoiceCapture(forWakeWord = true)
            } else {
                startVoiceCapture(forWakeWord = false)
            }
        } else {
            voiceState = VoiceUiState.ERROR
            onToggleWakeWord(false)
            onVoiceError("Permissão de microfone negada. Ative nas configurações do Android para falar com o TROPA AI.")
        }
    }

    // Opt-in foreground Wake Word ("Tropa") lifecycle — pauses while speaking and stops on toggle off
    LaunchedEffect(wakeWordEnabled, isSpeaking) {
        if (wakeWordEnabled && !isSpeaking && !isListening && activeRecognizer == null) {
            val hasPerm = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            if (hasPerm) {
                startVoiceCapture(forWakeWord = true)
            }
        } else if (!wakeWordEnabled && wakeModeActive) {
            wakeModeActive = false
            destroyRecognizer()
            if (voiceState == VoiceUiState.LISTENING) voiceState = VoiceUiState.IDLE
        }
    }

    val totalListCount = messages.size + if (streamingTaskId != null) 1 else 0
    LaunchedEffect(totalListCount, streamingText.length) {
        if (totalListCount > 0) {
            listState.animateScrollToItem(totalListCount - 1)
        }
    }

    if (showClearDialog) {
        AlertDialog(
            onDismissRequest = { showClearDialog = false },
            containerColor = TropaSurface,
            title = { Text("Limpar conversa compartilhada?", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "Isso apaga o histórico sincronizado entre este celular e o seu computador Windows para esta conta.",
                    color = TropaMuted,
                    fontSize = 13.sp
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showClearDialog = false
                        onClearMessages()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = TropaRed)
                ) {
                    Text("Limpar", color = Color.White, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showClearDialog = false }) {
                    Text("Cancelar", color = TropaMuted)
                }
            }
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 14.dp, vertical = 10.dp)
    ) {
        // Modern obsidian header with compact orb + live state + model/TTFT pill
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(18.dp))
                .background(TropaSurface)
                .border(1.dp, TropaSurfaceBorder, RoundedCornerShape(18.dp))
                .padding(horizontal = 12.dp, vertical = 10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                TropaOrb(size = 58.dp, state = orbState)

                Column(modifier = Modifier.weight(1f)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(
                            "TROPA AI",
                            color = Color.White,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.Bold
                        )
                        val badgeColor = when {
                            isPcOnline -> TropaGreen
                            isPaired -> TropaAmber
                            else -> TropaMuted
                        }
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(badgeColor.copy(alpha = 0.14f))
                                .border(1.dp, badgeColor.copy(alpha = 0.4f), RoundedCornerShape(999.dp))
                                .padding(horizontal = 8.dp, vertical = 2.dp)
                        ) {
                            Text(
                                when {
                                    isListening -> "OUVINDO"
                                    voiceState == VoiceUiState.RECOGNIZING -> "RECONHECENDO"
                                    isSpeaking -> "FALANDO"
                                    streamingTaskId != null -> "PENSANDO"
                                    isPcOnline -> "ONLINE"
                                    isPaired -> "PC OFFLINE"
                                    else -> "DESCONECTADO"
                                },
                                color = badgeColor,
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                    Spacer(Modifier.height(2.dp))
                    Text(
                        orbStatusText,
                        color = if (orbState == OrbVisualState.OFFLINE) TropaAmber else TropaMuted,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (activeModel != null) {
                        Spacer(Modifier.height(3.dp))
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text(
                                activeModel.displayName,
                                color = Color(0xFFE4E4E7),
                                fontSize = 10.sp,
                                fontFamily = FontFamily.Monospace,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false)
                            )
                            if (activeModel.supportsVision) {
                                Text(
                                    "VISÃO",
                                    color = TropaGreen,
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                            if (streamingTtftMs != null) {
                                Text(
                                    "${streamingTtftMs}ms",
                                    color = TropaMuted,
                                    fontSize = 9.sp,
                                    fontFamily = FontFamily.Monospace
                                )
                            }
                        }
                    }
                }

                if (messages.isNotEmpty()) {
                    IconButton(
                        onClick = { showClearDialog = true },
                        modifier = Modifier.size(34.dp)
                    ) {
                        Icon(
                            Icons.Default.DeleteOutline,
                            contentDescription = "Limpar memória",
                            tint = TropaMuted,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }

            Spacer(Modifier.height(8.dp))

            // Voice toggle row: opt-in foreground Wake Word + simultaneous Auto-Speak
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                // Opt-in Wake Word ("Tropa") chip
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(if (wakeWordEnabled) TropaRed.copy(alpha = 0.22f) else TropaBlack)
                        .border(
                            1.dp,
                            if (wakeWordEnabled) TropaRed else TropaSurfaceBorder,
                            RoundedCornerShape(999.dp)
                        )
                        .clickable {
                            if (wakeWordEnabled) {
                                onToggleWakeWord(false)
                                wakeModeActive = false
                                destroyRecognizer()
                            } else {
                                val hasPerm = ContextCompat.checkSelfPermission(
                                    context,
                                    Manifest.permission.RECORD_AUDIO
                                ) == PackageManager.PERMISSION_GRANTED
                                if (hasPerm) {
                                    onToggleWakeWord(true)
                                } else {
                                    pendingWakePermission = true
                                    voiceState = VoiceUiState.REQUESTING_PERMISSION
                                    micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                }
                            }
                        }
                        .padding(horizontal = 10.dp, vertical = 5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(
                        Icons.Default.GraphicEq,
                        contentDescription = null,
                        tint = if (wakeWordEnabled) TropaRed else TropaMuted,
                        modifier = Modifier.size(13.dp)
                    )
                    Text(
                        if (wakeWordEnabled) "“Tropa” ativo" else "Ativar “Tropa”",
                        color = if (wakeWordEnabled) Color.White else TropaMuted,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                // Auto-speak simultaneous streaming TTS chip
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(if (autoSpeakEnabled) TropaGreen.copy(alpha = 0.16f) else TropaBlack)
                        .border(
                            1.dp,
                            if (autoSpeakEnabled) TropaGreen.copy(alpha = 0.6f) else TropaSurfaceBorder,
                            RoundedCornerShape(999.dp)
                        )
                        .clickable { onToggleAutoSpeak(!autoSpeakEnabled) }
                        .padding(horizontal = 10.dp, vertical = 5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(
                        if (autoSpeakEnabled) Icons.Default.VolumeUp else Icons.Default.VolumeOff,
                        contentDescription = null,
                        tint = if (autoSpeakEnabled) TropaGreen else TropaMuted,
                        modifier = Modifier.size(13.dp)
                    )
                    Text(
                        if (autoSpeakEnabled) "Voz ao vivo" else "Só texto",
                        color = if (autoSpeakEnabled) Color.White else TropaMuted,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                if (isSpeaking) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(TropaRed.copy(alpha = 0.25f))
                            .border(1.dp, TropaRed, RoundedCornerShape(999.dp))
                            .clickable { onStopAudio() }
                            .padding(horizontal = 10.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Icon(Icons.Default.Stop, contentDescription = null, tint = Color.White, modifier = Modifier.size(13.dp))
                        Text("Parar voz", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }

            if (wakeWordEnabled) {
                Spacer(Modifier.height(5.dp))
                Text(
                    "Microfone em escuta ativa apenas com o app aberto (limitação do Android).",
                    color = Color(0xFFFCA5A5),
                    fontSize = 10.sp
                )
            }
        }

        // Honest warning when unpaired or PC offline
        if (!isPaired) {
            Spacer(Modifier.height(6.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(TropaSurface)
                    .border(1.dp, TropaSurfaceBorder, RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    "Conecte seu PC Windows para executar comandos e usar sua IA.",
                    color = TropaMuted,
                    fontSize = 11.sp,
                    modifier = Modifier.weight(1f)
                )
                TextButton(onClick = onOpenConnectTab) {
                    Text("CONECTAR", color = TropaRed, fontWeight = FontWeight.Bold, fontSize = 11.sp)
                }
            }
        } else if (!isPcOnline) {
            Spacer(Modifier.height(6.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color(0xFF451A03).copy(alpha = 0.45f))
                    .border(1.dp, TropaAmber.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
                    .padding(9.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Default.Warning, contentDescription = null, tint = TropaAmber, modifier = Modifier.size(15.dp))
                Spacer(Modifier.width(8.dp))
                Text(
                    "${pcName ?: "Computador"} está offline. Ligue o PC e abra o TROPA AI para comandos remotos.",
                    color = Color(0xFFFDE68A),
                    fontSize = 11.sp
                )
            }
        }

        // Sensitive remote action explicit confirmation banner
        if (pendingConfirmationTask != null) {
            Spacer(Modifier.height(6.dp))
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color(0xFF451A03).copy(alpha = 0.55f))
                    .border(1.dp, TropaAmber, RoundedCornerShape(12.dp))
                    .padding(10.dp)
            ) {
                Text(
                    "Confirmação necessária no PC",
                    color = Color(0xFFFDE68A),
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    pendingConfirmationTask.confirmationPrompt ?: pendingConfirmationTask.prompt,
                    color = Color.White,
                    fontSize = 12.sp
                )
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = { onConfirmTask(pendingConfirmationTask.id, false) },
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Cancelar", color = Color.White, fontSize = 12.sp)
                    }
                    Button(
                        onClick = { onConfirmTask(pendingConfirmationTask.id, true) },
                        colors = ButtonDefaults.buttonColors(containerColor = TropaAmber),
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Autorizar", color = Color.Black, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                    }
                }
            }
        }

        if (!voiceError.isNullOrBlank() || !syncError.isNullOrBlank()) {
            Spacer(Modifier.height(6.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(Color(0xFF450A0A).copy(alpha = 0.7f))
                    .border(1.dp, TropaRed.copy(alpha = 0.5f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    voiceError ?: syncError.orEmpty(),
                    color = Color(0xFFFCA5A5),
                    fontSize = 11.sp,
                    modifier = Modifier.weight(1f)
                )
                if (!voiceError.isNullOrBlank()) {
                    TextButton(
                        onClick = {
                            onClearVoiceError()
                            launchFallbackSpeechDialog()
                        },
                        modifier = Modifier.height(28.dp)
                    ) {
                        Text("Tentar", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        Spacer(Modifier.height(6.dp))

        // Shared conversation messages synced with PC + live streaming bubble
        LazyColumn(
            state = listState,
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (messages.isEmpty() && streamingTaskId == null) {
                item {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 26.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            "Fale ou digite um comando.\nEx.: “Abrir Spotify”, “Abrir YouTube” ou “Abrir Roblox”.",
                            color = TropaMuted,
                            fontSize = 13.sp,
                            textAlign = TextAlign.Center
                        )
                    }
                }
            }
            items(messages, key = { it.id }) { msg ->
                val isUser = msg.role == "user"
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalAlignment = if (isUser) Alignment.End else Alignment.Start
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth(0.9f)
                            .clip(RoundedCornerShape(16.dp))
                            .background(if (isUser) TropaRed else TropaSurface)
                            .border(
                                1.dp,
                                if (isUser) TropaRed else TropaSurfaceBorder,
                                RoundedCornerShape(16.dp)
                            )
                            .padding(12.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = if (isUser) "Você" else "TROPA AI",
                                color = if (isUser) Color(0xFFFEE2E2) else TropaMuted,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = if (msg.source == "android") "Celular" else "PC",
                                color = if (isUser) Color(0xFFFECACA) else TropaMuted,
                                fontSize = 9.sp
                            )
                        }
                        Spacer(Modifier.height(3.dp))
                        Text(msg.text, color = Color.White, fontSize = 14.sp)

                        if (!isUser) {
                            Spacer(Modifier.height(4.dp))
                            val isPlayingThis = playingMessageId == msg.id && isSpeaking
                            TextButton(
                                onClick = {
                                    if (isPlayingThis) {
                                        onStopAudio()
                                    } else if (!msg.audioReplyDataUrl.isNullOrBlank()) {
                                        onPlayAudio(msg.audioReplyDataUrl, msg.id)
                                    } else {
                                        onSpeakText(msg.text, msg.id)
                                    }
                                },
                                modifier = Modifier.height(30.dp)
                            ) {
                                Icon(
                                    if (isPlayingThis) Icons.Default.Stop else Icons.Default.VolumeUp,
                                    contentDescription = null,
                                    tint = Color(0xFFE4E4E7),
                                    modifier = Modifier.size(15.dp)
                                )
                                Spacer(Modifier.width(4.dp))
                                Text(
                                    if (isPlayingThis) "Parar áudio" else "Ouvir voz",
                                    color = Color(0xFFE4E4E7),
                                    fontSize = 11.sp
                                )
                            }
                        }
                    }
                }
            }

            if (streamingTaskId != null) {
                item(key = "streaming-$streamingTaskId") {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalAlignment = Alignment.Start
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth(0.9f)
                                .clip(RoundedCornerShape(16.dp))
                                .background(TropaSurface)
                                .border(1.dp, TropaRed.copy(alpha = 0.55f), RoundedCornerShape(16.dp))
                                .padding(12.dp)
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(12.dp),
                                    strokeWidth = 2.dp,
                                    color = TropaRed
                                )
                                Text(
                                    if (streamingText.isBlank()) "Pensando..." else "Respondendo ao vivo...",
                                    color = TropaMuted,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                            if (streamingText.isNotBlank()) {
                                Spacer(Modifier.height(4.dp))
                                Text(streamingText, color = Color.White, fontSize = 14.sp)
                            }
                        }
                    }
                }
            }
        }

        // Quick action chips (never cross-substitutes YouTube / Spotify / Roblox!)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            listOf(
                "YouTube" to "Abrir YouTube",
                "Spotify" to "Abrir Spotify",
                "Roblox" to "Abrir Roblox",
            ).forEach { (label, cmd) ->
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(TropaSurface)
                        .border(1.dp, TropaSurfaceBorder, RoundedCornerShape(999.dp))
                        .clickable { onSendPrompt(cmd, false) }
                        .padding(horizontal = 12.dp, vertical = 6.dp)
                ) {
                    Text(label, color = Color(0xFFE4E4E7), fontSize = 11.sp, fontWeight = FontWeight.Medium)
                }
            }
            if (activeModel?.supportsVision == true) {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(TropaGreen.copy(alpha = 0.14f))
                        .border(1.dp, TropaGreen.copy(alpha = 0.55f), RoundedCornerShape(999.dp))
                        .clickable { onRequestVisionScreen() }
                        .padding(horizontal = 12.dp, vertical = 6.dp)
                ) {
                    Text("Ver tela", color = TropaGreen, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                }
            }
        }

        // Live partial transcript bar when speaking
        if (partialTranscript.isNotBlank()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 6.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(TropaRed.copy(alpha = 0.15f))
                    .border(1.dp, TropaRed.copy(alpha = 0.45f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 6.dp)
            ) {
                Text(
                    "“$partialTranscript”",
                    color = Color.White,
                    fontSize = 12.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }

        // Composer: Mic + conditional Vision Eye + Text input + Send button
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            IconButton(
                onClick = {
                    if (isListening) {
                        runCatching { activeRecognizer?.stopListening() }
                        onListeningChange(false)
                        voiceState = VoiceUiState.IDLE
                    } else {
                        val hasPerm = ContextCompat.checkSelfPermission(
                            context,
                            Manifest.permission.RECORD_AUDIO
                        ) == PackageManager.PERMISSION_GRANTED
                        if (hasPerm) {
                            startVoiceCapture(forWakeWord = false)
                        } else {
                            pendingWakePermission = false
                            voiceState = VoiceUiState.REQUESTING_PERMISSION
                            micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
                        }
                    }
                },
                modifier = Modifier
                    .size(46.dp)
                    .clip(CircleShape)
                    .background(if (isListening) TropaRed else TropaSurface)
                    .border(1.dp, if (isListening) TropaRed else TropaSurfaceBorder, CircleShape)
            ) {
                Icon(
                    if (isListening) Icons.Default.MicOff else Icons.Default.Mic,
                    contentDescription = "Falar",
                    tint = Color.White
                )
            }

            // Conditional Vision Eye button — ONLY displayed when PC active model confirms vision support
            if (activeModel?.supportsVision == true) {
                IconButton(
                    onClick = onRequestVisionScreen,
                    modifier = Modifier
                        .size(46.dp)
                        .clip(CircleShape)
                        .background(if (allowRemoteScreen) TropaGreen.copy(alpha = 0.16f) else TropaSurface)
                        .border(
                            1.dp,
                            if (allowRemoteScreen) TropaGreen.copy(alpha = 0.65f) else TropaSurfaceBorder,
                            CircleShape
                        )
                ) {
                    Icon(
                        Icons.Default.Visibility,
                        contentDescription = "Ver tela do PC",
                        tint = if (allowRemoteScreen) TropaGreen else TropaMuted
                    )
                }
            }

            OutlinedTextField(
                value = inputText,
                onValueChange = { inputText = it },
                placeholder = { Text("Mensagem ou comando...", color = TropaMuted, fontSize = 13.sp) },
                singleLine = true,
                shape = RoundedCornerShape(24.dp),
                colors = tropaFieldColors(),
                modifier = Modifier.weight(1f)
            )

            IconButton(
                onClick = {
                    val trimmed = inputText.trim()
                    if (trimmed.isNotBlank()) {
                        inputText = ""
                        onSendPrompt(trimmed, false)
                    }
                },
                modifier = Modifier
                    .size(46.dp)
                    .clip(CircleShape)
                    .background(TropaRed)
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Enviar", tint = Color.White)
            }
        }
    }
}

@Composable
private fun ConnectTabScreen(
    email: String,
    isPaired: Boolean,
    isPcOnline: Boolean,
    pairedPc: PairedDevice?,
    storedPcName: String?,
    storedPcOs: String?,
    storedPcManufacturer: String?,
    storedPcModel: String?,
    phoneTelemetry: PhoneTelemetrySnapshot,
    pendingPreview: PairingPreview?,
    feedback: String?,
    isSyncing: Boolean,
    locationSharingEnabled: Boolean,
    lastLocationSentAt: String?,
    onRefresh: () -> Unit,
    onSubmitCode: (String) -> Unit,
    onCancelPending: () -> Unit,
    onToggleLocationSharing: (Boolean) -> Unit,
    onSendLocationNow: () -> Unit,
    onDisconnect: () -> Unit,
    onLogout: () -> Unit,
) {
    val context = LocalContext.current
    var codeInput by remember { mutableStateOf("") }
    var showDisconnectConfirm by remember { mutableStateOf(false) }

    val locationPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val ok = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (ok) onToggleLocationSharing(true)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                "CONECTAR",
                color = Color.White,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold
            )
            IconButton(onClick = onRefresh) {
                if (isSyncing) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), color = TropaRed, strokeWidth = 2.dp)
                } else {
                    Icon(Icons.Default.Refresh, contentDescription = "Atualizar", tint = Color.White)
                }
            }
        }

        // CRITICAL: When connected, the 6-digit code panel MUST disappear automatically!
        if (!isPaired) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(TropaSurface)
                    .border(1.dp, TropaSurfaceBorder, RoundedCornerShape(16.dp))
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Computer, contentDescription = null, tint = TropaRed)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "Parear com Windows",
                        color = Color.White,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
                Text(
                    "No computador, abra Configurações → Dispositivos conectados e gere o código de 6 dígitos.",
                    color = TropaMuted,
                    fontSize = 12.sp
                )

                if (pendingPreview != null) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(Color(0xFF451A03).copy(alpha = 0.45f))
                            .border(1.dp, TropaAmber, RoundedCornerShape(12.dp))
                            .padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(
                            "Aguardando confirmação no PC",
                            color = Color(0xFFFDE68A),
                            fontWeight = FontWeight.Bold,
                            fontSize = 13.sp
                        )
                        Text(
                            "Clique em “Confirmar pareamento” em ${pendingPreview.pcName}.",
                            color = Color.White,
                            fontSize = 12.sp
                        )
                        TextButton(onClick = onCancelPending) {
                            Text("Cancelar", color = TropaAmber, fontSize = 12.sp)
                        }
                    }
                } else {
                    OutlinedTextField(
                        value = codeInput,
                        onValueChange = { codeInput = normalizePairingCode(it) },
                        label = { Text("Código de 6 dígitos") },
                        placeholder = { Text("123456") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        colors = tropaFieldColors(),
                        textStyle = androidx.compose.ui.text.TextStyle(
                            fontFamily = FontFamily.Monospace,
                            fontSize = 22.sp,
                            letterSpacing = 6.sp,
                            color = Color.White,
                            textAlign = TextAlign.Center
                        ),
                        modifier = Modifier.fillMaxWidth()
                    )

                    Button(
                        onClick = { onSubmitCode(codeInput) },
                        enabled = isValidSixDigitPairingCode(codeInput),
                        colors = ButtonDefaults.buttonColors(containerColor = TropaRed),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                    ) {
                        Icon(Icons.Default.Link, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Conectar computador", fontWeight = FontWeight.Bold)
                    }
                }
            }
        } else {
            // CONNECTED VIEW — replaces pairing code input automatically
            val pcDisplayName = pairedPc?.name ?: storedPcName ?: "Computador Windows"
            val pcHardware = listOfNotNull(
                pairedPc?.manufacturer ?: storedPcManufacturer,
                pairedPc?.model ?: storedPcModel
            ).distinct().joinToString(" ")
            val pcOs = pairedPc?.osLabel?.takeIf { it.isNotBlank() } ?: storedPcOs ?: "Windows"

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(TropaSurface)
                    .border(
                        1.dp,
                        if (isPcOnline) TropaGreen.copy(alpha = 0.65f) else TropaAmber.copy(alpha = 0.65f),
                        RoundedCornerShape(16.dp)
                    )
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            Icons.Default.CheckCircle,
                            contentDescription = null,
                            tint = if (isPcOnline) TropaGreen else TropaAmber
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            if (isPcOnline) "CONECTADO" else "PC OFFLINE",
                            color = if (isPcOnline) TropaGreen else TropaAmber,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 0.8.sp
                        )
                    }
                    Text(
                        if (isPcOnline) "Tempo real" else "Aguardando PC",
                        color = TropaMuted,
                        fontSize = 11.sp
                    )
                }

                HorizontalDivider(color = TropaSurfaceBorder)

                Text(pcDisplayName, color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                if (pcHardware.isNotBlank()) {
                    Text(pcHardware, color = Color(0xFFE4E4E7), fontSize = 13.sp)
                }
                Text(pcOs, color = TropaMuted, fontSize = 12.sp)
                if (!pairedPc?.lastSeenAt.isNullOrBlank()) {
                    Text(
                        "Última atividade: ${pairedPc?.lastSeenAt}",
                        color = TropaMuted,
                        fontSize = 11.sp
                    )
                }

                Spacer(Modifier.height(4.dp))

                if (showDisconnectConfirm) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { showDisconnectConfirm = false },
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Manter", color = Color.White)
                        }
                        Button(
                            onClick = {
                                showDisconnectConfirm = false
                                onDisconnect()
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = TropaRed),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Desconectar", fontWeight = FontWeight.Bold)
                        }
                    }
                } else {
                    OutlinedButton(
                        onClick = { showDisconnectConfirm = true },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Default.LinkOff, contentDescription = null, tint = TropaRed, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Desconectar computador", color = Color(0xFFFCA5A5))
                    }
                }
            }

            // Authorized Find My Phone toggle
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(TropaSurface)
                    .border(1.dp, TropaSurfaceBorder, RoundedCornerShape(16.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(Icons.Default.LocationOn, contentDescription = null, tint = TropaRed)
                        Spacer(Modifier.width(8.dp))
                        Column {
                            Text("Compartilhar localização", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            Text(
                                "Permite localizar este celular pelo TROPA AI no PC.",
                                color = TropaMuted,
                                fontSize = 11.sp
                            )
                        }
                    }
                    Switch(
                        checked = locationSharingEnabled,
                        onCheckedChange = { wantEnable ->
                            if (wantEnable && !DeviceTelemetry.hasLocationPermission(context)) {
                                locationPermLauncher.launch(
                                    arrayOf(
                                        Manifest.permission.ACCESS_FINE_LOCATION,
                                        Manifest.permission.ACCESS_COARSE_LOCATION
                                    )
                                )
                            } else {
                                onToggleLocationSharing(wantEnable)
                            }
                        },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = Color.White,
                            checkedTrackColor = TropaRed
                        )
                    )
                }
                if (locationSharingEnabled) {
                    Text(
                        if (!lastLocationSentAt.isNullOrBlank())
                            "Último envio: $lastLocationSentAt"
                        else
                            "Autorizado. A localização é atualizada quando solicitada pelo PC.",
                        color = TropaGreen,
                        fontSize = 11.sp
                    )
                    TextButton(onClick = onSendLocationNow) {
                        Text("Enviar localização atual agora", color = TropaRed, fontSize = 12.sp)
                    }
                }
            }
        }

        if (!feedback.isNullOrBlank()) {
            Text(
                feedback,
                color = Color.White,
                fontSize = 12.sp,
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(TropaSurface)
                    .border(1.dp, TropaSurfaceBorder, RoundedCornerShape(12.dp))
                    .padding(12.dp)
            )
        }

        // Real Android device telemetry card
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(TropaSurface)
                .border(1.dp, TropaSurfaceBorder, RoundedCornerShape(16.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.PhoneAndroid, contentDescription = null, tint = TropaMuted, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text("Este celular", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            }
            Text("${phoneTelemetry.deviceName} · ${phoneTelemetry.osLabel}", color = TropaMuted, fontSize = 12.sp)
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Wifi, contentDescription = null, tint = TropaMuted, modifier = Modifier.size(14.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(phoneTelemetry.connectionType, color = Color.White, fontSize = 12.sp)
                }
                if (phoneTelemetry.batteryPct != null) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            if (phoneTelemetry.isCharging == true) Icons.Default.BatteryChargingFull else Icons.Default.BatteryStd,
                            contentDescription = null,
                            tint = if (phoneTelemetry.isCharging == true) TropaGreen else TropaMuted,
                            modifier = Modifier.size(14.dp)
                        )
                        Spacer(Modifier.width(4.dp))
                        Text(
                            "${phoneTelemetry.batteryPct}%${if (phoneTelemetry.isCharging == true) " (carregando)" else ""}",
                            color = Color.White,
                            fontSize = 12.sp
                        )
                    }
                }
            }
        }

        // Account footer & Logout
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(TropaSurface)
                .border(1.dp, TropaSurfaceBorder, RoundedCornerShape(16.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                email.ifBlank { "Conta TROPA AI" },
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                "TROPA AI Mobile v${BuildConfig.VERSION_NAME}",
                color = TropaMuted,
                fontSize = 11.sp
            )
            OutlinedButton(
                onClick = onLogout,
                modifier = Modifier.fillMaxWidth()
            ) {
                Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, tint = TropaMuted, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("Sair da conta", color = Color.White)
            }
        }
    }
}
