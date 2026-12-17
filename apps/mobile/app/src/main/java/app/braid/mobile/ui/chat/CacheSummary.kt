package app.braid.mobile.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.chat.CacheMetricRow
import app.braid.mobile.domain.chat.formatCacheLine
import app.braid.mobile.domain.chat.formatCacheMetricsRows
import app.braid.mobile.domain.request.TurnCacheSummary
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.OffsetDateTime

/** Atualiza o relógio uma vez por segundo apenas enquanto houver um prazo futuro para contar. */
@Composable
internal fun rememberCacheClock(
    expiresAt: String?,
    active: Boolean,
): Long {
    var nowMs by remember(expiresAt, active) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(expiresAt, active) {
        nowMs = System.currentTimeMillis()
        if (!active || expiresAt == null) return@LaunchedEffect
        val targetMs =
            runCatching { OffsetDateTime.parse(expiresAt).toInstant().toEpochMilli() }
                .recoverCatching { Instant.parse(expiresAt).toEpochMilli() }
                .getOrNull() ?: return@LaunchedEffect
        while (System.currentTimeMillis() < targetMs) {
            delay(1_000L)
            nowMs = System.currentTimeMillis()
        }
    }
    return nowMs
}

/** O contorno comum dos cards da aba Processo: cantos, fundo suave e filete. */
@Composable
private fun cardModifier(contentDesc: String): Modifier {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val shape = RoundedCornerShape(10.dp)
    return Modifier
        .fillMaxWidth()
        .clip(shape)
        .background(scheme.surfaceVariant.copy(alpha = 0.28f))
        .border(1.dp, tokens.hairline, shape)
        .semantics { contentDescription = contentDesc }
}

/** Card em grade de duas colunas usado para "Dados gerais" na aba Processo. */
@Composable
internal fun MetricCard(
    title: String,
    contentDesc: String,
    rows: List<CacheMetricRow>,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier
            .then(cardModifier(contentDesc))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            text = title,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        MetricGrid(rows)
    }
}

@Composable
private fun MetricGrid(rows: List<CacheMetricRow>) {
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (pair in rows.chunked(2)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                for (item in pair) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            text = item.label,
                            fontSize = 10.sp,
                            color = scheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = item.value,
                            fontSize = 11.sp,
                            lineHeight = 15.sp,
                            fontFamily = BraidMonoFont,
                            color = scheme.onBackground,
                        )
                    }
                }
                if (pair.size == 1) {
                    Box(Modifier.weight(1f))
                }
            }
        }
    }
}

/**
 * O cache da consulta como gaveta na aba Processo: fechada, uma linha com o estado, o que ficou em cache, a economia e
 * a expiração (`formatCacheLine`); aberta, todos os dados em grade. O estado fica com o turno, então a atualização do
 * pedido não a fecha.
 */
@Composable
internal fun CacheDetails(
    cache: TurnCacheSummary,
    live: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    var open by rememberSaveable { mutableStateOf(false) }
    val nowMs = rememberCacheClock(cache.expiresAt, live)

    Column(modifier.then(cardModifier("Detalhes do cache da consulta"))) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button) { open = !open }
                    .semantics { stateDescription = if (open) "aberto" else "fechado" }
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = "Cache da consulta",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = scheme.onSurfaceVariant,
                )
                Text(
                    text = formatCacheLine(cache, nowMs, live),
                    fontSize = 11.sp,
                    lineHeight = 15.sp,
                    fontFamily = BraidMonoFont,
                    color = scheme.onBackground,
                )
            }
            SvgIcon(
                BraidIcons.chevronRight,
                size = 14.dp,
                color = scheme.outlineVariant,
                strokeWidth = 2f,
                modifier = Modifier.rotate(if (open) 90f else 0f),
            )
        }
        if (open) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp)
                    .height(1.dp)
                    .background(tokens.hairline),
            )
            Box(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                MetricGrid(formatCacheMetricsRows(cache, nowMs, live))
            }
        }
    }
}
