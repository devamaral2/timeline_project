package app.braid.mobile.domain.agents

import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.chat.sentSelection
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelSelection
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/** A chave do Roteador; a de um agente é o id dele. */
const val ROUTER_TARGET = "router"

data class PersonAgentsState(
    val data: PersonAgents? = null,
    val failed: Boolean = false,
    /** Os alvos cuja última gravação falhou. */
    val unsaved: Set<String> = emptySet(),
    /** O que a pessoa pediu em cada alvo (nível, conexão, chaves), só em memória. */
    val memory: Map<String, PickerMemory> = emptyMap(),
)

fun PersonAgents.targetModel(key: String): ModelSelection? =
    if (key == ROUTER_TARGET) routerModel else agents.firstOrNull { it.id == key }?.model

private fun PersonAgents.withModel(
    key: String,
    model: ModelSelection?,
): PersonAgents =
    if (key == ROUTER_TARGET) {
        copy(routerModel = model)
    } else {
        copy(agents = agents.map { if (it.id == key) it.copy(model = model) else it })
    }

/**
 * Os agentes e o modelo do Roteador que o seletor mostra e grava (o `person-agents-store` do web), um só para o app. A escolha
 * aparece na hora; as gravações de um alvo vão em fila e a que falha volta ao que o servidor tinha, com o aviso ao lado. Tudo
 * roda na thread principal, e a gravação segue mesmo com a tela fechada.
 */
@Singleton
class PersonAgentsStore
    @Inject
    constructor(
        private val repository: PersonAgentsRepository,
    ) {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        private val mutableState = MutableStateFlow(PersonAgentsState())
        val state: StateFlow<PersonAgentsState> = mutableState.asStateFlow()

        /** A fila de gravações de cada alvo, o número da última e o que o servidor confirmou. */
        private val queues = mutableMapOf<String, Job>()
        private val latest = mutableMapOf<String, Int>()
        private val confirmed = mutableMapOf<String, ModelSelection?>()

        /** Lê os agentes de novo; até a resposta vale o que já foi lido. */
        fun load() {
            mutableState.update { it.copy(failed = false) }
            scope.launch {
                queues.values.toList().joinAll()
                val before = latest.toMap()
                var data =
                    try {
                        repository.list()
                    } catch (_: PersonAgentsException) {
                        mutableState.update { it.copy(failed = true) }
                        return@launch
                    }
                val held = mutableState.value.data
                for (key in listOf(ROUTER_TARGET) + data.agents.map { it.id }) {
                    // O que foi escolhido enquanto a leitura andava vale mais que ela.
                    if (latest[key] != before[key] && held != null) {
                        data = data.withModel(key, held.targetModel(key))
                    } else {
                        confirmed[key] = data.targetModel(key)
                    }
                }
                // O aviso de uma gravação que falhou sai com a leitura nova, menos o das que falharam enquanto ela andava.
                mutableState.update { current ->
                    current.copy(data = data, unsaved = current.unsaved.filterTo(mutableSetOf()) { latest[it] != before[it] })
                }
            }
        }

        /** O que o seletor escolheu num agente ou no Roteador: guarda o pedido e grava o que vale, se mudou. */
        fun choose(
            key: String,
            asked: ModelSelection?,
            memory: PickerMemory,
            companies: List<ModelCompany>,
        ) {
            val kept = if (asked != null) memory.copy(effort = asked.effort) else memory
            mutableState.update { it.copy(memory = it.memory + (key to kept)) }
            val data = mutableState.value.data ?: return
            val sent = asked?.let { sentSelection(it, companies, memory) }
            if (sent != data.targetModel(key)) save(key, sent)
        }

        private fun save(
            key: String,
            model: ModelSelection?,
        ) {
            mutableState.update { it.copy(data = it.data?.withModel(key, model), unsaved = it.unsaved - key) }
            val turn = (latest[key] ?: 0) + 1
            latest[key] = turn
            val previous = queues[key]
            queues[key] =
                scope.launch {
                    previous?.join()
                    if (latest[key] != turn) return@launch
                    try {
                        if (key == ROUTER_TARGET) repository.setRouterModel(model) else repository.setAgentModel(key, model)
                        confirmed[key] = model
                    } catch (_: PersonAgentsException) {
                        if (latest[key] != turn) return@launch
                        mutableState.update { it.copy(data = it.data?.withModel(key, confirmed[key]), unsaved = it.unsaved + key) }
                    }
                }
        }

        /** Outra conta não herda os agentes, o que se pediu neles nem as gravações da anterior. */
        fun forget() {
            scope.coroutineContext.cancelChildren()
            queues.clear()
            latest.clear()
            confirmed.clear()
            mutableState.value = PersonAgentsState()
        }
    }
