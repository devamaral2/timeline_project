package app.braid.mobile.ui.secret

/**
 * O segredo que a pessoa digitou e ainda não enviou. Vive só na memória do ViewModel (nunca em `rememberSaveable`,
 * `SavedStateHandle` ou no disco), e o `toString` o esconde: um estado impresso num log ou num erro não o mostra.
 */
data class SecretDraft(
    val value: String,
) {
    override fun toString(): String = "SecretDraft(oculto)"
}
