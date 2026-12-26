package app.braid.mobile.domain.connections

/** O que a tela Conexões diz da chave do Composio: os textos de `lib/connections/key-texts.ts` do web. */
object ComposioKeyTexts {
    const val MISSING = "Falta a sua chave do Composio. Cole-a aqui para ver as contas que você já ligou e os serviços que dá para ligar."
    const val GET_KEY = "Pegar a chave no Composio"
    const val LOAD_FAILED = "Não foi possível falar com o servidor. Confira a internet e tente de novo."
    const val RETRY = "Tentar de novo"

    /** Com a chave em uso: a seção que a mostra, troca e remove. */
    const val TITLE = "Chave do Composio"
    const val SWAP = "Trocar"
    const val CLOSE_SWAP = "Cancelar"

    /** Onde o Composio mostra a chave do projeto. */
    const val URL = "https://dashboard.composio.dev/~/project/settings/api-keys"
}
