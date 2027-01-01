package app.braid.mobile.ui.agentfile

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.agentfile.SummaryLine

/** O cabeçalho `---` de um arquivo de skill ou de agente, à parte do texto. */
@Composable
internal fun FileSummary(lines: List<SummaryLine>) {
    Column(
        Modifier
            .fillMaxWidth()
            .border(1.dp, hairlineColor(), RoundedCornerShape(12.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp)
            .semantics { contentDescription = "Sumário do arquivo" },
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        lines.forEach { line ->
            Text(
                buildAnnotatedString {
                    if (line.key != null) {
                        withStyle(SpanStyle(color = MaterialTheme.colorScheme.onSurfaceVariant)) { append("${line.key}:") }
                        line.value?.let { append(" $it") }
                    } else {
                        append(line.line)
                    }
                },
                color = MaterialTheme.colorScheme.onBackground,
                fontFamily = BraidMonoFont,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        }
    }
}
