package app.braid.mobile.ui.externalwrite

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.externalwrite.DECISION_FAILED_TEXT
import app.braid.mobile.domain.externalwrite.ExternalWrite
import app.braid.mobile.domain.externalwrite.ExternalWriteDecision
import app.braid.mobile.domain.externalwrite.ExternalWriteField
import app.braid.mobile.domain.externalwrite.ExternalWriteStatus
import app.braid.mobile.domain.externalwrite.NOTHING_ALLOWED_TEXT
import app.braid.mobile.domain.externalwrite.READ_OUTSIDE_WARNING
import app.braid.mobile.domain.externalwrite.WRITES_LOAD_FAILED_TEXT
import app.braid.mobile.domain.externalwrite.alwaysAllowHint
import app.braid.mobile.domain.externalwrite.eyebrowText
import app.braid.mobile.domain.externalwrite.isLongValue
import app.braid.mobile.domain.externalwrite.statusText
import app.braid.mobile.domain.externalwrite.text

/** As linhas do valor recolhido (os 108px do web). */
private const val COLLAPSED_LINES = 6

private val CardShape = RoundedCornerShape(14.dp)
private val BoxShape = RoundedCornerShape(8.dp)

/** O que a pessoa faz num cartão. */
data class ExternalWriteActions(
    val decide: (String, ExternalWriteDecision) -> Unit = { _, _ -> },
    val dismissWarning: (String) -> Unit = {},
)

/** Os cartões de [requests], um embaixo do outro; sem pedido, nada. */
@Composable
internal fun ExternalWriteCards(
    requests: List<ExternalWrite>,
    state: ExternalWritesState,
    actions: ExternalWriteActions,
    modifier: Modifier = Modifier,
) {
    if (requests.isEmpty()) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (request in requests) ExternalWriteCard(request, state.card(request.id), actions)
    }
}

/**
 * O cartão do pedido (`ExternalWriteCard` do web): a ação, o destino e cada parâmetro inteiro, em texto puro e sem
 * markdown, porque o que está ali é o que vai ser enviado.
 */
@Composable
private fun ExternalWriteCard(
    request: ExternalWrite,
    state: ExternalWriteCardState,
    actions: ExternalWriteActions,
) {
    val scheme = MaterialTheme.colorScheme
    val pending = request.status == ExternalWriteStatus.Pending
    Column(
        Modifier
            .fillMaxWidth()
            .background(scheme.surface, CardShape)
            .border(1.dp, if (pending) braidTokens().warning.copy(alpha = 0.45f) else scheme.outline, CardShape)
            .padding(horizontal = 14.dp, vertical = 12.dp)
            .semantics { contentDescription = request.action },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            eyebrowText(request.service),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 11.5.sp,
            lineHeight = 16.sp,
        )
        Text(request.action, color = scheme.onSurface, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
        if (request.readOutside) WarningBox(READ_OUTSIDE_WARNING)
        request.fields.forEachIndexed { index, field -> Field("${request.id}:$index", field) }
        val warning = state.warning
        val status = request.statusText()
        when {
            status != null -> StatusLine(status, request.status)
            warning != null -> {
                WarningBox(warning.text, alert = true)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    PrimaryButton("Liberar mesmo assim", !state.deciding) {
                        actions.decide(request.id, ExternalWriteDecision.AllowConfirmed)
                    }
                    BraidPill("Cancelar", onClick = { actions.dismissWarning(request.id) }, enabled = !state.deciding)
                }
            }
            else -> Buttons(request, state.deciding, actions)
        }
        request.detail?.let { Detail(it) }
        if (state.nothingAllowed && request.status != ExternalWriteStatus.Expired) FailureLine(NOTHING_ALLOWED_TEXT)
        if (state.failed) FailureLine(DECISION_FAILED_TEXT)
    }
}

@Composable
private fun Buttons(
    request: ExternalWrite,
    deciding: Boolean,
    actions: ExternalWriteActions,
) {
    val allow = request.alwaysAllow
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PrimaryButton("Aprovar", !deciding) { actions.decide(request.id, ExternalWriteDecision.Approve) }
        BraidPill("Recusar", onClick = { actions.decide(request.id, ExternalWriteDecision.Reject) }, enabled = !deciding)
        if (allow != null) {
            BraidPill(
                "Sempre permitir neste repositório",
                onClick = { actions.decide(request.id, ExternalWriteDecision.Allow) },
                enabled = !deciding,
            )
        }
    }
    if (allow != null) {
        Text(alwaysAllowHint(allow), color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp, lineHeight = 17.sp)
    }
}

@Composable
private fun PrimaryButton(
    text: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(percent = 50)
    Box(
        Modifier
            .defaultMinSize(minHeight = 40.dp)
            .alpha(if (enabled) 1f else 0.6f)
            .clip(shape)
            .background(scheme.primary)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, color = scheme.onPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun Field(
    key: String,
    field: ExternalWriteField,
) {
    val scheme = MaterialTheme.colorScheme
    val long = isLongValue(field.value)
    var expanded by rememberSaveable(key) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(field.label, color = scheme.onSurfaceVariant, fontSize = 12.sp, lineHeight = 16.sp)
        Text(
            field.value,
            color = scheme.onSurface,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            maxLines = if (long && !expanded) COLLAPSED_LINES else Int.MAX_VALUE,
            overflow = TextOverflow.Ellipsis,
        )
        if (long) {
            Text(
                if (expanded) "Ver menos" else "Ver tudo",
                modifier =
                    Modifier
                        .defaultMinSize(minHeight = 32.dp)
                        .clickable(role = Role.Button) { expanded = !expanded }
                        .padding(vertical = 6.dp)
                        .semantics { stateDescription = if (expanded) "aberto" else "fechado" },
                color = scheme.onSurface,
                fontSize = 12.sp,
                textDecoration = TextDecoration.Underline,
            )
        }
    }
}

@Composable
private fun WarningBox(
    text: String,
    alert: Boolean = false,
) {
    val amber = braidTokens().warning
    Text(
        text,
        modifier =
            Modifier
                .fillMaxWidth()
                .background(amber.copy(alpha = 0.09f), BoxShape)
                .border(1.dp, amber.copy(alpha = 0.45f), BoxShape)
                .padding(horizontal = 10.dp, vertical = 8.dp)
                .semantics { if (alert) liveRegion = LiveRegionMode.Assertive },
        color = amber,
        fontSize = 12.5.sp,
        lineHeight = 18.sp,
    )
}

@Composable
private fun StatusLine(
    text: String,
    status: ExternalWriteStatus,
) {
    val color: Color =
        when (status) {
            ExternalWriteStatus.Done -> braidTokens().success
            ExternalWriteStatus.Failed -> MaterialTheme.colorScheme.error
            ExternalWriteStatus.Unknown -> braidTokens().warning
            else -> MaterialTheme.colorScheme.onSurfaceVariant
        }
    Text(
        text,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        color = color,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        fontWeight = FontWeight.SemiBold,
    )
}

/** O que o serviço respondeu: rola dentro do cartão quando é grande. */
@Composable
private fun Detail(text: String) {
    Box(
        Modifier
            .fillMaxWidth()
            .border(1.dp, hairlineColor(), BoxShape)
            .heightIn(max = 180.dp)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Text(
            text,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 18.sp,
        )
    }
}

@Composable
private fun FailureLine(text: String) {
    Text(
        text,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
        color = MaterialTheme.colorScheme.error,
        fontSize = 12.sp,
        lineHeight = 18.sp,
    )
}

/** A falha ao ler os pedidos, para onde a pessoa está esperando um. */
@Composable
internal fun ExternalWritesFailure(onRetry: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = Alignment.Start) {
        Text(
            WRITES_LOAD_FAILED_TEXT,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
            color = MaterialTheme.colorScheme.error,
            fontSize = 13.sp,
            lineHeight = 18.sp,
        )
        BraidPill("Tentar de novo", onClick = onRetry)
    }
}
