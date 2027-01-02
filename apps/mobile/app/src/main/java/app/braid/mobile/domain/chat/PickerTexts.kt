package app.braid.mobile.domain.chat

import java.util.Locale

/** Os textos do seletor de modelo (`PICKER_TEXTS` do web). */
object PickerTexts {
    const val DIALOG = "Escolha do modelo"
    const val CLOSE = "Fechar"
    const val CONVERSATION = "Conversa"
    const val CONVERSATION_WHEN = "Responde no chat"
    const val ROUTER = "Roteador"
    const val ROUTER_WHEN = "Escolhe quem faz cada pedido"

    /** O nome de um agente que ainda não tem um. */
    const val NEW_AGENT = "Novo agente"
    const val MENU = "Agente"
    const val CLOSE_MENU = "Fechar o menu"
    const val AGENTS_LOADING = "Carregando..."
    const val AGENTS_FAILED = "Não deu para carregar os agentes."
    const val RETRY = "Tentar de novo"
    const val CREATE_AGENT = "Criar agente"
    const val SAVE_FAILED = "Não deu para guardar o modelo. Tente de novo."
    const val FOLLOW_CONVERSATION = "Igual à conversa"
    const val APP_MODEL = "Modelo do app"
    const val OF_CONVERSATION = "da conversa"
    const val PROVIDERS = "Provedores"

    /** O botão no fim da faixa: leva à página Provedores. */
    const val ADD_PROVIDER = "Novo provedor"
    const val FAVORITES = "Favoritos"
    const val NO_FAVORITES = "Nenhum favorito ainda. Toque na estrela de um modelo para ele aparecer aqui."
    const val CONNECTIONS = "Por qual conexão"
    const val RESULTS = "Resultados"
    const val SEARCH = "Buscar modelo"
    const val CLEAR_SEARCH = "Limpar a busca"
    const val NO_RESULTS = "Nenhum modelo com esse nome."
    const val EFFORT = "Esforço"
    const val THINKS = "pensa antes"
    const val DOES_NOT_THINK = "sem pensar antes"
    const val PRIVACY = "Por privacidade, aqui só valem os modelos pelo OpenRouter."
    const val NO_EFFORT = "Este modelo não tem ajuste de esforço."
    const val UNAVAILABLE = "Este modelo não está disponível agora. Escolha outro."
    const val THINK = "Pensar antes de responder"
    const val THINK_HINT = "Mais lento"
    const val ULTRACODE = "Ultracode"
    const val ULTRACODE_HINT = "Vários agentes por tarefa"
    const val FAST = "Modo rápido"
    const val FAST_HINT = "Gasta créditos à parte"
    const val NO_DATA_COLLECTION = "Não coletar meus dados"
    const val NO_DATA_COLLECTION_HINT = "Menos provedores atendem"

    fun switchAgent(name: String) = "Trocar o agente, agora: $name"

    fun editAgent(name: String) = "Editar $name"

    fun modelCount(count: Int) = if (count == 1) "1 modelo" else "$count modelos"

    fun favorite(name: String) = "Favoritar: $name"

    fun unfavorite(name: String) = "Tirar dos favoritos: $name"

    /** O modelo grátis: a estrela dele não se tira. */
    fun pinned(name: String) = "Sempre nos favoritos: $name"

    fun searchPlaceholder(total: Int) = "Buscar em ${modelCount(total)}"

    fun follows(level: String) = if (level.isEmpty()) "Segue a conversa." else "Segue a conversa: $level."

    fun level(label: String) = "esforço ${label.lowercase(Locale.ROOT)}"

    fun alwaysEffort(label: String) = "Este modelo trabalha sempre com esforço ${label.lowercase(Locale.ROOT)}."
}
