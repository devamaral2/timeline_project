package app.braid.mobile.domain.agents

import app.braid.mobile.domain.chat.PickerTargetKind
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection

/** `receiver` recebe pedidos do Roteador; `checker` (Verificador) e `helper` (Subagente) trabalham por trás. */
enum class PersonAgentKind(
    val code: String,
) {
    Receiver("receiver"),
    Checker("checker"),
    Helper("helper"),
}

/** Um agente da pessoa (spec #509), com o que o seletor mostra e grava. */
data class PersonAgent(
    val id: String,
    val kind: PersonAgentKind,
    /** Qual dos prontos o agente é, quando é um. */
    val origin: String?,
    val name: String,
    val icon: String,
    /** Quando usar. */
    val whenToUse: String,
    /** `null`: segue a conversa (no Verificador, o modelo do app). */
    val model: ModelSelection?,
)

/** O que `GET /api/ai/agents` diz ao seletor: o modelo do Roteador, os provedores que ele aceita e os agentes. */
data class PersonAgents(
    /** O modelo do Roteador, que não tem esforço: aqui vai com "Médio". `null`: o do app. */
    val routerModel: ModelSelection?,
    /** Os que garantem a privacidade: os únicos do Roteador e do Verificador. */
    val privateProviders: List<ModelProvider>,
    /** Na ordem da tela: quem recebe pedidos e depois quem trabalha por trás. */
    val agents: List<PersonAgent>,
)

class PersonAgentsException(
    cause: Throwable,
) : Exception(cause)

interface PersonAgentsRepository {
    suspend fun list(): PersonAgents

    /** O modelo de um agente; `null` tira o modelo próprio. */
    suspend fun setAgentModel(
        id: String,
        model: ModelSelection?,
    )

    /** O modelo do Roteador; `null` volta ao do app. */
    suspend fun setRouterModel(model: ModelSelection?)
}

/** O que o seletor deixa um agente escolher depende do que ele faz. */
val PersonAgentKind.pickerKind: PickerTargetKind
    get() =
        when (this) {
            PersonAgentKind.Receiver -> PickerTargetKind.Agent
            PersonAgentKind.Checker -> PickerTargetKind.Checker
            PersonAgentKind.Helper -> PickerTargetKind.Helper
        }
