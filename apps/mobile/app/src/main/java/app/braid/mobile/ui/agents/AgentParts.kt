package app.braid.mobile.ui.agents

import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import app.braid.mobile.core.designsystem.BRAND_ART
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.domain.agents.ModelSummary
import app.braid.mobile.domain.chat.companyMarkId
import app.braid.mobile.domain.chat.providerMarkId
import app.braid.mobile.ui.picker.BrandMark
import app.braid.mobile.ui.picker.LINK_ICON

/** O logo do modelo de um agente; [withoutModel] mostra o elo em quem não tem modelo próprio (a ficha o usa). */
@Composable
internal fun ModelLogo(
    model: ModelSummary,
    size: Dp,
    withoutModel: Boolean = false,
) {
    val provider = model.provider
    val company = model.company
    when {
        company != null -> BrandMark(companyMarkId(company, BRAND_ART.keys), size)
        provider != null -> BrandMark(providerMarkId(provider.code, BRAND_ART.keys), size)
        withoutModel ->
            SvgIcon(LINK_ICON, modifier = Modifier.size(size), size = size, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
