package app.braid.mobile.domain.chat

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.ClaudeCommandsDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import org.junit.Assert.assertEquals
import org.junit.Test

/** Os comandos `/` do Claude Code da assinatura (ADR 0037) contra o que as funções do web devolveram para as mesmas entradas. */
class ClaudeCommandsTest {
    private val commands: List<ClaudeCommand> =
        BraidJson.decodeFromString(ClaudeCommandsDto.serializer(), Fixtures.text("chat-claude-commands")).commands.map { it.toDomain() }

    private fun named(name: String) = commands.single { it.name == name }

    @Test
    fun `the commands answer of the API decodes with the aliases and the argument hints`() {
        assertEquals(7, commands.size)
        assertEquals(listOf("usage"), named("cost").aliases)
        assertEquals("<optional custom summarization instructions>", named("compact").argumentHint)
        assertEquals("", named("hermes").description)
    }

    @Test
    fun `the Claude Code commands match the typed name as the web matches them`() {
        for (case in fixtureCases("chat-functions", "parseClaudeCommand")) {
            assertEquals(case.toString(), case.resultStrings, parseClaudeCommand(case.string(0), commands).map { it.name })
        }
    }

    @Test
    fun `the whole name or an alias sends, as the web decides`() {
        for (case in fixtureCases("chat-functions", "isWholeClaudeCommand")) {
            assertEquals(case.toString(), case.resultBoolean, isWholeClaudeCommand(case.string(0), named(case.string(1))))
        }
    }

    @Test
    fun `the app commands come first, then Claude Code's, and a whole name goes to the top`() {
        val context = named("context")
        val compact = named("compact")
        assertEquals(
            listOf(ChatCommandItem.App(ChatCommand.Settings), ChatCommandItem.Claude(compact), ChatCommandItem.Claude(context)),
            commandItems("/co", listOf(ChatCommand.Settings), listOf(compact, context)),
        )
        assertEquals(
            listOf(ChatCommandItem.Claude(context), ChatCommandItem.App(ChatCommand.Settings), ChatCommandItem.Claude(compact)),
            commandItems("/context", listOf(ChatCommand.Settings), listOf(compact, context)),
        )
        assertEquals(
            listOf(ChatCommandItem.App(ChatCommand.Task), ChatCommandItem.App(ChatCommand.Search)),
            commandItems(" /tarefa ", listOf(ChatCommand.Search, ChatCommand.Task), emptyList()),
        )
    }

    @Test
    fun `sending with the list open runs an app command, completes a partial Claude name and sends a whole one`() {
        val cost = named("cost")
        assertEquals(CommandSubmit.Run(ChatCommand.Task), commandSubmit(ChatCommandItem.App(ChatCommand.Task), "/tar"))
        assertEquals(CommandSubmit.Complete("/cost "), commandSubmit(ChatCommandItem.Claude(cost), "/co"))
        assertEquals(CommandSubmit.Send, commandSubmit(ChatCommandItem.Claude(cost), "/cost"))
        assertEquals(CommandSubmit.Send, commandSubmit(ChatCommandItem.Claude(cost), "/usage"))
        assertEquals(CommandSubmit.Send, commandSubmit(null, "oi"))
    }
}
