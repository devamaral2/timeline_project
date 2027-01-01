package app.braid.mobile.domain.agents

import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.chat.sentSelection
import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelSelection
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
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

/** Quem recebe pedidos e depois quem trabalha por trás, como o servidor devolve; o novo entra no fim do grupo dele. */
private fun List<PersonAgent>.with(agent: PersonAgent): List<PersonAgent> {
    if (any { it.id == agent.id }) return map { if (it.id == agent.id) agent else it }
    val behind = indexOfFirst { it.kind != PersonAgentKind.Receiver }
    return if (agent.kind == PersonAgentKind.Receiver && behind >= 0) {
        subList(0, behind) + agent + subList(behind, size)
    } else {
        this + agent
    }
}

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

        /** Quantas vezes a lista de agentes mudou por aqui: uma leitura que começou antes já vem velha. */
        private var changes = 0

        /** Lê os agentes de novo; até a resposta vale o que já foi lido. */
        fun load() {
            mutableState.update { it.copy(failed = false) }
            scope.launch {
                while (true) {
                    queues.values.toList().joinAll()
                    val before = latest.toMap()
                    val seen = changes
                    var data =
                        try {
                            repository.list()
                        } catch (_: PersonAgentsException) {
                            mutableState.update { it.copy(failed = true) }
                            return@launch
                        }
                    // Criar, salvar ou remover um agente no meio da leitura a deixa velha: lê outra vez.
                    if (seen != changes) continue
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
                    return@launch
                }
            }
        }

        // Criar, salvar e remover correm no escopo do app: sair da tela no meio não interrompe o pedido nem perde a resposta.

        suspend fun create(input: AgentInput): PersonAgent = scope.async { stored(repository.create(input)) }.await()

        suspend fun save(
            id: String,
            input: AgentInput,
        ): PersonAgent =
            scope
                .async {
                    // Um modelo escolhido pelo seletor ainda na fila não pode chegar depois da ficha.
                    queues[id]?.join()
                    stored(repository.update(id, input))
                }.await()

        suspend fun remove(id: String) =
            scope
                .async {
                    queues[id]?.join()
                    repository.remove(id)
                    confirmed.remove(id)
                    changed(id) { agents -> agents.filter { it.id != id } }
                }.await()

        suspend fun availableSkills(source: String): AvailableSkills = repository.availableSkills(source)

        /** Os arquivos do que a ficha abriu para ler (ADR 0108). */
        suspend fun files(target: ReadingTarget): List<ReadableFile> =
            shownFiles(
                target,
                when (target) {
                    is ReadingTarget.Skill -> repository.skillFiles(target.id)
                    is ReadingTarget.Agent -> repository.accessFiles(target.access)
                },
            )

        /** Instala, ou troca pela versão nova a que já estava (o id é o mesmo). */
        suspend fun installSkill(
            source: String,
            commit: String,
            path: String,
        ): SkillInstallation =
            scope
                .async {
                    repository.installSkill(source, commit, path).also { stored(it.skill) }
                }.await()

        /** Guarda a skill que a pessoa escreveu; com [id], troca o texto dela. */
        suspend fun writeSkill(
            id: String?,
            text: SkillText,
        ): InstalledSkill =
            scope
                .async {
                    (if (id == null) repository.createSkill(text) else repository.updateSkill(id, text)).also { stored(it) }
                }.await()

        suspend fun removeSkill(id: String) =
            scope
                .async {
                    repository.removeSkill(id)
                    changedSkills { skills -> skills.filter { it.id != id } }
                }.await()

        /** A skill nova ou mudada, na ordem do nome, como o servidor lista. */
        private fun stored(skill: InstalledSkill) =
            changedSkills { skills -> (skills.filter { it.id != skill.id } + skill).sortedBy { it.name } }

        /** As skills da pessoa mudam na hora; uma leitura que começou antes já vem velha. */
        private fun changedSkills(skills: (List<InstalledSkill>) -> List<InstalledSkill>) {
            changes += 1
            mutableState.update { it.copy(data = it.data?.let { data -> data.copy(skills = skills(data.skills)) }) }
        }

        private fun stored(agent: PersonAgent): PersonAgent {
            confirmed[agent.id] = agent.model
            changed(agent.id) { it.with(agent) }
            return agent
        }

        /** A mudança aparece já, e a releitura (por trás) traz os removidos e os exemplos; se ela falhar, vale o que está na tela. */
        private fun changed(
            key: String,
            agents: (List<PersonAgent>) -> List<PersonAgent>,
        ) {
            changes += 1
            latest[key] = (latest[key] ?: 0) + 1
            mutableState.update {
                it.copy(
                    data = it.data?.let { data -> data.copy(agents = agents(data.agents)) },
                    unsaved =
                        it.unsaved - key,
                )
            }
            load()
        }

        /** O que a pessoa pediu num alvo (nível, conexão, chaves), que volta quando o seletor dele abre de novo. */
        fun remember(
            key: String,
            memory: PickerMemory,
        ) {
            mutableState.update { it.copy(memory = it.memory + (key to memory)) }
        }

        /** O que o seletor escolheu num agente ou no Roteador: guarda o pedido e grava o que vale, se mudou. */
        fun choose(
            key: String,
            asked: ModelSelection?,
            memory: PickerMemory,
            companies: List<ModelCompany>,
        ) {
            remember(key, if (asked != null) memory.copy(effort = asked.effort) else memory)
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
