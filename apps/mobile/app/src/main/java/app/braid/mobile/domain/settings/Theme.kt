package app.braid.mobile.domain.settings

import kotlinx.coroutines.flow.Flow

/** A escolha manual de tema: Névoa (claro), Noite (escuro) ou Preto (escuro de fundo puro). Sem escolha, o sistema decide. */
enum class ThemeChoice(
    val code: String,
) {
    Light("light"),
    Dark("dark"),
    Black("black"),
    ;

    companion object {
        /** O valor que o web guarda em `braid-theme`; ausente ou desconhecido deixa o sistema decidir. */
        fun fromCode(code: String?): ThemeChoice? = entries.firstOrNull { it.code == code }
    }
}

/** Se a tela fica escura: a escolha manda; sem escolha, vale o esquema do sistema. O Preto é escuro. */
fun ThemeChoice?.isDark(systemDark: Boolean): Boolean =
    when (this) {
        ThemeChoice.Dark, ThemeChoice.Black -> true
        ThemeChoice.Light -> false
        null -> systemDark
    }

/** Se a paleta é a do Preto: só a escolha manual a traz, o esquema do sistema nunca. */
fun ThemeChoice?.isBlack(): Boolean = this == ThemeChoice.Black

interface ThemeRepository {
    /** A escolha guardada, ou `null` enquanto o sistema decide. */
    val choice: Flow<ThemeChoice?>

    suspend fun select(choice: ThemeChoice)
}
