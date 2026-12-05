package app.braid.mobile.domain.deploy

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.deploy.DeployRunDto
import app.braid.mobile.data.deploy.toDomain
import app.braid.mobile.support.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

/** As frases que a tela escreve (e o leitor de tela lê) para cada sessão e etapa, no desenho aprovado: "estado · feitas/total etapas". */
class DeployLabelsTest {
    private val now = Instant.parse("2026-12-04T13:03:05.000Z")

    private fun run(name: String): DeployRun = BraidJson.decodeFromString(DeployRunDto.serializer(), Fixtures.text(name)).toDomain()

    @Test
    fun `a session line says its state and how many of its steps are done`() {
        val running = run("deploy-run-running").sessions
        assertEquals("feito · 2/2 etapas", deploySessionMeta(running[0]))
        assertEquals("executando · 0/2 etapas", deploySessionMeta(running[1]))
        assertEquals("na fila · 0/2 etapas", deploySessionMeta(running[2]))
        assertEquals("falhou · 2/2 etapas", deploySessionMeta(run("deploy-run-failed").sessions[1]))
    }

    @Test
    fun `a session with one step is singular`() {
        val single = run("deploy-run-interrupted").sessions[1]

        assertEquals("na fila · 0/1 etapa", deploySessionMeta(single))
    }

    @Test
    fun `a session name for the screen reader is its title, its line and its duration, as the web button reads`() {
        val checks = run("deploy-run-running").sessions[0]

        assertEquals("Verificações feito · 2/2 etapas 1 min 05 s", deploySessionAccessibleName(checks, now))
        assertEquals("Publicação e deploy na fila · 0/2 etapas", deploySessionAccessibleName(run("deploy-run-running").sessions[2], now))
    }

    @Test
    fun `a step name for the screen reader is its name, its remark, its word and its duration`() {
        val failed = run("deploy-run-failed").sessions[1].steps
        val running = run("deploy-run-running").sessions[1].steps[0]

        assertEquals("unit 3 testes falharam falhou 6 min 00 s", deployStepAccessibleName(failed[0], now))
        assertEquals("build interrompida 6 min 00 s", deployStepAccessibleName(failed[1], now))
        assertEquals("unit executando 1 min 45 s", deployStepAccessibleName(running, now))
        assertEquals("deploy pulada", deployStepAccessibleName(run("deploy-run-failed").sessions[2].steps[0], now))
    }
}
