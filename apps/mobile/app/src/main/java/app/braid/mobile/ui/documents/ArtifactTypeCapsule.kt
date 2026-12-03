package app.braid.mobile.ui.documents

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.braid.mobile.core.designsystem.TypeCapsule
import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.artifact.artifactTypeHue
import app.braid.mobile.domain.artifact.artifactTypeName

/**
 * A cápsula de tipo do artefato (`ArtifactTypeCapsule` do web): 20×20 em OKLCH, com a letra A na nota. O tipo que o app não
 * conhece (ou que o contrato não diz) sai na cápsula neutra, com o nome "Artefato".
 */
@Composable
fun ArtifactTypeCapsule(
    typeCode: String,
    modifier: Modifier = Modifier,
) {
    TypeCapsule(
        hue = artifactTypeHue(typeCode),
        label = artifactTypeName(typeCode),
        glyph = DocumentIcons.glyph(ArtifactType.fromCode(typeCode)),
        modifier = modifier,
    )
}
