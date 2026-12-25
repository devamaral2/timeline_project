package app.braid.mobile.domain.connections

/** O serviço do Composio no vault. */
const val COMPOSIO_SERVICE = "composio"

/** O que a tela Conexões diz sem uma chave do Composio em uso: os textos de `lib/connections/key-texts.ts` do web. */
object ComposioKeyTexts {
    const val MISSING = "Falta a sua chave do Composio. Cole-a aqui para ver as contas que você já ligou e os serviços que dá para ligar."
    const val GET_KEY = "Pegar a chave no Composio"
    const val LOAD_FAILED = "Não foi possível falar com o servidor. Confira a internet e tente de novo."
    const val RETRY = "Tentar de novo"

    /** Onde o Composio mostra a chave do projeto. */
    const val URL = "https://dashboard.composio.dev/~/project/settings/api-keys"
}
