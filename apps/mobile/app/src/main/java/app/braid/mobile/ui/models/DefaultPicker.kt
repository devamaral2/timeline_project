package app.braid.mobile.ui.models

import androidx.compose.runtime.Composable
import app.braid.mobile.domain.chat.PickerTarget
import app.braid.mobile.domain.chat.PickerTargetKind
import app.braid.mobile.domain.providers.ModelsTexts
import app.braid.mobile.ui.picker.ModelPickerSheet
import app.braid.mobile.ui.picker.SheetTarget

/** O seletor de "Trocar": o modelo padrão da pessoa, gravado só quando a folha fecha com uma escolha. */
@Composable
internal fun DefaultPicker(
    state: ModelsUiState,
    viewModel: ModelsViewModel,
) {
    val picking = state.picking ?: return
    val picker = state.selector.picker ?: return
    ModelPickerSheet(
        target = SheetTarget("default", PickerTarget(PickerTargetKind.Default, ModelsTexts.IN_USE, "conversation")),
        options = picker.options,
        privateProviders =
            state.agents.data
                ?.privateProviders
                .orEmpty(),
        asked = picking.asked,
        memory = picking.memory,
        conversation = null,
        favorites = picker.favorites,
        error = null,
        menu = null,
        onChange = viewModel::pick,
        onToggleFavorite = viewModel::toggleFavorite,
        onClose = viewModel::closePicker,
    )
}
