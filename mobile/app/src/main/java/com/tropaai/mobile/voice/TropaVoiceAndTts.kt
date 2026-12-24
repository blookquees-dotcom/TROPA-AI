package com.tropaai.mobile.voice

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import java.util.UUID

/**
 * Explicit microphone & recognition lifecycle states shown transparently in the Android AI tab.
 */
enum class VoiceUiState(val label: String) {
    IDLE("PRONTO"),
    REQUESTING_PERMISSION("PERMISSÃO"),
    LISTENING("OUVINDO"),
    RECOGNIZING("RECONHECENDO"),
    PROCESSING("PENSANDO"),
    ERROR("ERRO DE VOZ"),
}

/**
 * Translates every Android SpeechRecognizer error constant into an honest, actionable pt-BR message.
 */
fun mapSpeechErrorToMessage(errorCode: Int): String = when (errorCode) {
    SpeechRecognizer.ERROR_AUDIO ->
        "Falha ao capturar áudio do microfone. Verifique se outro app está usando o microfone."
    SpeechRecognizer.ERROR_CLIENT ->
        "Erro interno do reconhecedor de voz. Toque no microfone para reiniciar a escuta."
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
        "Permissão de microfone negada. Libere o microfone nas configurações do Android."
    SpeechRecognizer.ERROR_NETWORK ->
        "Sem conexão de rede para o reconhecimento de voz do Android."
    SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
        "Tempo esgotado na conexão de voz. Verifique sua internet e tente novamente."
    SpeechRecognizer.ERROR_NO_MATCH ->
        "Não entendi nenhuma fala. Fale um pouco mais perto do microfone e tente novamente."
    SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
        "O serviço de voz está ocupado. Reiniciando automaticamente — toque para falar novamente."
    SpeechRecognizer.ERROR_SERVER ->
        "O serviço de voz do Google/Android retornou erro temporário. Tente novamente."
    SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
        "Nenhuma fala detectada a tempo. Toque no microfone e comece a falar."
    SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ->
        "Idioma pt-BR não suportado pelo serviço de voz atual do aparelho."
    SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
        "Pacote de voz em português (pt-BR) indisponível. Baixe nas configurações do Google."
    SpeechRecognizer.ERROR_TOO_MANY_REQUESTS ->
        "Muitas solicitações de voz em sequência. Aguarde alguns segundos."
    else ->
        "Falha no reconhecimento de voz (código $errorCode). Use o botão de fala alternativa."
}

/**
 * Splits streaming text buffer into ready-to-speak sentence chunks so Android TTS
 * starts speaking immediately on sentence 1 while the PC is still generating.
 */
fun extractReadySentences(buffer: String, flushAll: Boolean = false): Pair<List<String>, String> {
    val sentences = mutableListOf<String>()
    var remaining = buffer

    val boundaryRegex = Regex("""^([\s\S]*?(?:[.!?\n]+(?=\s|$)|[;:](?=\s)))""")
    while (true) {
        val m = boundaryRegex.find(remaining)
        if (m != null && m.groupValues[1].trim().length >= 5) {
            sentences.add(m.groupValues[1].trim())
            remaining = remaining.substring(m.groupValues[1].length)
            continue
        }
        if (remaining.length >= 56) {
            val softBreak = remaining.lastIndexOf(',', startIndex = minOf(88, remaining.length - 1))
            if (softBreak >= 22) {
                sentences.add(remaining.substring(0, softBreak + 1).trim())
                remaining = remaining.substring(softBreak + 1)
                continue
            }
        }
        if (remaining.length >= 96) {
            val cutAt = remaining.lastIndexOf(' ', startIndex = minOf(88, remaining.length - 1))
            if (cutAt > 20) {
                sentences.add(remaining.substring(0, cutAt).trim())
                remaining = remaining.substring(cutAt)
                continue
            }
        }
        break
    }

    if (flushAll && remaining.trim().isNotEmpty()) {
        sentences.add(remaining.trim())
        remaining = ""
    }

    return sentences to remaining
}

/**
 * Streaming sentence-by-sentence Android TextToSpeech controller.
 * - Starts speaking the very first sentence as soon as SSE chunks arrive.
 * - Deduplicates queued chunks per taskId to prevent repeated phrases.
 * - Supports instant barge-in stop() and graceful cleanup.
 */
class TropaStreamingTts(
    context: Context,
    private val onSpeakingChanged: (Boolean) -> Unit,
    private val onError: (String) -> Unit,
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var ready = false
    private var activeTaskId: String? = null
    private var pendingBuffer = StringBuilder()
    private val spokenSignatures = LinkedHashSet<String>()
    private var pendingQueue = mutableListOf<String>()
    private var inFlightUtterances = 0

    private val tts: TextToSpeech = TextToSpeech(context.applicationContext) { status ->
        if (status == TextToSpeech.SUCCESS) {
            val langResult = runCatching {
                setPreferredPortugueseVoice()
            }.getOrDefault(TextToSpeech.LANG_NOT_SUPPORTED)
            if (langResult == TextToSpeech.LANG_MISSING_DATA || langResult == TextToSpeech.LANG_NOT_SUPPORTED) {
                mainHandler.post {
                    onError("Voz pt-BR não instalada no Text-to-Speech do Android (usando voz padrão).")
                }
            }
            ready = true
            flushPendingQueue()
        } else {
            mainHandler.post {
                onError("Não foi possível inicializar o motor de voz (TTS) do Android.")
            }
        }
    }

    init {
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {
                mainHandler.post {
                    onSpeakingChanged(true)
                }
            }

            override fun onDone(utteranceId: String?) {
                mainHandler.post {
                    inFlightUtterances = (inFlightUtterances - 1).coerceAtLeast(0)
                    if (inFlightUtterances == 0) {
                        onSpeakingChanged(false)
                    }
                }
            }

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                mainHandler.post {
                    inFlightUtterances = (inFlightUtterances - 1).coerceAtLeast(0)
                    if (inFlightUtterances == 0) {
                        onSpeakingChanged(false)
                    }
                }
            }
        })
    }

    private fun setPreferredPortugueseVoice(): Int {
        val br = Locale("pt", "BR")
        val res = tts.setLanguage(br)
        tts.setSpeechRate(1.06f)
        return res
    }

    private fun cleanForSpeech(raw: String): String =
        raw.replace(Regex("```[\\s\\S]*?```"), " ")
            .replace(Regex("[*_`#>]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
            .take(500)

    private fun enqueueSentence(sentence: String) {
        val clean = cleanForSpeech(sentence)
        if (clean.isBlank()) return
        val sig = clean.lowercase(Locale.ROOT)
        if (spokenSignatures.contains(sig)) return
        spokenSignatures.add(sig)
        if (spokenSignatures.size > 60) {
            val iter = spokenSignatures.iterator()
            if (iter.hasNext()) {
                iter.next()
                iter.remove()
            }
        }

        if (!ready) {
            pendingQueue.add(clean)
            return
        }
        inFlightUtterances += 1
        val utteranceId = "tropa-${UUID.randomUUID()}"
        tts.speak(clean, TextToSpeech.QUEUE_ADD, null, utteranceId)
        mainHandler.post { onSpeakingChanged(true) }
    }

    private fun flushPendingQueue() {
        if (!ready || pendingQueue.isEmpty()) return
        val copy = pendingQueue.toList()
        pendingQueue.clear()
        copy.forEach { enqueueSentence(it) }
    }

    fun startTaskStream(taskId: String) {
        if (activeTaskId == taskId) return
        stop()
        activeTaskId = taskId
        pendingBuffer.clear()
        spokenSignatures.clear()
    }

    fun feedDelta(taskId: String, delta: String, done: Boolean) {
        if (activeTaskId != taskId) {
            startTaskStream(taskId)
        }
        if (delta.isNotEmpty()) {
            pendingBuffer.append(delta)
        }
        val (readySentences, remainder) = extractReadySentences(pendingBuffer.toString(), flushAll = done)
        pendingBuffer = StringBuilder(remainder)
        readySentences.forEach { enqueueSentence(it) }
        if (done) {
            activeTaskId = null
        }
    }

    fun speakImmediate(text: String) {
        stop()
        val (sentences, _) = extractReadySentences(text, flushAll = true)
        sentences.forEach { enqueueSentence(it) }
    }

    fun stop() {
        activeTaskId = null
        pendingBuffer.clear()
        pendingQueue.clear()
        spokenSignatures.clear()
        inFlightUtterances = 0
        runCatching { tts.stop() }
        mainHandler.post { onSpeakingChanged(false) }
    }

    fun shutdown() {
        stop()
        runCatching { tts.shutdown() }
    }
}
