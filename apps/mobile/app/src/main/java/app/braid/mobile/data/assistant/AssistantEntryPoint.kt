package app.braid.mobile.data.assistant

import app.braid.mobile.domain.agents.PersonAgentsStore
import app.braid.mobile.domain.chat.ChatPolling
import app.braid.mobile.domain.chat.ChatRepository
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.externalwrite.ExternalWriteRepository
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.session.SessionRepository
import app.braid.mobile.domain.settings.ThemeRepository
import app.braid.mobile.domain.speech.MicrophonePermission
import app.braid.mobile.domain.speech.SpeechRecognizer
import app.braid.mobile.domain.task.ScheduledTaskRepository
import app.braid.mobile.domain.task.TaskDetailRepository
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.domain.transcription.TranscriptionRepository
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/**
 * O que o `ChatViewModel` pede, entregue a quem não é uma tela: a sessão do assistente é um serviço do sistema, fora de
 * qualquer `Activity`, e monta a sua própria conversa com as mesmas peças do app.
 */
@EntryPoint
@InstallIn(SingletonComponent::class)
interface AssistantEntryPoint {
    fun chatRepository(): ChatRepository

    fun externalWrites(): ExternalWriteRepository

    fun session(): SessionRepository

    fun clock(): AppClock

    fun polling(): ChatPolling

    fun models(): ModelSelector

    fun personAgents(): PersonAgentsStore

    fun machines(): MachinesRepository

    fun projects(): ProjectRepository

    /** O link de vídeo do YouTube sozinho no chat vai ao pedido de transcrição. */
    fun transcription(): TranscriptionRepository

    /** Um reconhecedor só desta conversa: guarda a sessão de escuta, então não é o do app. */
    fun speech(): SpeechRecognizer

    fun microphone(): MicrophonePermission

    /** O "Ativar" do chat, que o painel não mostra; o `ChatViewModel` é o mesmo do app. */
    fun scheduledTasks(): ScheduledTaskRepository

    fun themes(): ThemeRepository

    /** A tarefa que o pedido criou ou alterou: o cartão da resposta mostra quando ela acontece. */
    fun taskDetails(): TaskDetailRepository
}
