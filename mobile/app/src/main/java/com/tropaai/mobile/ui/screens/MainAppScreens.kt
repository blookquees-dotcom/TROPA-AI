package com.tropaai.mobile.ui.screens

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.os.Build
import android.provider.Settings
import android.speech.RecognizerIntent
import android.speech.tts.TextToSpeech
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Alarm
import androidx.compose.material.icons.rounded.Chat
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Computer
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Devices
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.Logout
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.Palette
import androidx.compose.material.icons.rounded.PhoneAndroid
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.ScreenshotMonitor
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.TaskAlt
import androidx.compose.material.icons.rounded.VolumeUp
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
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.tropaai.mobile.BuildConfig
import com.tropaai.mobile.alarms.AlarmScheduler
import com.tropaai.mobile.data.DevicesOverview
import com.tropaai.mobile.data.PairedDevice
import com.tropaai.mobile.data.PairingPreview
import com.tropaai.mobile.data.RemoteTask
import com.tropaai.mobile.data.SecureStore
import com.tropaai.mobile.data.TropaAlarm
import com.tropaai.mobile.data.TropaApiClient
import com.tropaai.mobile.ui.components.TropaOrb
import com.tropaai.mobile.ui.theme.TropaAmber
import com.tropaai.mobile.ui.theme.TropaBlack
import com.tropaai.mobile.ui.theme.TropaGreen
import com.tropaai.mobile.ui.theme.TropaMuted
import com.tropaai.mobile.ui.theme.TropaRed
import com.tropaai.mobile.ui.theme.TropaSurface
import com.tropaai.mobile.ui.theme.TropaSurfaceBorder
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

private enum class MobileTab(val label: String, val icon: ImageVector) {
    HOME("Início", Icons.Rounded.Home),
    CHAT("Chat", Icons.Rounded.Chat),
    DEVICES("Dispositivos", Icons.Rounded.Devices),
    TASKS("Tarefas", Icons.Rounded.TaskAlt),
    SETTINGS("Config.", Icons.Rounded.Settings),
}

@Composable
private fun tropaFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = TropaRed,
    unfocusedBorderColor = TropaSurfaceBorder,
    focusedTextColor = Color.White,
    unfocusedTextColor = Color.White,
    focusedLabelColor = TropaRed,
    unfocusedLabelColor = TropaMuted,
    cursorColor = TropaRed,
)

private fun loadLocalAlarms(context: Context): List<TropaAlarm> {
    val raw = context.getSharedPreferences("tropa_local_alarms", Context.MODE_PRIVATE)
        .getString("items", "[]") ?: "[]"
    return runCatching {
        val arr = JSONArray(raw)
        (0 until arr.length()).map { i ->
            val obj = arr.getJSONObject(i)
            TropaAlarm(
                id = obj.getString("id"),
                label = obj.optString("label", "Alarme local"),
                dateIso = obj.optString("dateIso", ""),
                timeHm = obj.optString("timeHm", "08:00"),
                repeat = obj.optString("repeat", "once"),
                enabled = obj.optBoolean("enabled", true),
                isPhoneLocal = true,
            )
        }
    }.getOrDefault(emptyList())
}

private fun saveLocalAlarms(context: Context, list: List<TropaAlarm>) {
    val arr = JSONArray()
    list.forEach { a ->
        arr.put(
            JSONObject()
                .put("id", a.id)
                .put("label", a.label)
                .put("dateIso", a.dateIso)
                .put("timeHm", a.timeHm)
                .put("repeat", a.repeat)
                .put("enabled", a.enabled)
        )
    }
    context.getSharedPreferences("tropa_local_alarms", Context.MODE_PRIVATE)
        .edit()
        .putString("items", arr.toString())
        .apply()
}

private fun decodeDataUrlBitmap(dataUrl: String?): android.graphics.Bitmap? {
    if (dataUrl.isNullOrBlank()) return null
    return runCatching {
        val base64 = dataUrl.substringAfter("base64,", "")
        if (base64.isBlank()) return null
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }.getOrNull()
}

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

    var currentTab by remember { mutableStateOf(MobileTab.HOME) }
    var overview by remember { mutableStateOf(DevicesOverview(emptyList(), emptyList(), emptyList())) }
    var loadingOverview by remember { mutableStateOf(false) }
    var globalFeedback by remember { mutableStateOf<String?>(null) }
    var triggerVoiceOnChat by remember { mutableIntStateOf(0) }
    var localAlarms by remember { mutableStateOf(loadLocalAlarms(context)) }

    // Android TTS for speaking remote task results
    var ttsReady by remember { mutableStateOf(false) }
    var isSpeaking by remember { mutableStateOf(false) }
    val tts = remember {
        var instance: TextToSpeech? = null
        instance = TextToSpeech(context) { status ->
            if (status == TextToSpeech.SUCCESS) {
                instance?.language = Locale("pt", "BR")
                ttsReady = true
            }
        }
        instance
    }

    DisposableEffect(Unit) {
        onDispose {
            tts.stop()
            tts.shutdown()
        }
    }

    fun speakText(text: String) {
        if (!ttsReady) return
        isSpeaking = true
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "tropa_tts")
    }

    fun stopSpeaking() {
        tts.stop()
        isSpeaking = false
    }

    fun refreshOverview() {
        scope.launch {
            loadingOverview = true
            api.fetchOverview(accountId)
                .onSuccess {
                    overview = it
                    globalFeedback = null
                }
                .onFailure {
                    globalFeedback = it.localizedMessage ?: "Sem conexão com o servidor."
                }
            loadingOverview = false
        }
    }

    LaunchedEffect(accountId) {
        refreshOverview()
    }

    val pairedPc = remember(overview, store.pairedPcId) {
        overview.devices.firstOrNull { it.id == store.pairedPcId && it.role == "desktop_host" }
            ?: overview.devices.firstOrNull { it.role == "desktop_host" }
    }

    Scaffold(
        containerColor = TropaBlack,
        bottomBar = {
            NavigationBar(containerColor = TropaSurface, tonalElevation = 0.dp) {
                MobileTab.entries.forEach { tab ->
                    NavigationBarItem(
                        selected = currentTab == tab,
                        onClick = { currentTab = tab },
                        icon = { Icon(tab.icon, contentDescription = tab.label) },
                        label = { Text(tab.label, fontSize = 10.sp) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = Color.White,
                            selectedTextColor = TropaRed,
                            indicatorColor = TropaRed.copy(alpha = 0.25f),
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
                MobileTab.HOME -> HomeTab(
                    email = email,
                    pairedPc = pairedPc,
                    tasks = overview.tasks,
                    pcAlarmsCount = overview.pcAlarms.size,
                    localAlarmsCount = localAlarms.size,
                    loading = loadingOverview,
                    feedback = globalFeedback,
                    onRefresh = { refreshOverview() },
                    onQuickVoice = {
                        currentTab = MobileTab.CHAT
                        triggerVoiceOnChat++
                    },
                    onOpenDevices = { currentTab = MobileTab.DEVICES },
                    onOpenTasks = { currentTab = MobileTab.TASKS },
                )

                MobileTab.CHAT -> ChatTab(
                    pairedPc = pairedPc,
                    store = store,
                    api = api,
                    tasks = overview.tasks,
                    triggerVoiceCounter = triggerVoiceOnChat,
                    isSpeaking = isSpeaking,
                    onSpeak = ::speakText,
                    onStopSpeak = ::stopSpeaking,
                    onTaskSent = { refreshOverview() },
                    onOpenDevices = { currentTab = MobileTab.DEVICES },
                )

                MobileTab.DEVICES -> DevicesTab(
                    accountId = accountId,
                    store = store,
                    api = api,
                    devices = overview.devices,
                    tasks = overview.tasks,
                    pairedPc = pairedPc,
                    loading = loadingOverview,
                    onRefresh = { refreshOverview() },
                )

                MobileTab.TASKS -> TasksAndAlarmsTab(
                    accountId = accountId,
                    pairedPc = pairedPc,
                    api = api,
                    tasks = overview.tasks,
                    pcAlarms = overview.pcAlarms,
                    localAlarms = localAlarms,
                    onRefresh = { refreshOverview() },
                    onLocalAlarmsChange = { updated ->
                        localAlarms = updated
                        saveLocalAlarms(context, updated)
                    },
                )

                MobileTab.SETTINGS -> SettingsTab(
                    accountId = accountId,
                    email = email,
                    store = store,
                    api = api,
                    pairedPc = pairedPc,
                    onOpenDevices = { currentTab = MobileTab.DEVICES },
                    onRefresh = { refreshOverview() },
                    onLogout = onLogout,
                )
            }
        }
    }
}

@Composable
private fun ScreenHeader(title: String, subtitle: String, onRefresh: (() -> Unit)? = null, loading: Boolean = false) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = Color.White, fontSize = 21.sp, fontWeight = FontWeight.Black)
            Text(subtitle, color = TropaMuted, fontSize = 12.sp)
        }
        if (onRefresh != null) {
            IconButton(onClick = onRefresh, enabled = !loading) {
                if (loading) {
                    CircularProgressIndicator(color = TropaRed, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                } else {
                    Icon(Icons.Rounded.Refresh, contentDescription = "Atualizar", tint = TropaMuted)
                }
            }
        }
    }
}

@Composable
private fun SectionCard(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Surface(
        color = TropaSurface,
        border = BorderStroke(1.dp, TropaSurfaceBorder),
        shape = RoundedCornerShape(16.dp),
        modifier = modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            content()
        }
    }
}

@Composable
private fun HomeTab(
    email: String,
    pairedPc: PairedDevice?,
    tasks: List<RemoteTask>,
    pcAlarmsCount: Int,
    localAlarmsCount: Int,
    loading: Boolean,
    feedback: String?,
    onRefresh: () -> Unit,
    onQuickVoice: () -> Unit,
    onOpenDevices: () -> Unit,
    onOpenTasks: () -> Unit,
) {
    val displayName = email.substringBefore("@").replaceFirstChar { it.uppercase() }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ScreenHeader(
                title = "Olá, $displayName",
                subtitle = "TROPA AI Mobile • Conectado ao seu ecossistema",
                onRefresh = onRefresh,
                loading = loading
            )
        }

        if (feedback != null) {
            item {
                Text(
                    feedback,
                    color = TropaAmber,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(horizontal = 16.dp)
                )
            }
        }

        item {
            Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                TropaOrb(size = 112.dp, active = pairedPc?.status == "online")
            }
        }

        item {
            SectionCard(modifier = Modifier.padding(horizontal = 16.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Icon(
                            Icons.Rounded.Computer,
                            contentDescription = null,
                            tint = if (pairedPc?.status == "online") TropaGreen else TropaMuted
                        )
                        Column {
                            Text(
                                pairedPc?.name ?: "Nenhum PC conectado",
                                color = Color.White,
                                fontWeight = FontWeight.Bold,
                                fontSize = 14.sp
                            )
                            Text(
                                if (pairedPc != null) {
                                    "${pairedPc.osLabel.ifBlank { "Windows" }} • ${if (pairedPc.status == "online") "Online" else "Offline"} • ${pairedPc.executionState}"
                                } else {
                                    "Toque para parear com um código de 8 dígitos"
                                },
                                color = TropaMuted,
                                fontSize = 11.sp
                            )
                        }
                    }
                    TextButton(onClick = onOpenDevices) {
                        Text(if (pairedPc != null) "Gerenciar" else "Conectar", color = TropaRed, fontSize = 12.sp)
                    }
                }
            }
        }

        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Button(
                    onClick = onQuickVoice,
                    colors = ButtonDefaults.buttonColors(containerColor = TropaRed),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .weight(1f)
                        .height(54.dp)
                ) {
                    Icon(Icons.Rounded.Mic, contentDescription = null)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Comando por voz", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
                OutlinedButton(
                    onClick = onOpenTasks,
                    border = BorderStroke(1.dp, TropaSurfaceBorder),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .weight(1f)
                        .height(54.dp)
                ) {
                    Icon(Icons.Rounded.Alarm, contentDescription = null, tint = Color.White)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        "Alarmes (${pcAlarmsCount + localAlarmsCount})",
                        color = Color.White,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }

        item {
            Text(
                "Últimas tarefas remotas",
                color = Color.White,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
            )
        }

        if (tasks.isEmpty()) {
            item {
                SectionCard(modifier = Modifier.padding(horizontal = 16.dp)) {
                    Text(
                        "Nenhuma tarefa enviada ainda. Use o Chat ou o microfone para enviar comandos ao seu PC.",
                        color = TropaMuted,
                        fontSize = 12.sp
                    )
                }
            }
        } else {
            items(tasks.take(4), key = { it.id }) { task ->
                TaskRowCard(task = task, modifier = Modifier.padding(horizontal = 16.dp))
            }
        }
    }
}

@Composable
private fun ChatTab(
    pairedPc: PairedDevice?,
    store: SecureStore,
    api: TropaApiClient,
    tasks: List<RemoteTask>,
    triggerVoiceCounter: Int,
    isSpeaking: Boolean,
    onSpeak: (String) -> Unit,
    onStopSpeak: () -> Unit,
    onTaskSent: () -> Unit,
    onOpenDevices: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var input by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var statusMsg by remember { mutableStateOf<String?>(null) }

    val voiceLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val matches = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
            val transcript = matches?.firstOrNull().orEmpty()
            if (transcript.isNotBlank()) {
                input = transcript
                statusMsg = "Transcrição pronta — revise ou envie para o PC."
            }
        }
    }

    fun launchSpeechRecognizer() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
            putExtra(RecognizerIntent.EXTRA_PROMPT, "Fale seu comando para a TROPA AI")
        }
        runCatching { voiceLauncher.launch(intent) }
            .onFailure { statusMsg = "Reconhecimento de voz indisponível neste aparelho." }
    }

    val micPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) launchSpeechRecognizer()
        else statusMsg = "Permissão de microfone negada. Digite seu comando abaixo."
    }

    fun startVoiceInput() {
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        if (granted) launchSpeechRecognizer()
        else micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
    }

    LaunchedEffect(triggerVoiceCounter) {
        if (triggerVoiceCounter > 0) startVoiceInput()
    }

    fun sendCommand() {
        val text = input.trim()
        val pcId = pairedPc?.id ?: store.pairedPcId
        if (text.isBlank()) return
        if (pcId.isNullOrBlank()) {
            statusMsg = "Pareie um computador em Dispositivos antes de enviar comandos."
            return
        }
        sending = true
        statusMsg = null
        scope.launch {
            api.sendRemoteTask(
                targetPcId = pcId,
                kind = "chat",
                title = text.take(48),
                prompt = text
            ).onSuccess {
                input = ""
                statusMsg = "Comando enviado para ${pairedPc?.name ?: "seu PC"}."
                onTaskSent()
            }.onFailure {
                statusMsg = it.localizedMessage ?: "Erro ao enviar comando."
            }
            sending = false
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        ScreenHeader(
            title = "Chat & Voz",
            subtitle = if (pairedPc != null) "Enviando comandos para ${pairedPc.name}" else "Nenhum PC conectado"
        )

        if (pairedPc == null) {
            SectionCard(modifier = Modifier.padding(horizontal = 16.dp)) {
                Text("Conecte um computador Windows para executar comandos remotos.", color = TropaMuted, fontSize = 12.sp)
                Spacer(modifier = Modifier.height(8.dp))
                Button(
                    onClick = onOpenDevices,
                    colors = ButtonDefaults.buttonColors(containerColor = TropaRed),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text("Ir para Dispositivos", fontSize = 12.sp)
                }
            }
        }

        LazyColumn(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            items(tasks, key = { it.id }) { task ->
                Surface(
                    color = TropaSurface,
                    border = BorderStroke(1.dp, TropaSurfaceBorder),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(task.prompt.ifBlank { task.title }, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        Text("Status: ${task.status}", color = TropaMuted, fontSize = 11.sp)
                        if (!task.resultSummary.isNullOrBlank()) {
                            HorizontalDivider(color = TropaSurfaceBorder)
                            Text(task.resultSummary, color = Color(0xFFE4E4E7), fontSize = 12.sp)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                TextButton(onClick = { onSpeak(task.resultSummary) }) {
                                    Icon(Icons.Rounded.VolumeUp, contentDescription = null, modifier = Modifier.size(16.dp), tint = TropaRed)
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text("Ouvir", color = TropaRed, fontSize = 11.sp)
                                }
                                if (isSpeaking) {
                                    TextButton(onClick = onStopSpeak) {
                                        Icon(Icons.Rounded.Stop, contentDescription = null, modifier = Modifier.size(16.dp), tint = TropaMuted)
                                        Spacer(modifier = Modifier.width(4.dp))
                                        Text("Parar", color = TropaMuted, fontSize = 11.sp)
                                    }
                                }
                            }
                        }
                        if (!task.errorMessage.isNullOrBlank()) {
                            Text(task.errorMessage, color = Color(0xFFFDA4AF), fontSize = 11.sp)
                        }
                    }
                }
            }
        }

        if (statusMsg != null) {
            Text(
                statusMsg!!,
                color = TropaAmber,
                fontSize = 11.sp,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
            )
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(TropaSurface)
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            IconButton(
                onClick = { startVoiceInput() },
                modifier = Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .background(TropaRed.copy(alpha = 0.2f))
            ) {
                Icon(Icons.Rounded.Mic, contentDescription = "Falar", tint = TropaRed)
            }
            OutlinedTextField(
                value = input,
                onValueChange = { input = it },
                placeholder = { Text("Comando para o PC...", color = TropaMuted, fontSize = 13.sp) },
                singleLine = true,
                colors = tropaFieldColors(),
                modifier = Modifier.weight(1f)
            )
            IconButton(
                onClick = { sendCommand() },
                enabled = !sending && input.isNotBlank(),
                modifier = Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .background(TropaRed)
            ) {
                if (sending) {
                    CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                } else {
                    Icon(Icons.Rounded.Send, contentDescription = "Enviar", tint = Color.White)
                }
            }
        }
    }
}

@Composable
private fun DevicesTab(
    accountId: String,
    store: SecureStore,
    api: TropaApiClient,
    devices: List<PairedDevice>,
    tasks: List<RemoteTask>,
    pairedPc: PairedDevice?,
    loading: Boolean,
    onRefresh: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var pairingCode by remember { mutableStateOf("") }
    var pairingBusy by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf<PairingPreview?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var screenBusy by remember { mutableStateOf(false) }

    // Poll until PC confirms/rejects pairing
    LaunchedEffect(preview) {
        val p = preview ?: return@LaunchedEffect
        var attempts = 0
        while (attempts < 40) {
            delay(2500)
            attempts++
            val res = api.claimPairing(p.pairingId, p.candidateId).getOrNull()
            when (res) {
                "confirmed" -> {
                    preview = null
                    pairingCode = ""
                    message = "Computador ${p.pcName} pareado com sucesso!"
                    onRefresh()
                    return@LaunchedEffect
                }
                "rejected" -> {
                    preview = null
                    message = "Pareamento recusado no computador."
                    return@LaunchedEffect
                }
                "expired" -> {
                    preview = null
                    message = "Código expirado. Gere um novo código no Desktop."
                    return@LaunchedEffect
                }
            }
        }
    }

    val latestScreenTask = remember(tasks) {
        tasks.firstOrNull { it.kind == "capture_screen" && !it.screenshotDataUrl.isNullOrBlank() }
    }
    val screenBitmap = remember(latestScreenTask?.screenshotDataUrl) {
        decodeDataUrlBitmap(latestScreenTask?.screenshotDataUrl)
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ScreenHeader(
                title = "Dispositivos",
                subtitle = "Pareamento seguro e captura sob demanda",
                onRefresh = onRefresh,
                loading = loading
            )
        }

        item {
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Rounded.Link, contentDescription = null, tint = TropaRed, modifier = Modifier.size(18.dp))
                    Text("Conectar meu computador", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                }
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    "No TROPA AI Desktop, abra Configurações → Dispositivos conectados e gere o código de 8 dígitos.",
                    color = TropaMuted,
                    fontSize = 12.sp
                )
                Spacer(modifier = Modifier.height(10.dp))
                OutlinedTextField(
                    value = pairingCode,
                    onValueChange = { if (it.length <= 8) pairingCode = it.filter(Char::isDigit) },
                    label = { Text("Código de 8 dígitos") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    colors = tropaFieldColors(),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(modifier = Modifier.height(10.dp))
                Button(
                    onClick = {
                        pairingBusy = true
                        message = null
                        scope.launch {
                            api.redeemPairingCode(pairingCode)
                                .onSuccess {
                                    preview = it
                                    message = "Aguardando confirmação explícita no PC '${it.pcName}'..."
                                }
                                .onFailure {
                                    message = it.localizedMessage ?: "Código inválido ou expirado."
                                }
                            pairingBusy = false
                        }
                    },
                    enabled = pairingCode.length == 8 && !pairingBusy,
                    colors = ButtonDefaults.buttonColors(containerColor = TropaRed),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (pairingBusy) {
                        CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
                    } else {
                        Text("Solicitar pareamento", fontWeight = FontWeight.Bold)
                    }
                }

                if (preview != null) {
                    Spacer(modifier = Modifier.height(10.dp))
                    Surface(
                        color = Color(0xFF1F0A0A),
                        border = BorderStroke(1.dp, TropaRed.copy(alpha = 0.5f)),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(10.dp)) {
                            Text("Aguardando aprovação em: ${preview!!.pcName}", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            Text("${preview!!.pcOsLabel} • ID: ${preview!!.pcDeviceId.take(12)}", color = TropaMuted, fontSize = 11.sp)
                        }
                    }
                }
            }
        }

        if (message != null) {
            item {
                Text(message!!, color = TropaAmber, fontSize = 12.sp)
            }
        }

        item {
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Rounded.ScreenshotMonitor, contentDescription = null, tint = TropaRed, modifier = Modifier.size(18.dp))
                    Text("Tela remota sob demanda", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                }
                Spacer(modifier = Modifier.height(6.dp))
                val allowed = pairedPc?.allowRemoteScreen == true
                Text(
                    if (allowed) {
                        "Permitida pelo PC '${pairedPc?.name}'. A captura só acontece quando você tocar abaixo."
                    } else {
                        "Bloqueada no PC. Ative 'Permitir captura remota' nas configurações do TROPA Desktop."
                    },
                    color = TropaMuted,
                    fontSize = 12.sp
                )
                Spacer(modifier = Modifier.height(10.dp))
                Button(
                    onClick = {
                        val pcId = pairedPc?.id ?: return@Button
                        screenBusy = true
                        scope.launch {
                            api.sendRemoteTask(pcId, "capture_screen", "Captura remota sob demanda", "Capturar tela atual do PC")
                                .onSuccess {
                                    message = "Solicitação enviada. Atualize em instantes para ver a imagem."
                                    onRefresh()
                                }
                                .onFailure { message = it.localizedMessage ?: "Captura bloqueada pelo PC." }
                            screenBusy = false
                        }
                    },
                    enabled = allowed && !screenBusy,
                    colors = ButtonDefaults.buttonColors(containerColor = TropaRed),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(if (screenBusy) "Solicitando..." else "Capturar tela agora")
                }

                if (screenBitmap != null) {
                    Spacer(modifier = Modifier.height(10.dp))
                    Image(
                        bitmap = screenBitmap.asImageBitmap(),
                        contentDescription = "Captura remota do PC",
                        contentScale = ContentScale.FillWidth,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                    )
                }
            }
        }

        item {
            Text("Meus dispositivos (${devices.size})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        }

        items(devices, key = { it.id }) { dev ->
            SectionCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(dev.name, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                        Text(
                            "${dev.osLabel.ifBlank { dev.role }} • ${if (dev.status == "online") "Online" else "Offline"} • Tela: ${if (dev.allowRemoteScreen) "Permitida" else "Bloqueada"}",
                            color = TropaMuted,
                            fontSize = 11.sp
                        )
                    }
                    TextButton(onClick = {
                        scope.launch {
                            api.revokeDevice(accountId, dev.id)
                                .onSuccess {
                                    message = "Dispositivo '${dev.name}' revogado."
                                    onRefresh()
                                }
                                .onFailure { message = it.localizedMessage }
                        }
                    }) {
                        Text("Revogar", color = Color(0xFFFDA4AF), fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun TasksAndAlarmsTab(
    accountId: String,
    pairedPc: PairedDevice?,
    api: TropaApiClient,
    tasks: List<RemoteTask>,
    pcAlarms: List<TropaAlarm>,
    localAlarms: List<TropaAlarm>,
    onRefresh: () -> Unit,
    onLocalAlarmsChange: (List<TropaAlarm>) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var showLocalForm by remember { mutableStateOf(false) }
    var alarmLabel by remember { mutableStateOf("") }
    var alarmTime by remember { mutableStateOf("08:00") }
    var feedback by remember { mutableStateOf<String?>(null) }

    val todayIso = remember { SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date()) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ScreenHeader("Tarefas & Alarmes", "Fila real sem porcentagens fictícias", onRefresh = onRefresh)
        }

        if (feedback != null) {
            item { Text(feedback!!, color = TropaAmber, fontSize = 12.sp) }
        }

        item {
            Text("Tarefas recentes (${tasks.size})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        }

        if (tasks.isEmpty()) {
            item {
                SectionCard {
                    Text("Nenhuma tarefa registrada.", color = TropaMuted, fontSize = 12.sp)
                }
            }
        } else {
            items(tasks, key = { it.id }) { task -> TaskRowCard(task) }
        }

        item {
            HorizontalDivider(color = TropaSurfaceBorder, modifier = Modifier.padding(vertical = 4.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Icons.Rounded.PhoneAndroid, contentDescription = null, tint = TropaRed, modifier = Modifier.size(18.dp))
                    Text("Alarmes locais do Celular (${localAlarms.size})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                }
                TextButton(onClick = { showLocalForm = !showLocalForm }) {
                    Text(if (showLocalForm) "Fechar" else "+ Novo", color = TropaRed, fontSize = 12.sp)
                }
            }
        }

        if (showLocalForm) {
            item {
                SectionCard {
                    OutlinedTextField(
                        value = alarmLabel,
                        onValueChange = { alarmLabel = it },
                        label = { Text("Título do alarme") },
                        singleLine = true,
                        colors = tropaFieldColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedTextField(
                        value = alarmTime,
                        onValueChange = { if (it.length <= 5) alarmTime = it },
                        label = { Text("Horário (HH:mm)") },
                        singleLine = true,
                        colors = tropaFieldColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        Button(
                            onClick = {
                                val parts = alarmTime.split(":")
                                val h = parts.getOrNull(0)?.toIntOrNull()?.coerceIn(0, 23) ?: 8
                                val m = parts.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59) ?: 0
                                val cal = Calendar.getInstance().apply {
                                    set(Calendar.HOUR_OF_DAY, h)
                                    set(Calendar.MINUTE, m)
                                    set(Calendar.SECOND, 0)
                                    if (timeInMillis <= System.currentTimeMillis()) add(Calendar.DAY_OF_YEAR, 1)
                                }
                                val idNum = (System.currentTimeMillis() % 1_000_000).toInt()
                                val label = alarmLabel.trim().ifBlank { "Alarme TROPA" }
                                val scheduled = AlarmScheduler.scheduleLocalAlarm(context, idNum, cal.timeInMillis, label)
                                if (scheduled) {
                                    val entry = TropaAlarm(idNum.toString(), label, todayIso, String.format(Locale.US, "%02d:%02d", h, m), "once", true, true)
                                    onLocalAlarmsChange(listOf(entry) + localAlarms)
                                    alarmLabel = ""
                                    showLocalForm = false
                                    feedback = "Alarme local agendado no Android."
                                } else {
                                    feedback = "Permissão de alarme exato bloqueada nas configurações do Android."
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = TropaRed),
                            modifier = Modifier.weight(1f)
                        ) { Text("Salvar no Celular", fontSize = 11.sp) }

                        OutlinedButton(
                            onClick = {
                                val pcId = pairedPc?.id ?: return@OutlinedButton
                                scope.launch {
                                    api.createPcAlarm(accountId, pcId, alarmLabel.trim().ifBlank { "Alarme PC" }, todayIso, alarmTime, "once")
                                        .onSuccess {
                                            feedback = "Alarme salvo no PC (depende do computador ligado)."
                                            showLocalForm = false
                                            onRefresh()
                                        }
                                        .onFailure { feedback = it.localizedMessage }
                                }
                            },
                            enabled = pairedPc != null,
                            border = BorderStroke(1.dp, TropaSurfaceBorder),
                            modifier = Modifier.weight(1f)
                        ) { Text("Salvar no PC", color = Color.White, fontSize = 11.sp) }
                    }
                }
            }
        }

        items(localAlarms, key = { "local_${it.id}" }) { alarm ->
            SectionCard {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column {
                        Text("${alarm.timeHm} • ${alarm.label}", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        Text("Alarme local (AlarmManager)", color = TropaMuted, fontSize = 11.sp)
                    }
                    IconButton(onClick = {
                        alarm.id.toIntOrNull()?.let { AlarmScheduler.cancelLocalAlarm(context, it) }
                        onLocalAlarmsChange(localAlarms.filterNot { it.id == alarm.id })
                    }) {
                        Icon(Icons.Rounded.Delete, contentDescription = "Remover", tint = TropaMuted, modifier = Modifier.size(18.dp))
                    }
                }
            }
        }

        item {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(Icons.Rounded.Computer, contentDescription = null, tint = TropaAmber, modifier = Modifier.size(18.dp))
                Text("Alarmes do PC (${pcAlarms.size})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
            }
            Text(
                "Alarmes do PC exigem o computador ligado e o TROPA Desktop aberto.",
                color = TropaMuted,
                fontSize = 11.sp
            )
        }

        items(pcAlarms, key = { "pc_${it.id}" }) { alarm ->
            SectionCard {
                Text("${alarm.timeHm} • ${alarm.label}", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                Text("${alarm.dateIso} • ${alarm.repeat} • ${if (alarm.enabled) "Ativo" else "Pausado"}", color = TropaMuted, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun TaskRowCard(task: RemoteTask, modifier: Modifier = Modifier) {
    SectionCard(modifier = modifier) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text(task.title, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            val statusColor = when (task.status) {
                "completed" -> TropaGreen
                "failed" -> Color(0xFFFDA4AF)
                "running" -> TropaAmber
                else -> TropaMuted
            }
            Text(task.status, color = statusColor, fontSize = 11.sp, fontWeight = FontWeight.Bold)
        }
        if (task.progressPct != null) {
            Text("Progresso informado pelo PC: ${task.progressPct}%", color = TropaMuted, fontSize = 11.sp)
        }
        if (!task.resultSummary.isNullOrBlank()) {
            Text(task.resultSummary, color = Color(0xFFD4D4D8), fontSize = 11.sp, modifier = Modifier.padding(top = 4.dp))
        }
        if (!task.errorMessage.isNullOrBlank()) {
            Text(task.errorMessage, color = Color(0xFFFDA4AF), fontSize = 11.sp, modifier = Modifier.padding(top = 4.dp))
        }
    }
}

@Composable
private fun SettingsTab(
    accountId: String,
    email: String,
    store: SecureStore,
    api: TropaApiClient,
    pairedPc: PairedDevice?,
    onOpenDevices: () -> Unit,
    onRefresh: () -> Unit,
    onLogout: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var showTermsDialog by remember { mutableStateOf(false) }
    var showPermissionsDialog by remember { mutableStateOf(false) }
    var notifStatus by remember {
        mutableStateOf(
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            } else true
        )
    }

    val notifLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted -> notifStatus = granted }

    if (showTermsDialog) {
        AlertDialog(
            onDismissRequest = { showTermsDialog = false },
            containerColor = TropaSurface,
            title = { Text("Termos & Privacidade", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "Versão aceita: ${store.acceptedTermsVersion ?: BuildConfig.TROPA_TERMS_VERSION}\n\n" +
                        "Conta: $email\n" +
                        "Tokens armazenados com criptografia Android Keystore (AES-256-GCM).\n" +
                        "Nenhuma permissão de contatos, SMS ou localização é utilizada.",
                    color = TropaMuted,
                    fontSize = 12.sp
                )
            },
            confirmButton = {
                TextButton(onClick = { showTermsDialog = false }) {
                    Text("Fechar", color = TropaRed)
                }
            }
        )
    }

    if (showPermissionsDialog) {
        AlertDialog(
            onDismissRequest = { showPermissionsDialog = false },
            containerColor = TropaSurface,
            title = { Text("Permissões do Android", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "• INTERNET: comunicação HTTPS segura.\n" +
                        "• RECORD_AUDIO: comandos por voz no Chat.\n" +
                        "• POST_NOTIFICATIONS: alertas de tarefas e alarmes.\n" +
                        "• SCHEDULE_EXACT_ALARM: alarmes locais precisos.\n" +
                        "• RECEIVE_BOOT_COMPLETED & VIBRATE: suporte a alarmes locais.\n\n" +
                        "Nenhuma permissão sensível (contatos, SMS, câmera ou localização) é solicitada.",
                    color = TropaMuted,
                    fontSize = 12.sp
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    showPermissionsDialog = false
                    runCatching {
                        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                            data = android.net.Uri.parse("package:${context.packageName}")
                        })
                    }
                }) { Text("Abrir ajustes", color = TropaRed) }
            },
            dismissButton = {
                TextButton(onClick = { showPermissionsDialog = false }) { Text("Fechar", color = TropaMuted) }
            }
        )
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            ScreenHeader("Configurações", "TROPA AI Mobile v${BuildConfig.VERSION_NAME}")
        }

        item {
            SectionCard {
                Text("Conta", color = TropaRed, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Spacer(modifier = Modifier.height(4.dp))
                Text(email, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                Text("ID: ${accountId.take(18)}...", color = TropaMuted, fontSize = 11.sp)
            }
        }

        item {
            SettingsRow(
                icon = Icons.Rounded.Devices,
                title = "Dispositivos conectados",
                subtitle = pairedPc?.name ?: "Nenhum PC pareado",
                onClick = onOpenDevices
            )
        }
        item {
            SettingsRow(
                icon = Icons.Rounded.Notifications,
                title = "Notificações",
                subtitle = if (notifStatus) "Permitidas" else "Toque para ativar alertas",
                onClick = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !notifStatus) {
                        notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }
                }
            )
        }
        item {
            SettingsRow(
                icon = Icons.Rounded.Palette,
                title = "Aparência",
                subtitle = "Preto e Vermelho TROPA (padrão oficial)",
                onClick = {}
            )
        }
        item {
            SettingsRow(
                icon = Icons.Rounded.Security,
                title = "Privacidade e Permissões",
                subtitle = "Explicação transparente das permissões",
                onClick = { showPermissionsDialog = true }
            )
        }
        item {
            SettingsRow(
                icon = Icons.Rounded.CheckCircle,
                title = "Termos de Uso e Política",
                subtitle = "Versão ${store.acceptedTermsVersion ?: BuildConfig.TROPA_TERMS_VERSION}",
                onClick = { showTermsDialog = true }
            )
        }

        if (pairedPc != null) {
            item {
                OutlinedButton(
                    onClick = {
                        scope.launch {
                            api.revokeDevice(accountId, store.deviceId ?: pairedPc.id)
                            store.clearPairing()
                            onRefresh()
                        }
                    },
                    border = BorderStroke(1.dp, TropaSurfaceBorder),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Desconectar pareamento deste celular", color = Color(0xFFFDA4AF), fontSize = 12.sp)
                }
            }
        }

        item {
            Button(
                onClick = onLogout,
                colors = ButtonDefaults.buttonColors(containerColor = TropaRed),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp)
            ) {
                Icon(Icons.Rounded.Logout, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text("Sair da conta", fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun SettingsRow(icon: ImageVector, title: String, subtitle: String, onClick: () -> Unit) {
    Surface(
        color = TropaSurface,
        border = BorderStroke(1.dp, TropaSurfaceBorder),
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
    ) {
        Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Icon(icon, contentDescription = null, tint = TropaRed, modifier = Modifier.size(20.dp))
            Column {
                Text(title, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                Text(subtitle, color = TropaMuted, fontSize = 11.sp)
            }
        }
    }
}
