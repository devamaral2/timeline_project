package app.braid.mobile.data.artifacts

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.project.Project
import app.braid.mobile.support.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** O projeto que o artefato traz (ADR 0028): o app o lê do contrato, e o global não tem nenhum. */
class ArtifactProjectDtoTest {
    private fun artifact(name: String) = BraidJson.decodeFromString(ArtifactDto.serializer(), Fixtures.text(name)).toDomain()

    @Test
    fun `an artifact with an owner carries its project`() {
        val timeline = Project(id = "project-timeline", name = "timeline_project", personal = false, glyph = "sun", hue = 227)

        assertEquals(timeline, artifact("documents-detail-text-in-project").project)
    }

    @Test
    fun `a global artifact has no project`() {
        assertNull(artifact("documents-detail-text-global").project)
    }
}
