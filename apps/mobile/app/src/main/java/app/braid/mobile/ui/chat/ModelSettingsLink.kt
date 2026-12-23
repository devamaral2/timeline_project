package app.braid.mobile.ui.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.domain.chat.MODEL_SETTINGS_LINK_TEXT

/**
 * O atalho para a página "Modelos e agentes" nos erros do modelo da pessoa (chave apagada ou recusada, modelo aposentado), na falta
 * de provedor e na execução que falhou assim: é lá que a pessoa liga o provedor, troca a chave e escolhe o modelo padrão
 * (`MODEL_SETTINGS_LINK_TEXT` do web).
 */
@Composable
fun ModelSettingsLink(
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier.heightIn(min = 44.dp).clickable(role = Role.Button, onClick = onOpen),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            text = MODEL_SETTINGS_LINK_TEXT,
            color = MaterialTheme.colorScheme.primary,
            fontSize = 13.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}
