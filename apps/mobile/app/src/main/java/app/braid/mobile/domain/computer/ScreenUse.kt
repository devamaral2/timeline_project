package app.braid.mobile.domain.computer

// A regra `usesComputerScreen` de `packages/contracts`, conferida por fixture.

private val SCREEN_TOOL = Regex("^(browser|desktop)_")

/** Uma ferramenta da tela chamada por um script do codemode. */
private val SCREEN_CALL_IN_SCRIPT = Regex("\\b(browser|desktop)_[a-z_]+[\\s\\p{Z}\\uFEFF]*\\(")

/** A chamada de ferramenta usa a tela do computador? [argsJson] são os argumentos como JSON. */
fun usesComputerScreen(
    toolName: String,
    argsJson: String?,
): Boolean = SCREEN_TOOL.containsMatchIn(toolName) || (argsJson != null && SCREEN_CALL_IN_SCRIPT.containsMatchIn(argsJson))
