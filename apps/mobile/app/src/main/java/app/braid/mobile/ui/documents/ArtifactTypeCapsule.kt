package app.braid.mobile.ui.documents

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.braid.mobile.core.designsystem.TypeCapsule
import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.artifact.artifactTypeHue
import app.braid.mobile.domain.artifact.artifactTypeName

/**
 * A cápsula de tipo do artefato (`ArtifactTypeCapsule` do web): 20×20 em OKLCH, com a letra A na nota. O tipo que o app não
 * conhece (ou que o contrato não diz) sai na cápsula neutra, com o nome "Artefato"; o registro de um tipo da pessoa leva o
 * nome, o desenho e a cor dele.
 */
@Composable
fun ArtifactTypeCapsule(
    artifact: Artifact,
    modifier: Modifier = Modifier,
) {
    TypeCapsule(
        hue = artifactTypeHue(artifact),
        label = artifactTypeName(artifact),
        glyph = DocumentIcons.capsuleGlyph(artifact),
        modifier = modifier,
    )
}
