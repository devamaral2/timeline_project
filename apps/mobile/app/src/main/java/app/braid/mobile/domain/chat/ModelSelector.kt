package app.braid.mobile.domain.chat

import app.braid.mobile.domain.machines.LocalModelChoice
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.ModelOffException
import app.braid.mobile.domain.request.ModelOptions
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

/** O que o seletor mostra: o que o servidor oferece, a escolha atual e os modelos favoritos (na ordem em que foram guardados). */
data class ModelPicker(
    val options: ModelOptions,
    val selection: ModelSelection,
    /** Os ids dos modelos favoritos, na ordem em que foram guardados. */
    val favorites: List<String> = emptyList(),
    /** O que a pessoa pediu na conversa além do que vai no pedido. */
    val memory: PickerMemory = PickerMemory(),
) {
    /** A escolha que um pedido leva: o nível e as chaves que o modelo aceita; o que a pessoa pediu segue guardado. */
    val effective: ModelSelection get() = sentSelection(selection, options.companies, memory)
}

/**
 * De onde veio a escolha da memória, que diz o que uma releitura das opções faz com ela: a do padrão acompanha o padrão novo
 * do servidor; a da pessoa é conferida contra as opções; a de uma conversa fica como está (chave apagada ou modelo
 * aposentado viram o erro do servidor, nunca outro provedor em silêncio).
 */
enum class SelectionOrigin { Default, Pick, Conversation }

/** Em que pé está a leitura das opções: `Off` é o 404 de quem ainda não ligou nenhum provedor; `Error`, uma falha de rede. */
enum class ModelSelectorStatus { Idle, Loading, Ready, Off, Error }

/** O que o campo diz quando o `/model` chegou antes da lista (`MODEL_WAITING_TEXTS` do web). */
object ModelWaitingTexts {
    const val LOADING = "Carregando os modelos..."
    const val FAILED = "Não foi possível carregar os modelos. Envie /model de novo."
}

/** O aviso de um seletor pedido que ainda não tem a lista; `null` sem pedido, com a lista ou sem nenhum provedor. */
fun modelWaiting(
    asked: Boolean,
    hasPicker: Boolean,
    status: ModelSelectorStatus,
): String? =
    when {
        !asked || hasPicker || status == ModelSelectorStatus.Off -> null
        status == ModelSelectorStatus.Error -> ModelWaitingTexts.FAILED
        else -> ModelWaitingTexts.LOADING
    }

/** O que o app sabe da escolha de modelo agora. */
data class ModelSelectorState(
    /** O que o servidor oferece; `null` antes da leitura, sem nenhum provedor ligado ou sem rede. */
    val options: ModelOptions? = null,
    /** A escolha conferida contra as opções e o último modelo de cada provedor; existe depois da primeira leitura. */
    val stored: StoredModelSelection? = null,
    /** Os ids dos modelos favoritos do seletor, lidos do aparelho junto com as opções. */
    val favorites: List<String> = emptyList(),
    /** O que a pessoa pediu além do que vai no pedido (conexão, "Pensar", chaves). Vale só nesta escolha. */
    val memory: PickerMemory = PickerMemory(),
    val status: ModelSelectorStatus = ModelSelectorStatus.Idle,
    val origin: SelectionOrigin = SelectionOrigin.Default,
    /**
     * O uso grátis (spec #436): o que o servidor disse junto das opções ou, sem nenhum provedor ligado, o que ele diz agora
     * (o total acabou?). `null` antes de saber, ou sem uso grátis neste ambiente.
     */
    val free: FreeUsage? = null,
    /** Um modelo do computador da pessoa no lugar do da lista (ADR 0093); nulo quando o da lista é o escolhido. */
    val local: LocalModelChoice? = null,
) {
    val selection: ModelSelection? get() = stored?.current

    /** O seletor só existe com as opções lidas; sem ele o campo é o simples e o pedido vai sem modelo. */
    val picker: ModelPicker?
        get() {
            val current = selection
            return if (options != null && current != null) ModelPicker(options, current, favorites, memory) else null
        }
}

/**
 * A escolha de provedor, modelo e esforço (ADR 0019), uma só para o app inteiro: o chat e a barra de edição dos detalhes
 * mostram a mesma, e a troca feita num vale no outro (o `model-selection-store` do web). Lê o que o servidor oferece, que é
 * por pessoa: a escolha inicial é o padrão dela (`options.default`) e trocar numa conversa não o muda. Nada da escolha fica
 * no aparelho, só os favoritos do seletor.
 */
@Singleton
class ModelSelector
    @Inject
    constructor(
        private val repository: ChatRepository,
        private val store: ModelSelectionStore,
    ) {
        private val mutableState = MutableStateFlow(ModelSelectorState())
        val state: StateFlow<ModelSelectorState> = mutableState.asStateFlow()

        /** Uma leitura por vez: quem chega durante uma leitura espera por ela e fica com o resultado dela. */
        private val reading = Mutex()

        /** Quantas leituras já terminaram; é como quem esperou sabe que a leitura em curso acabou. */
        @Volatile
        private var finished = 0

        /**
         * Por que a última leitura falhou; `null` se deu certo. O modo desligado ([ModelOffException]) fica lembrado até
         * alguém perguntar de novo; uma falha de rede não: o próximo que precisar das opções tenta outra vez.
         */
        @Volatile
        private var failure: Exception? = null

        /**
         * Um campo de IA apareceu (o chat abriu, a barra de um detalhe entrou na tela): lê as opções de novo, por trás; até
         * a resposta vale o que já foi lido. Sem nenhum provedor (404) o seletor some e o campo explica; em outra falha fica o
         * que havia. Nunca sobe o erro: sem as opções o campo só fica sem o seletor.
         */
        suspend fun load() {
            try {
                read()
            } catch (_: ModelOffException) {
                // Sem provedor com chave: o campo fica simples.
            } catch (_: ChatRequestException) {
                // Rede ou servidor: vale o que já estava lido.
            }
        }

        /**
         * Lê as opções outra vez, depois de ligar, trocar ou remover uma chave: o que uma leitura em curso traz já é velho.
         * Como [load], não sobe erro.
         */
        suspend fun reload() {
            try {
                reading.withLock { fetch() }
            } catch (_: ModelOffException) {
                // Sem provedor com chave: o campo fica simples.
            } catch (_: ChatRequestException) {
                // Rede ou servidor: vale o que já estava lido.
            }
        }

        /**
         * O seletor com as opções já lidas, ou lidas agora. Sem provedor com chave sobe [ModelOffException], e isso fica
         * lembrado: só [askAgain] (quem pede o modo modelo quer saber agora se ele existe) ou [load] perguntam de novo.
         */
        suspend fun picker(askAgain: Boolean = false): ModelPicker {
            mutableState.value.picker?.let { return it }
            val known = failure
            if (!askAgain && known is ModelOffException) throw ModelOffException(known)
            return read()
        }

        /**
         * A escolha que um pedido leva: a que o campo mostra, como o modelo a aceita ([ModelPicker.effective]). Lê as opções se
         * ainda não leu (ou espera a leitura em curso);
         * sem o modo modelo, ou sem rede, é `null` e o pedido vai sem escolha, com o modelo do servidor.
         */
        suspend fun selectionForRequest(): ModelSelection? =
            try {
                picker().effective
            } catch (_: ModelOffException) {
                null
            } catch (_: ChatRequestException) {
                null
            }

        /** Lê as opções do servidor; quem chegou com uma leitura em curso fica com o que ela trouxe, sem abrir outra. */
        private suspend fun read(): ModelPicker {
            val seen = finished
            return reading.withLock {
                if (finished == seen) return@withLock fetch()
                failure?.let { throw it }
                mutableState.value.picker ?: fetch()
            }
        }

        private suspend fun fetch(): ModelPicker {
            mutableState.update { if (it.options == null) it.copy(status = ModelSelectorStatus.Loading) else it }
            val options =
                try {
                    repository.modelOptions()
                } catch (off: ModelOffException) {
                    // Sem nenhum provedor ligado: o seletor não mostra uma lista que o servidor já não oferece. A escolha fica.
                    // O aviso precisa saber se o total grátis acabou: lê o saldo antes de dizer que a leitura terminou.
                    val free = repository.freeUsage()
                    mutableState.update { it.copy(options = null, status = ModelSelectorStatus.Off, free = free) }
                    finish(off)
                    throw off
                } catch (failed: ChatRequestException) {
                    mutableState.update {
                        it.copy(
                            status =
                                if (it.options !=
                                    null
                                ) {
                                    ModelSelectorStatus.Ready
                                } else {
                                    ModelSelectorStatus.Error
                                },
                        )
                    }
                    finish(failed)
                    throw failed
                }
            // Já lida uma vez, a lista da memória vale: uma gravação em curso ainda não chegou ao aparelho.
            val favorites = if (mutableState.value.stored != null) mutableState.value.favorites else store.readFavorites()
            val next =
                mutableState.updateAndGet {
                    val kept = if (it.stored != null) it.favorites else favorites
                    // A releitura trata a escolha conforme a origem dela: a da conversa fica; a da pessoa é conferida; a do
                    // padrão acompanha o padrão novo.
                    val held = it.stored
                    val chosen =
                        when {
                            held != null && it.origin == SelectionOrigin.Conversation -> held
                            held != null && it.origin == SelectionOrigin.Pick -> resolveSelection(options, held)
                            else -> resolveSelection(options, null)
                        }
                    // O modelo do computador não se perde numa releitura das opções (o saldo grátis a pede a cada resposta).
                    ModelSelectorState(options, chosen, kept, it.memory, ModelSelectorStatus.Ready, it.origin, options.free, it.local)
                }
            finish(null)
            return checkNotNull(next.picker)
        }

        private fun finish(result: Exception?) {
            failure = result
            finished += 1
        }

        /** Troca o provedor: o modelo é o que ele tinha na última vez, ou o padrão dele. */
        fun chooseProvider(provider: ModelProvider) = change { options, stored -> stored.withProvider(options, provider) }

        /** O que o seletor escolheu para a conversa: a escolha pedida e o que mais a pessoa pediu. */
        fun choose(picked: Picked) {
            mutableState.update { current ->
                val stored = current.stored
                if (current.options == null || stored == null) return
                val asked = picked.asked
                current.copy(
                    stored = StoredModelSelection(asked, stored.models + (asked.provider to asked.model)),
                    memory = picked.memory,
                    // Uma escolha feita agora manda sobre a leitura em curso de uma conversa nova.
                    origin = SelectionOrigin.Pick,
                    local = null,
                )
            }
        }

        /**
         * Escolhe, para a conversa, um modelo do computador da pessoa (ADR 0093). Não depende das opções do servidor: a lista
         * de modelos pode não ter sido lida e o computador responder.
         */
        fun chooseLocal(choice: LocalModelChoice) {
            mutableState.update { it.copy(local = choice) }
        }

        /** Volta ao modelo da lista (o que a conversa tinha antes de o do computador ser escolhido). */
        fun clearLocal() {
            mutableState.update { it.copy(local = null) }
        }

        /** Guarda ou tira um modelo dos favoritos do seletor; a lista fica no aparelho, na ordem em que foi guardada. */
        suspend fun toggleFavorite(modelId: String) {
            mutableState.update { it.copy(favorites = toggleFavoriteId(it.favorites, modelId)) }
            // Sair da tela no meio da gravação não a interrompe; grava a lista de agora, não a desta chamada.
            withContext(NonCancellable) { store.writeFavorites(mutableState.value.favorites) }
        }

        /**
         * Volta ao padrão da pessoa (conversa nova), sem tocar no padrão gravado no servidor. Sem as opções lidas, a escolha
         * fica por vir.
         */
        fun reset() {
            mutableState.update {
                it.copy(
                    stored = it.options?.let(::defaultSelectionState),
                    origin = SelectionOrigin.Default,
                    memory = PickerMemory(),
                    local = null,
                )
            }
        }

        /**
         * Mostra no seletor o modelo de uma conversa aberta (o que o servidor gravou nela), mesmo que ele já não esteja nas
         * opções: nada troca de provedor sozinho. Sem modelo (um pedido antigo), vale o padrão.
         */
        fun showConversation(selection: ModelSelection?) {
            if (selection == null) return reset()
            mutableState.update {
                // A conversa guarda o que valeu no pedido. Se é o que o seletor já leva, o nível e as chaves pedidos ficam.
                if (it.picker?.effective == selection) return@update it.copy(origin = SelectionOrigin.Conversation, local = null)
                it.copy(
                    stored = StoredModelSelection(selection, mapOf(selection.provider to selection.model)),
                    origin = SelectionOrigin.Conversation,
                    memory = PickerMemory(),
                    local = null,
                )
            }
        }

        /** Outra conta não herda as opções, a escolha nem o estado da anterior: tudo volta a ser lido. */
        fun forget() {
            mutableState.update { ModelSelectorState(favorites = it.favorites) }
            failure = null
        }

        /** A troca vale já em todas as telas. Sem as opções lidas não há o que trocar. */
        private fun change(choose: (ModelOptions, StoredModelSelection) -> StoredModelSelection) {
            mutableState.update { current ->
                val options = current.options ?: return
                val stored = current.stored ?: return
                val chosen = choose(options, stored)
                // Trocar de provedor volta ao modelo da lista, mesmo que a troca não mude a escolha dele.
                if (chosen == stored) return@update current.copy(local = null)
                // Uma escolha feita agora manda sobre a leitura em curso de uma conversa nova.
                current.copy(stored = chosen, origin = SelectionOrigin.Pick, local = null)
            }
        }
    }
