package com.tropaai.mobile.data

import android.os.Build
import com.tropaai.mobile.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit

class TropaApiClient(private val store: SecureStore) {
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val baseUrl = BuildConfig.TROPA_API_BASE_URL.trimEnd('/')

    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()

    private fun authHeader(builder: Request.Builder): Request.Builder {
        val tok = store.accessToken
        if (!tok.isNullOrBlank()) {
            builder.header("Authorization", "Bearer $tok")
        }
        return builder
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

    suspend fun redeemPairingCode(code: String): Result<PairingPreview> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject()
                .put("code", code)
                .put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                .put("osLabel", "Android ${Build.VERSION.RELEASE}")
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
                    pcOsLabel = body.optString("pcOsLabel", "Windows 11"),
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

    suspend fun fetchOverview(accountId: String): Result<DevicesOverview> = withContext(Dispatchers.IO) {
        runCatching {
            val req = authHeader(
                Request.Builder().url("$baseUrl/api/devices/overview?accountId=${java.net.URLEncoder.encode(accountId, "UTF-8")}")
            ).get().build()
            client.newCall(req).execute().use { res ->
                if (res.code == 401 && refreshSessionIfNeeded()) {
                    return@runCatching fetchOverview(accountId).getOrThrow()
                }
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                val devArr = body.optJSONArray("devices") ?: JSONArray()
                val taskArr = body.optJSONArray("tasks") ?: JSONArray()
                val alarmArr = body.optJSONArray("alarms") ?: JSONArray()

                val devices = (0 until devArr.length()).map { i ->
                    val d = devArr.getJSONObject(i)
                    PairedDevice(
                        id = d.getString("id"),
                        name = d.optString("name", "Dispositivo"),
                        osLabel = d.optString("osLabel", ""),
                        role = d.optString("role", "desktop_host"),
                        status = d.optString("status", "offline"),
                        executionState = d.optString("executionState", "idle"),
                        allowRemoteScreen = d.optBoolean("allowRemoteScreen", false),
                        lastSeenAt = d.optString("lastSeenAt", ""),
                    )
                }

                val tasks = (0 until taskArr.length()).map { i ->
                    val t = taskArr.getJSONObject(i)
                    RemoteTask(
                        id = t.getString("id"),
                        title = t.optString("title", "Tarefa"),
                        prompt = t.optString("prompt", ""),
                        kind = t.optString("kind", "chat"),
                        status = t.optString("status", "queued"),
                        progressPct = if (t.isNull("progressPct")) null else t.optInt("progressPct"),
                        resultSummary = t.optString("resultSummary", "").ifBlank { null },
                        errorMessage = t.optString("errorMessage", "").ifBlank { null },
                        screenshotDataUrl = t.optString("screenshotDataUrl", "").ifBlank { null },
                        createdAt = t.optString("createdAt", ""),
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

                DevicesOverview(devices, tasks, alarms)
            }
        }
    }

    suspend fun sendRemoteTask(
        targetPcId: String,
        kind: String,
        title: String,
        prompt: String,
    ): Result<RemoteTask> = withContext(Dispatchers.IO) {
        runCatching {
            val nonce = UUID.randomUUID().toString().replace("-", "")
            val ts = System.currentTimeMillis()
            val payload = JSONObject()
                .put("targetPcId", targetPcId)
                .put("kind", kind)
                .put("title", title)
                .put("prompt", prompt)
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
                    return@runCatching sendRemoteTask(targetPcId, kind, title, prompt).getOrThrow()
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
                )
            }
        }
    }

    suspend fun createPcAlarm(
        accountId: String,
        targetPcId: String,
        label: String,
        dateIso: String,
        timeHm: String,
        repeat: String,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject()
                .put("accountId", accountId)
                .put("targetPcId", targetPcId)
                .put("label", label)
                .put("dateIso", dateIso)
                .put("timeHm", timeHm)
                .put("repeat", repeat)
                .put("enabled", true)
            val req = authHeader(
                Request.Builder().url("$baseUrl/api/alarms").post(payload.toString().toRequestBody(jsonMedia))
            ).build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("Erro ao criar alarme no PC (HTTP ${res.code}).")
            }
        }
    }

    suspend fun revokeDevice(accountId: String, deviceId: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val req = authHeader(
                Request.Builder()
                    .url("$baseUrl/api/devices/$deviceId?accountId=${java.net.URLEncoder.encode(accountId, "UTF-8")}")
                    .delete()
            ).build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("Erro ao remover dispositivo.")
                if (deviceId == store.deviceId || deviceId == store.pairedPcId) {
                    store.clearPairing()
                }
            }
        }
    }
}
