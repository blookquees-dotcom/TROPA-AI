package com.tropaai.mobile.ui.screens

import android.Manifest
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
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.LinkOff
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material.icons.filled.Wifi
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.tropaai.mobile.BuildConfig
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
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

    // Voice playback & microphone states
    var isListening by remember { mutableStateOf(false) }
    var isSpeaking by remember { mutableStateOf(false) }
    var playingMessageId by remember { mutableStateOf<String?>(null) }
    var lastAutoPlayedTaskId by remember { mutableStateOf<String?>(null) }
    var activeMediaPlayer by remember { mutableStateOf<MediaPlayer?>(null) }
    var activeAudioFile by remember { mutableStateOf<File?>(null) }
    var voiceStatusError by remember { mutableStateOf<String?>(null) }

    fun stopAudioPlayback() {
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
        onDispose { stopAudioPlayback() }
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
                    api.listenEvents(accountId) { evt ->
                        when (evt) {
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
                    orbState = orbState,
                    orbStatusText = orbStatusText,
                    messages = messages,
                    pendingConfirmationTask = pendingConfirmationTask,
                    isListening = isListening,
                    isSpeaking = isSpeaking,
                    playingMessageId = playingMessageId,
                    voiceError = voiceStatusError,
                    syncError = lastSyncError,
                    onOpenConnectTab = { currentTab = MainTab.CONNECT },
                    onClearVoiceError = { voiceStatusError = null },
                    onListeningChange = { isListening = it },
                    onVoiceError = { voiceStatusError = it },
                    onSendPrompt = { text, voiceMode ->
                        val targetId = pairedPc?.id ?: pairedPcId
                        if (targetId.isNullOrBlank()) {
                            voiceStatusError = "Conecte um computador na aba CONECTAR primeiro."
                        } else if (!isPcOnline) {
                            voiceStatusError = "Seu PC está offline no momento. Abra o TROPA AI no Windows para executar comandos."
                        } else {
                            scope.launch {
                                val kind = if (voiceMode) "voice_command" else "chat"
                                api.sendRemoteTask(
                                    targetPcId = targetId,
                                    kind = kind,
                                    title = text.take(64),
                                    prompt = text,
                                    voiceMode = voiceMode
                                ).onSuccess {
                                    voiceStatusError = null
                                    refreshOverview()
                                }.onFailure { err ->
                                    voiceStatusError = err.message ?: "Erro ao enviar comando ao PC."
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
    orbState: OrbVisualState,
    orbStatusText: String,
    messages: List<SharedMessage>,
    pendingConfirmationTask: RemoteTask?,
    isListening: Boolean,
    isSpeaking: Boolean,
    playingMessageId: String?,
    voiceError: String?,
    syncError: String?,
    onOpenConnectTab: () -> Unit,
    onClearVoiceError: () -> Unit,
    onListeningChange: (Boolean) -> Unit,
    onVoiceError: (String) -> Unit,
    onSendPrompt: (text: String, voiceMode: Boolean) -> Unit,
    onConfirmTask: (taskId: String, approved: Boolean) -> Unit,
    onPlayAudio: (dataUrl: String, key: String) -> Unit,
    onStopAudio: () -> Unit,
) {
    val context = LocalContext.current
    var inputText by remember { mutableStateOf("") }
    val listState = rememberLazyListState()

    val recognizer = remember {
        if (SpeechRecognizer.isRecognitionAvailable(context)) {
            SpeechRecognizer.createSpeechRecognizer(context)
        } else null
    }

    DisposableEffect(recognizer) {
        onDispose {
            runCatching { recognizer?.destroy() }
        }
    }

    fun startVoiceCapture() {
        val sr = recognizer ?: run {
            onVoiceError("Reconhecimento de voz não disponível neste aparelho.")
            return
        }
        onClearVoiceError()
        onStopAudio()
        sr.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) = onListeningChange(true)
            override fun onBeginningOfSpeech() = onListeningChange(true)
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() = onListeningChange(false)
            override fun onError(error: Int) {
                onListeningChange(false)
                if (error != SpeechRecognizer.ERROR_NO_MATCH && error != SpeechRecognizer.ERROR_CLIENT) {
                    onVoiceError("Não foi possível captar o áudio (código $error). Tente novamente.")
                }
            }
            override fun onResults(results: Bundle?) {
                onListeningChange(false)
                val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val spoken = matches?.firstOrNull()?.trim().orEmpty()
                if (spoken.isNotBlank()) {
                    onSendPrompt(spoken, true)
                }
            }
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
            putExtra(RecognizerIntent.EXTRA_PROMPT, "Fale com o TROPA AI")
        }
        runCatching { sr.startListening(intent) }.onFailure {
            onListeningChange(false)
            onVoiceError("Erro ao iniciar o microfone.")
        }
    }

    val micPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) startVoiceCapture()
        else onVoiceError("Permissão de microfone negada. Ative nas configurações do Android para falar com o TROPA AI.")
    }

    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) {
            listState.animateScrollToItem(messages.size - 1)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp, vertical = 12.dp)
    ) {
        // Header + animated Orb synced with AI/PC state
        Column(
            modifier = Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    "TROPA AI",
                    color = Color.White,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold
                )
                val badgeColor = when {
                    isPcOnline -> TropaGreen
                    isPaired -> TropaAmber
                    else -> TropaMuted
                }
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(badgeColor.copy(alpha = 0.14f))
                        .border(1.dp, badgeColor.copy(alpha = 0.4f), RoundedCornerShape(999.dp))
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(badgeColor)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        when {
                            isPcOnline -> "PC ONLINE"
                            isPaired -> "PC OFFLINE"
                            else -> "DESCONECTADO"
                        },
                        color = badgeColor,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }

            Spacer(Modifier.height(10.dp))
            TropaOrb(size = 116.dp, state = orbState)
            Spacer(Modifier.height(6.dp))
            Text(
                orbStatusText,
                color = if (orbState == OrbVisualState.OFFLINE) TropaAmber else Color.White,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 0.8.sp
            )
            if (isSpeaking) {
                TextButton(onClick = onStopAudio) {
                    Icon(Icons.Default.Stop, contentDescription = null, tint = TropaRed, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Parar voz", color = TropaRed, fontSize = 12.sp)
                }
            }
        }

        // Honest warning when unpaired or PC offline
        if (!isPaired) {
            Spacer(Modifier.height(8.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(TropaSurface)
                    .border(1.dp, TropaSurfaceBorder, RoundedCornerShape(12.dp))
                    .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    "Conecte seu PC Windows para executar comandos e usar sua IA.",
                    color = TropaMuted,
                    fontSize = 12.sp,
                    modifier = Modifier.weight(1f)
                )
                TextButton(onClick = onOpenConnectTab) {
                    Text("CONECTAR", color = TropaRed, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                }
            }
        } else if (!isPcOnline) {
            Spacer(Modifier.height(8.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color(0xFF451A03).copy(alpha = 0.45f))
                    .border(1.dp, TropaAmber.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
                    .padding(10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Default.Warning, contentDescription = null, tint = TropaAmber, modifier = Modifier.size(16.dp))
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
            Spacer(Modifier.height(8.dp))
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color(0xFF451A03).copy(alpha = 0.55f))
                    .border(1.dp, TropaAmber, RoundedCornerShape(12.dp))
                    .padding(12.dp)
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
            Text(
                voiceError ?: syncError.orEmpty(),
                color = Color(0xFFFCA5A5),
                fontSize = 11.sp,
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(Color(0xFF450A0A).copy(alpha = 0.65f))
                    .padding(horizontal = 10.dp, vertical = 6.dp)
            )
        }

        Spacer(Modifier.height(8.dp))

        // Shared conversation messages synced with PC
        LazyColumn(
            state = listState,
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (messages.isEmpty()) {
                item {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 28.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            "Fale ou digite um comando.\nEx.: “Abrir Spotify no computador” ou “Abrir YouTube em nova aba”.",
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
                            .fillMaxWidth(0.88f)
                            .clip(RoundedCornerShape(14.dp))
                            .background(if (isUser) TropaRed else TropaSurface)
                            .border(
                                1.dp,
                                if (isUser) TropaRed else TropaSurfaceBorder,
                                RoundedCornerShape(14.dp)
                            )
                            .padding(12.dp)
                    ) {
                        Text(
                            text = if (isUser) "Você" else "TROPA AI",
                            color = if (isUser) Color(0xFFFEE2E2) else TropaMuted,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Spacer(Modifier.height(3.dp))
                        Text(msg.text, color = Color.White, fontSize = 14.sp)

                        if (!msg.audioReplyDataUrl.isNullOrBlank()) {
                            Spacer(Modifier.height(6.dp))
                            val isPlayingThis = playingMessageId == msg.id
                            TextButton(
                                onClick = {
                                    if (isPlayingThis) onStopAudio()
                                    else onPlayAudio(msg.audioReplyDataUrl, msg.id)
                                },
                                modifier = Modifier.height(32.dp)
                            ) {
                                Icon(
                                    if (isPlayingThis) Icons.Default.Stop else Icons.Default.VolumeUp,
                                    contentDescription = null,
                                    tint = Color.White,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(Modifier.width(4.dp))
                                Text(
                                    if (isPlayingThis) "Parar áudio" else "Ouvir voz",
                                    color = Color.White,
                                    fontSize = 11.sp
                                )
                            }
                        }
                    }
                }
            }
        }

        Spacer(Modifier.height(8.dp))

        // Composer: text input + Talk (mic) button + Send button
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            IconButton(
                onClick = {
                    if (isListening) {
                        runCatching { recognizer?.stopListening() }
                        onListeningChange(false)
                    } else {
                        val hasPerm = ContextCompat.checkSelfPermission(
                            context,
                            Manifest.permission.RECORD_AUDIO
                        ) == PackageManager.PERMISSION_GRANTED
                        if (hasPerm) startVoiceCapture()
                        else micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    }
                },
                modifier = Modifier
                    .size(48.dp)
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

            OutlinedTextField(
                value = inputText,
                onValueChange = { inputText = it },
                placeholder = { Text("Mensagem ou comando...", color = TropaMuted, fontSize = 13.sp) },
                singleLine = true,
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
                    .size(48.dp)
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
