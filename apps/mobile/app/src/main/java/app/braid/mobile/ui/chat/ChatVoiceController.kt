package app.braid.mobile.ui.chat

import app.braid.mobile.domain.chat.parseCommand
import app.braid.mobile.domain.request.CHAT_TEXT_MAX_LENGTH
import app.braid.mobile.domain.request.joinTranscript
import app.braid.mobile.domain.speech.MicrophonePermission
import app.braid.mobile.domain.speech.SpeechDictation
import app.braid.mobile.domain.speech.SpeechError
import app.braid.mobile.domain.speech.SpeechRecognizer
import app.braid.mobile.domain.speech.isStopSpeech
import app.braid.mobile.domain.speech.speechErrorMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch

/** Quanto silêncio, depois de a pessoa falar, envia o que ela disse. */
private const val SILENCE_SEND_MS = 1_800L

/**
 * A voz do chat: o microfone, a permissão, o texto que a fala põe no campo e o envio do que foi dito depois de um silêncio.
 * [sendText] envia o que a pessoa disse (o chat o manda com a janela livre anexada).
 */
internal class ChatVoiceController(
    private val store: ChatStore,
    private val speech: SpeechRecognizer,
    private val microphone: MicrophonePermission,
    private val scope: CoroutineScope,
    private val sendText: (String) -> Boolean,
) {
    private val mutableState = store.mutableState

    private val mutablePromptEdits = MutableSharedFlow<String>(extraBufferCapacity = 8)

    /** O texto novo do campo quando a voz o muda (a transcrição, ou o campo limpo ao enviar o que foi dito). */
    val promptEdits: SharedFlow<String> = mutablePromptEdits.asSharedFlow()

    /** O que está escrito no campo (sem o que o microfone ainda ouve): a tela o informa a cada mudança. */
    private var draft = ""

    /** O microfone que abriu sozinho não reclama: só o erro de quando a pessoa tocou no botão aparece. */
    private var quietVoice = true

    /** Abrir o chat arma uma escuta; ela liga assim que dá (a sessão pode chegar depois) e só uma vez por abertura. */
    private var autoListen = false
    private var userTyped = false
    private var askingPermission = false
    private var permissionDenied = false
    private var askedByAuto = false
    private var permissionNotice: String? = null

    private val dictation =
        SpeechDictation(
            recognizer = speech,
            scope = scope,
            silenceMs = SILENCE_SEND_MS,
            onFinalTranscript = { transcript -> fillPrompt(joinTranscript(draft, transcript)) },
            onSilenceTranscript = ::sendSpoken,
        )

    /** Liga a observação da fala: o campo e o robô seguem o que o microfone ouve. */
    fun observe() {
        scope.launch {
            dictation.state.collect {
                refreshVoice()
            }
        }
    }

    /** Abrir o chat arma uma escuta: o chat começa ouvindo (se dá para falar com a IA agora). */
    fun armAutoListen() {
        userTyped = false
        autoListen = true
        tryAutoListen()
    }

    /** Enviar pelo teclado ou pelo botão é pedido de texto: fecha o microfone. */
    fun cancelDictation() {
        dictation.cancel()
        refreshVoice()
    }

    /** A tela foi destruída: o microfone desliga sem tocar no estado. */
    fun release() {
        dictation.cancel()
    }

    /** Sincroniza o campo: a tela diz o que está escrito para a fala ser somada a isso. Não mexe no microfone. */
    fun syncDraft(text: String) {
        draft = text
    }

    /** A pessoa digitou: a primeira tecla desliga o microfone, sem entregar a fala, e ele não liga mais sozinho. */
    fun typed(text: String) {
        draft = text
        userTyped = true
        autoListen = false
        dictation.cancel()
        refreshVoice()
    }

    /** O botão do microfone: parado, liga (e mostra os erros); ouvindo, para e a transcrição vai para o campo. */
    fun toggleVoice() {
        if (dictation.state.value.listening) {
            dictation.stop()
            refreshVoice()
            return
        }
        val current = mutableState.value
        if (!current.ready || current.pending != null) return
        beginListening(auto = false)
    }

    /** A resposta do pedido de permissão do sistema. Negada, só explica quando a pessoa foi quem tocou no microfone. */
    fun microphoneResult(granted: Boolean) {
        if (!askingPermission) return
        askingPermission = false
        val auto = askedByAuto
        if (!granted) {
            permissionDenied = true
            if (!auto) permissionNotice = speechErrorMessage(SpeechError.NotAllowed)
            refreshVoice()
            return
        }
        permissionDenied = false
        val current = mutableState.value
        if (!current.open || (auto && (userTyped || current.pending != null))) {
            refreshVoice()
            return
        }
        dictation.start()
    }

    /** A tela saiu de vista ou o chat fechou: o microfone desliga. */
    fun pauseVoice() {
        autoListen = false
        dictation.cancel()
        refreshVoice()
    }

    fun beginListening(auto: Boolean) {
        if (!speech.available) return
        quietVoice = auto
        permissionNotice = null
        if (!microphone.isGranted()) {
            // Negada uma vez, o chat não volta a pedir sozinho a cada abertura; só um toque no microfone pede de novo.
            if (auto && permissionDenied) return
            askedByAuto = auto
            askingPermission = true
            refreshVoice()
            return
        }
        dictation.start()
    }

    fun tryAutoListen() {
        if (!autoListen) return
        if (userTyped) {
            autoListen = false
            return
        }
        val current = mutableState.value
        if (!current.open || !current.ready || current.pending != null) return
        autoListen = false
        beginListening(auto = true)
    }

    /**
     * O que a pessoa disse e o silêncio enviou: a fala que manda parar não vai, o resto vai para a IA. Depois da resposta
     * o microfone fica desligado; quem quer falar de novo toca nele.
     */
    fun sendSpoken(transcript: String) {
        if (isStopSpeech(transcript)) return
        val text = joinTranscript(draft, transcript)
        // Cortado, o que foi dito não vai sozinho: cai no campo, com o aviso.
        if (text.length <= CHAT_TEXT_MAX_LENGTH && parseCommand(text) == null && sendText(text)) {
            fillPrompt("")
            return
        }
        // Um comando "/", um texto que não cabe ou a IA ocupada: o que foi dito cai no campo para a pessoa decidir.
        fillPrompt(text)
    }

    fun fillPrompt(text: String) {
        draft = text
        mutablePromptEdits.tryEmit(text)
    }

    fun refreshVoice() {
        val heard = dictation.state.value
        val message = heard.error?.let(::speechErrorMessage)
        val notice = permissionNotice ?: if (!quietVoice) message else null
        val voice = VoiceUiState(speech.available, heard.listening, heard.heard, notice, askingPermission)
        if (voice != mutableState.value.voice) mutableState.value = store.withBot(mutableState.value.copy(voice = voice))
    }
}
