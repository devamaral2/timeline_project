package app.braid.mobile.domain.chat

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.requests.ClaudeCommandsDto
import app.braid.mobile.data.requests.PersonCommandsDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.domain.project.Project
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.fixtureCases
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A lista da barra "/" (ADR 0106) contra o contrato e contra o que as funções do web devolveram para as mesmas entradas. */
class CommandListTest {
    private val person: List<PersonCommand> =
        BraidJson
            .decodeFromString(PersonCommandsDto.serializer(), Fixtures.text("chat-person-commands"))
            .commands
            .mapNotNull { it.toDomain() }
    private val claude: List<ClaudeCommand> =
        BraidJson.decodeFromString(ClaudeCommandsDto.serializer(), Fixtures.text("chat-claude-commands")).commands.map { it.toDomain() }
    private val projects = listOf(project("p1", "diario"), project("p2", "Braid"), project("p3", "Casa nova"))

    private fun project(
        id: String,
        name: String,
    ) = Project(id = id, name = name, personal = false)

    private fun cases(function: String) = fixtureCases("chat-functions", function)

    private fun JsonObject.text(name: String) = (get(name) as? JsonPrimitive)?.content

    private fun JsonObject.flag(name: String) = get(name)?.jsonPrimitive?.boolean ?: false

    private fun JsonElement.strings() = jsonArray.map { it.jsonPrimitive.content }

    private fun named(name: String) = person.single { it.name == name }

    @Test
    fun `the app commands and the themes are the ones of the contract, in its order`() {
        val contract = Fixtures.json("chat-app-commands").jsonObject
        val commands = (contract.getValue("commands") as JsonArray).map { it.jsonObject }
        assertEquals(commands.map { it.text("id") }, ChatCommand.entries.map { it.code })
        for ((expected, command) in commands.zip(ChatCommand.entries)) {
            assertEquals(expected.text("slug"), command.slug)
            assertEquals(expected.getValue("aliases").strings(), command.aliases)
            assertEquals(expected.text("label"), command.label)
            assertEquals(expected.text("hint"), command.hint)
            assertEquals(command.slug, expected.flag("shortcut"), command.shortcut)
            assertEquals(command.slug, expected.flag("takesText"), command.takesText)
            assertEquals(command.slug, expected.flag("sends"), command.sends)
            assertEquals(command.slug, expected.text("chooses"), command.chooses?.name?.lowercase())
        }
        assertEquals(
            (contract.getValue("themes") as JsonArray).map { it.jsonObject }.map {
                CommandOption(it.text("value").orEmpty(), it.text("label").orEmpty(), it["aliases"]?.strings().orEmpty())
            },
            THEME_OPTIONS,
        )
    }

    @Test
    fun `the answer of the API decodes with the agents of each command`() {
        assertEquals(6, person.size)
        assertEquals(listOf(CommandAgent("ag-programmer", "Programador", "code")), named("tdd").agents)
        assertEquals(listOf("gmail"), named("email").aliases)
        assertEquals(PersonCommandSource.Mcp, named("context7").source)
        assertEquals(emptyList<CommandAgent>(), named("compact").agents)
    }

    @Test
    fun `a command of a source this app does not know is left out`() {
        val answer = """{"commands":[{"name":"x","source":"novo","label":"X","description":"","argumentHint":"","agents":[]}]}"""
        assertNull(
            BraidJson
                .decodeFromString(PersonCommandsDto.serializer(), answer)
                .commands
                .single()
                .toDomain(),
        )
    }

    @Test
    fun `the list shows the rows the web shows, in its groups and order`() {
        for (case in cases("commandItems")) {
            val input = case.string(0)
            val sources =
                CommandSources(
                    app = appCommandsFor(signedIn = true, modelMode = false),
                    person = person,
                    claude = if (case.args[1].jsonPrimitive.boolean) claude else emptyList(),
                    projects = projects,
                )
            val expected = case.result.jsonArray.map { it.jsonObject }
            val rows = commandItems(input, sources)
            assertEquals(case.args.toString(), expected.map { it.text("kind") to it.text("name") }, rows.map { kindOf(it) to nameOf(it) })
            assertEquals(case.args.toString(), expected.map { it.text("group") }, rows.map { it.group })
            assertEquals(case.args.toString(), expected.map { it.text("completed") }, rows.map(::completedCommand))
            assertEquals(case.args.toString(), expected.map { it.flag("whole") }, rows.map { isWholeCommand(input, it) })
        }
    }

    private fun kindOf(item: ChatCommandItem) =
        when (item) {
            is ChatCommandItem.App -> "app"
            is ChatCommandItem.Option -> "option"
            is ChatCommandItem.Person -> "person"
            is ChatCommandItem.Claude -> "claude"
        }

    private fun nameOf(item: ChatCommandItem) =
        when (item) {
            is ChatCommandItem.App -> item.command.slug
            is ChatCommandItem.Option -> item.option.value
            is ChatCommandItem.Person -> item.command.name
            is ChatCommandItem.Claude -> item.command.name
        }

    @Test
    fun `the app commands depend on the account and on the model mode, as in the web`() {
        for (case in cases("appCommandsFor")) {
            val (signedIn, modelMode) = case.args.map { it.jsonPrimitive.boolean }
            assertEquals(case.toString(), case.resultStrings, appCommandsFor(signedIn, modelMode).map { it.code })
        }
    }

    @Test
    fun `the person's commands follow who reads the next message, as in the web`() {
        for (case in cases("personCommandsFor")) {
            val reader = CommandReader.entries.single { it.name.lowercase() == case.string(0) }
            assertEquals(case.toString(), case.resultStrings, personCommandsFor(person, reader).map { it.name })
        }
    }

    @Test
    fun `the agents that answer a command are named as the web names them`() {
        for (case in cases("commandOwnersText")) {
            val command = personCommandOf(case.string(0), person)
            assertEquals(
                case.toString(),
                (case.result as JsonPrimitive).takeIf { it.isString }?.content,
                command?.let { commandOwnersText(it.agents) },
            )
        }
    }

    @Test
    fun `a command of the person stays at the start of a message with a free window`() {
        for (case in cases("messageWithWindow")) {
            assertEquals(
                case.toString(),
                case.resultString,
                messageWithWindow(freeWindowOf(case.args[0].jsonObject), case.string(1)),
            )
        }
    }

    @Test
    fun `the whole name of a command that is off in this conversation is not taken by a word of another label`() {
        val inModelMode = appCommandsFor(signedIn = true, modelMode = true)
        assertNull(parseCommand("/modelo", inModelMode))
        assertEquals(listOf(ChatCommand.Model), parseCommand("/model", inModelMode)?.matches)
        // O começo de outro nome continua completando.
        assertEquals(listOf(ChatCommand.Theme), parseCommand("/app", appCommandsFor(signedIn = true, modelMode = false))?.matches)
    }

    @Test
    fun `a tap runs an app command, opens its choices or completes a command that goes as a message`() {
        assertEquals(CommandSubmit.Run(ChatCommand.Task, "pão"), commandTap(ChatCommandItem.App(ChatCommand.Task), "/tarefa pão"))
        assertEquals(CommandSubmit.Complete("/projects "), commandTap(ChatCommandItem.App(ChatCommand.Projects), "/pro"))
        assertEquals(
            CommandSubmit.Run(ChatCommand.Theme, "black"),
            commandTap(ChatCommandItem.Option(ChatCommand.Theme, THEME_OPTIONS.last()), "/tema pre"),
        )
        assertEquals(CommandSubmit.Complete("/tdd "), commandTap(ChatCommandItem.Person(named("tdd")), "/tdd"))
    }

    @Test
    fun `sending completes a partial name, sends a whole one and never sends a project that does not exist`() {
        val tdd = ChatCommandItem.Person(named("tdd"))
        assertEquals(CommandSubmit.Complete("/tdd "), commandSubmit(tdd, "/td"))
        assertEquals(CommandSubmit.Send, commandSubmit(tdd, "/tdd"))
        assertEquals(CommandSubmit.Send, commandSubmit(null, "/tdd escreva um teste"))
        assertEquals(CommandSubmit.Stay, commandSubmit(null, "/projects nenhum"))
        assertEquals(CommandSubmit.Stay, commandSubmit(null, "/tema azul"))
    }

    @Test
    fun `the commands that go as a message keep what was typed only when the name is whole`() {
        assertEquals("/modelo oi", sentCommand(ChatCommand.Direct, "/modelo oi"))
        assertEquals("/claude oi", sentCommand(ChatCommand.Direct, "/claude oi"))
        assertEquals("/modelo", sentCommand(ChatCommand.Direct, "/mod"))
    }
}
