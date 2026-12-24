package com.tropaai.mobile.data

import android.os.Build
import com.tropaai.mobile.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext

class TropaApiClient(private val store: SecureStore) {
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val baseUrl = BuildConfig.TROPA_API_BASE_URL.trimEnd('/')

    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    private val streamClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS) // SSE long-lived stream
        .build()

    private fun authHeader(builder: Request.Builder): Request.Builder {
        val tok = store.accessToken
        if (!tok.isNullOrBlank()) {
            builder.header("Authorization", "Bearer $tok")
        }
        return builder
    }

    private fun optNullableString(obj: JSONObject, key: String): String? {
        if (!obj.has(key) || obj.isNull(key)) return null
        return obj.optString(key, "").trim().ifBlank { null }
    }

    suspend fun acceptTerms(accountId: String, email: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject()
                .put("accountId", accountId)
                .put("email", email)
                .put("platform", "android")
                .put("appVersion", BuildConfig.VERSION_NAME)
            val req = Request.Builder()
                .url("$baseUrl/api/terms/accept")
                .post(payload.toString().toRequestBody(jsonMedia))
                .build()
            client.newCall(req).execute().use { res ->
                val rawBody = res.body?.string().orEmpty()
                val parsed = runCatching { JSONObject(rawBody.ifBlank { "{}" }) }.getOrNull()
                if (!res.isSuccessful || parsed?.optBoolean("ok", true) == false) {
                    val serverErr = parsed?.optString("error", "")?.takeIf { it.isNotBlank() }
                    error(serverErr ?: "Falha ao registrar aceite dos Termos (HTTP ${res.code}).")
                }
                store.acceptedTermsVersion = BuildConfig.TROPA_TERMS_VERSION
            }
        }
    }

    suspend fun redeemPairingCode(
        code: String,
        telemetry: PhoneTelemetrySnapshot? = null,
    ): Result<PairingPreview> = withContext(Dispatchers.IO) {
        runCatching {
            val cleanCode = normalizePairingCode(code)
            if (!isValidSixDigitPairingCode(cleanCode)) {
                error("Digite o código de 6 dígitos exibido no computador.")
            }
            val defaultName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifBlank { "Celular Android" }
            val payload = JSONObject()
                .put("code", cleanCode)
                .put("deviceName", telemetry?.deviceName ?: defaultName)
                .put("osLabel", telemetry?.osLabel ?: "Android ${Build.VERSION.RELEASE}")
            if (!telemetry?.manufacturer.isNullOrBlank()) {
                payload.put("manufacturer", telemetry?.manufacturer)
            }
            if (!telemetry?.model.isNullOrBlank()) {
                payload.put("model", telemetry?.model)
            }
            val req = Request.Builder()
                .url("$baseUrl/api/devices/pairing/redeem")
                .post(payload.toString().toRequestBody(jsonMedia))
                .build()
            client.newCall(req).execute().use { res ->
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                if (!res.isSuccessful || !body.optBoolean("ok")) {
                    error(body.optString("error", "Código inválido ou expirado."))
                }
                PairingPreview(
                    pairingId = body.getString("pairingId"),
                    candidateId = body.getString("candidateId"),
                    pcDeviceId = body.getString("pcDeviceId"),
                    pcName = body.optString("pcName", "Computador Windows"),
                    pcOsLabel = body.optString("pcOsLabel", "Windows"),
                    pcManufacturer = optNullableString(body, "pcManufacturer"),
                    pcModel = optNullableString(body, "pcModel"),
                )
            }
        }
    }

    suspend fun claimPairing(pairingId: String, candidateId: String): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject().put("candidateId", candidateId)
            val req = Request.Builder()
                .url("$baseUrl/api/devices/pairing/$pairingId/claim")
                .post(payload.toString().toRequestBody(jsonMedia))
                .build()
            client.newCall(req).execute().use { res ->
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                val status = body.optString("status", "pending")
                if (status == "confirmed") {
                    val tokens = body.getJSONObject("tokens")
                    store.accessToken = tokens.getString("accessToken")
                    store.refreshToken = tokens.getString("refreshToken")
                    store.deviceId = tokens.getString("deviceId")
                    store.pairedPcId = tokens.getString("pcDeviceId")
                    store.pairedPcName = tokens.optString("pcName", "Meu PC")
                    store.pairedPcOsLabel = optNullableString(tokens, "pcOsLabel")
                    store.pairedPcManufacturer = optNullableString(tokens, "pcManufacturer")
                    store.pairedPcModel = optNullableString(tokens, "pcModel")
                }
                status
            }
        }
    }

    suspend fun refreshSessionIfNeeded(): Boolean = withContext(Dispatchers.IO) {
        val devId = store.deviceId ?: return@withContext false
        val rt = store.refreshToken ?: return@withContext false
        runCatching {
            val payload = JSONObject().put("deviceId", devId).put("refreshToken", rt)
            val req = Request.Builder()
                .url("$baseUrl/api/devices/token/refresh")
                .post(payload.toString().toRequestBody(jsonMedia))
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use false
                val body = JSONObject(res.body?.string().orEmpty())
                if (!body.optBoolean("ok")) return@use false
                store.accessToken = body.getString("accessToken")
                store.refreshToken = body.getString("refreshToken")
                true
            }
        }.getOrDefault(false)
    }

    /**
     * Publishes real phone telemetry heartbeat and returns pending location request timestamp if any.
     */
    suspend fun sendHeartbeat(telemetry: PhoneTelemetrySnapshot): Result<String?> = withContext(Dispatchers.IO) {
        val devId = store.deviceId ?: return@withContext Result.success(null)
        runCatching {
            val payload = JSONObject()
                .put("deviceId", devId)
                .put("name", telemetry.deviceName)
                .put("osLabel", telemetry.osLabel)
                .put("connectionType", telemetry.connectionType)
                .put("executionState", "idle")
            if (!telemetry.manufacturer.isNullOrBlank()) payload.put("manufacturer", telemetry.manufacturer)
            if (!telemetry.model.isNullOrBlank()) payload.put("model", telemetry.model)
            if (telemetry.batteryPct != null) payload.put("batteryPct", telemetry.batteryPct)
            if (telemetry.isCharging != null) payload.put("isCharging", telemetry.isCharging)

            val req = authHeader(
                Request.Builder()
                    .url("$baseUrl/api/devices/heartbeat")
                    .post(payload.toString().toRequestBody(jsonMedia))
            ).build()
            client.newCall(req).execute().use { res ->
                if (res.code == 401 && refreshSessionIfNeeded()) {
                    return@runCatching sendHeartbeat(telemetry).getOrThrow()
                }
                if (!res.isSuccessful) return@use null
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                optNullableString(body, "locationRequestedAt")
            }
        }
    }

    suspend fun setLocationSharing(enabled: Boolean): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject().put("enabled", enabled)
            val req = authHeader(
                Request.Builder()
                    .url("$baseUrl/api/devices/location-sharing")
                    .post(payload.toString().toRequestBody(jsonMedia))
            ).build()
            client.newCall(req).execute().use { res ->
                if (res.code == 401 && refreshSessionIfNeeded()) {
                    return@runCatching setLocationSharing(enabled).getOrThrow()
                }
                if (!res.isSuccessful) {
                    val body = runCatching { JSONObject(res.body?.string().orEmpty()) }.getOrNull()
                    error(body?.optString("error") ?: "Erro ao atualizar permissão de localização.")
                }
                store.locationSharingEnabled = enabled
                if (!enabled) store.lastLocationUpdatedAt = null
            }
        }
    }

    suspend fun sendLocationFix(fix: GeoFix): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject()
                .put("lat", fix.lat)
                .put("lng", fix.lng)
            if (fix.accuracyM != null) payload.put("accuracyM", fix.accuracyM)
            val req = authHeader(
                Request.Builder()
                    .url("$baseUrl/api/devices/location")
                    .post(payload.toString().toRequestBody(jsonMedia))
            ).build()
            client.newCall(req).execute().use { res ->
                if (res.code == 401 && refreshSessionIfNeeded()) {
                    return@runCatching sendLocationFix(fix).getOrThrow()
                }
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                if (!res.isSuccessful || !body.optBoolean("ok")) {
                    error(body.optString("error", "Falha ao enviar localização."))
                }
                val updatedAt = body.optJSONObject("location")?.optString("updatedAt").orEmpty()
                if (updatedAt.isNotBlank()) store.lastLocationUpdatedAt = updatedAt
                updatedAt
            }
        }
    }

    suspend fun fetchOverview(accountId: String): Result<DevicesOverview> = withContext(Dispatchers.IO) {
        runCatching {
            val encoded = URLEncoder.encode(accountId, "UTF-8")
            val req = authHeader(
                Request.Builder().url("$baseUrl/api/devices/overview?accountId=$encoded")
            ).get().build()
            client.newCall(req).execute().use { res ->
                if (res.code == 401 && refreshSessionIfNeeded()) {
                    return@runCatching fetchOverview(accountId).getOrThrow()
                }
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                val devArr = body.optJSONArray("devices") ?: JSONArray()
                val taskArr = body.optJSONArray("tasks") ?: JSONArray()
                val msgArr = body.optJSONArray("messages") ?: JSONArray()
                val alarmArr = body.optJSONArray("alarms") ?: JSONArray()

                val devices = (0 until devArr.length()).map { i ->
                    val d = devArr.getJSONObject(i)
                    val locObj = d.optJSONObject("lastLocation")
                    val locFix = if (locObj != null && locObj.has("lat") && locObj.has("lng")) {
                        DeviceLocationFix(
                            lat = locObj.optDouble("lat"),
                            lng = locObj.optDouble("lng"),
                            accuracyM = if (locObj.isNull("accuracyM")) null else locObj.optInt("accuracyM"),
                            updatedAt = locObj.optString("updatedAt", ""),
                        )
                    } else null
                    val amObj = d.optJSONObject("activeModel")
                    val activeModel = if (amObj != null && amObj.optString("model").isNotBlank()) {
                        ActiveModelInfo(
                            provider = amObj.optString("provider", "local"),
                            model = amObj.optString("model", ""),
                            displayName = amObj.optString("displayName", amObj.optString("model", "")),
                            supportsVision = amObj.optBoolean("supportsVision", false),
                            visionEvidence = amObj.optString("visionEvidence", ""),
                        )
                    } else null
                    PairedDevice(
                        id = d.getString("id"),
                        name = d.optString("name", "Dispositivo"),
                        osLabel = d.optString("osLabel", ""),
                        role = d.optString("role", "desktop_host"),
                        status = d.optString("status", "offline"),
                        executionState = d.optString("executionState", "idle"),
                        allowRemoteScreen = d.optBoolean("allowRemoteScreen", false),
                        lastSeenAt = d.optString("lastSeenAt", ""),
                        pcState = d.optString("pcState", "idle"),
                        manufacturer = optNullableString(d, "manufacturer"),
                        model = optNullableString(d, "model"),
                        connectionType = optNullableString(d, "connectionType"),
                        batteryPct = if (d.has("batteryPct") && !d.isNull("batteryPct")) d.optInt("batteryPct") else null,
                        isCharging = if (d.has("isCharging") && !d.isNull("isCharging")) d.optBoolean("isCharging") else null,
                        locationSharingEnabled = d.optBoolean("locationSharingEnabled", false),
                        lastLocation = locFix,
                        locationRequestedAt = optNullableString(d, "locationRequestedAt"),
                        activeModel = activeModel,
                    )
                }

                val tasks = (0 until taskArr.length()).map { i ->
                    val t = taskArr.getJSONObject(i)
                    val actionsArr = t.optJSONArray("executedActions")
                    val actionsList = if (actionsArr != null) {
                        (0 until actionsArr.length()).map { idx -> actionsArr.optString(idx) }.filter { it.isNotBlank() }
                    } else emptyList()
                    RemoteTask(
                        id = t.getString("id"),
                        title = t.optString("title", "Tarefa"),
                        prompt = t.optString("prompt", ""),
                        kind = t.optString("kind", "chat"),
                        status = t.optString("status", "queued"),
                        progressPct = if (t.isNull("progressPct")) null else t.optInt("progressPct"),
                        resultSummary = optNullableString(t, "resultSummary"),
                        errorMessage = optNullableString(t, "errorMessage"),
                        screenshotDataUrl = optNullableString(t, "screenshotDataUrl"),
                        createdAt = t.optString("createdAt", ""),
                        pcState = optNullableString(t, "pcState"),
                        replyText = optNullableString(t, "replyText"),
                        audioReplyDataUrl = optNullableString(t, "audioReplyDataUrl"),
                        audioMimeType = optNullableString(t, "audioMimeType"),
                        executedActions = actionsList,
                        requiresConfirmation = t.optBoolean("requiresConfirmation", false),
                        confirmationPrompt = optNullableString(t, "confirmationPrompt"),
                        voiceMode = t.optBoolean("voiceMode", false),
                    )
                }

                val messages = (0 until msgArr.length()).map { i ->
                    val m = msgArr.getJSONObject(i)
                    SharedMessage(
                        id = m.getString("id"),
                        role = m.optString("role", "user"),
                        text = m.optString("text", ""),
                        source = m.optString("source", "pc"),
                        taskId = optNullableString(m, "taskId"),
                        voiceMode = m.optBoolean("voiceMode", false),
                        audioReplyDataUrl = optNullableString(m, "audioReplyDataUrl"),
                        audioMimeType = optNullableString(m, "audioMimeType"),
                        createdAt = m.optString("createdAt", ""),
                    )
                }

                val alarms = (0 until alarmArr.length()).map { i ->
                    val a = alarmArr.getJSONObject(i)
                    TropaAlarm(
                        id = a.getString("id"),
                        label = a.optString("label", "Alarme TROPA"),
                        dateIso = a.optString("dateIso", ""),
                        timeHm = a.optString("timeHm", "08:00"),
                        repeat = a.optString("repeat", "once"),
                        enabled = a.optBoolean("enabled", true),
                        isPhoneLocal = false,
                    )
                }

                DevicesOverview(devices, tasks, messages, alarms)
            }
        }
    }

    suspend fun sendRemoteTask(
        targetPcId: String,
        kind: String,
        title: String,
        prompt: String,
        voiceMode: Boolean = false,
    ): Result<RemoteTask> = withContext(Dispatchers.IO) {
        runCatching {
            val nonce = UUID.randomUUID().toString().replace("-", "")
            val ts = System.currentTimeMillis()
            val payload = JSONObject()
                .put("targetPcId", targetPcId)
                .put("kind", kind)
                .put("title", title)
                .put("prompt", prompt)
                .put("voiceMode", voiceMode)
                .put("nonce", nonce)
                .put("timestampMs", ts)

            val req = authHeader(
                Request.Builder()
                    .url("$baseUrl/api/devices/tasks")
                    .header("x-tropa-nonce", nonce)
                    .header("x-tropa-ts", ts.toString())
                    .post(payload.toString().toRequestBody(jsonMedia))
            ).build()

            client.newCall(req).execute().use { res ->
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                if (res.code == 401 && refreshSessionIfNeeded()) {
                    return@runCatching sendRemoteTask(targetPcId, kind, title, prompt, voiceMode).getOrThrow()
                }
                if (!res.isSuccessful || !body.optBoolean("ok")) {
                    error(body.optString("error", "Falha ao enviar comando para o PC."))
                }
                val t = body.getJSONObject("task")
                RemoteTask(
                    id = t.getString("id"),
                    title = t.optString("title", title),
                    prompt = t.optString("prompt", prompt),
                    kind = t.optString("kind", kind),
                    status = t.optString("status", "queued"),
                    progressPct = null,
                    resultSummary = null,
                    errorMessage = null,
                    screenshotDataUrl = null,
                    createdAt = t.optString("createdAt", ""),
                    voiceMode = t.optBoolean("voiceMode", voiceMode),
                )
            }
        }
    }

    suspend fun confirmRemoteTask(taskId: String, approved: Boolean): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject().put("approved", approved)
            val req = authHeader(
                Request.Builder()
                    .url("$baseUrl/api/devices/tasks/$taskId/confirm")
                    .post(payload.toString().toRequestBody(jsonMedia))
            ).build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    error("Não foi possível atualizar a confirmação da tarefa.")
                }
            }
        }
    }

    suspend fun revokeDevice(accountId: String, deviceId: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val req = authHeader(
                Request.Builder()
                    .url("$baseUrl/api/devices/$deviceId?accountId=${URLEncoder.encode(accountId, "UTF-8")}")
                    .delete()
            ).build()
            client.newCall(req).execute().use { res ->
                if (res.code == 401 && refreshSessionIfNeeded()) {
                    return@runCatching revokeDevice(accountId, deviceId).getOrThrow()
                }
                if (!res.isSuccessful) error("Erro ao desconectar dispositivo.")
                if (deviceId == store.deviceId || deviceId == store.pairedPcId) {
                    store.clearPairing()
                }
            }
        }
    }

    suspend fun clearSharedMessages(accountId: String): Result<Int> = withContext(Dispatchers.IO) {
        runCatching {
            val encoded = URLEncoder.encode(accountId, "UTF-8")
            val req = authHeader(
                Request.Builder()
                    .url("$baseUrl/api/devices/messages?accountId=$encoded")
                    .delete()
            ).build()
            client.newCall(req).execute().use { res ->
                if (res.code == 401 && refreshSessionIfNeeded()) {
                    return@runCatching clearSharedMessages(accountId).getOrThrow()
                }
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                if (!res.isSuccessful || !body.optBoolean("ok", false)) {
                    error(body.optString("error", "Erro ao limpar histórico compartilhado."))
                }
                body.optInt("removed", 0)
            }
        }
    }

    /**
     * Subscribes to the real-time SSE stream on the official Railway HTTPS backend.
     * Forwards both eventType and raw data JSON so task_stream chunks arrive with zero extra round-trips.
     */
    suspend fun listenEvents(
        accountId: String,
        onEvent: suspend (eventType: String, dataJson: String) -> Unit,
    ) = withContext(Dispatchers.IO) {
        val encoded = URLEncoder.encode(accountId, "UTF-8")
        val req = authHeader(
            Request.Builder()
                .url("$baseUrl/api/devices/events?accountId=$encoded")
                .header("Accept", "text/event-stream")
                .header("Cache-Control", "no-cache")
        ).get().build()

        streamClient.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return@use
            val body = res.body ?: return@use
            BufferedReader(InputStreamReader(body.byteStream())).use { reader ->
                var currentEvent = "message"
                while (coroutineContext.isActive) {
                    val line = reader.readLine() ?: break
                    when {
                        line.startsWith("event:") -> {
                            currentEvent = line.removePrefix("event:").trim()
                        }
                        line.startsWith("data:") -> {
                            val dataPayload = line.removePrefix("data:").trim()
                            onEvent(currentEvent, dataPayload)
                        }
                    }
                }
            }
        }
    }
}
