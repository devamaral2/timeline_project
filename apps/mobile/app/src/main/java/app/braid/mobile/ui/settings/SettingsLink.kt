package app.braid.mobile.ui.settings

import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.domain.accesskey.AccessKeyTexts
import app.braid.mobile.domain.computer.ComputerTexts
import app.braid.mobile.domain.providers.ProvidersTexts
import app.braid.mobile.domain.vault.VaultTexts

/**
 * As linhas das Configurações que abrem uma tela própria, na ordem do web (`settings-view.tsx`). Uma tela nova é uma
 * entrada aqui e a rota dela no `AppNavHost`.
 */
enum class SettingsLink(
    val label: String,
    val detail: String,
    val icon: List<SvgPart>,
) {
    Computer(ComputerTexts.TITLE, ComputerTexts.SETTINGS_HINT, SettingsIcons.monitor),
    Connections("Conexões", "Contas ligadas no Composio para os agentes", SettingsIcons.plug),
    AccessKeys(AccessKeyTexts.TITLE, AccessKeyTexts.SETTINGS_HINT, SettingsIcons.key),
    Providers(ProvidersTexts.TITLE, ProvidersTexts.SETTINGS_HINT, SettingsIcons.sparkles),
    Vault(VaultTexts.TITLE, VaultTexts.SETTINGS_HINT, SettingsIcons.vault),
}
