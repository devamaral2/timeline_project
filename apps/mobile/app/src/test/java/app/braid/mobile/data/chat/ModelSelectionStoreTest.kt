package app.braid.mobile.data.chat

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.stringPreferencesKey
import app.braid.mobile.support.closeAndJoin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Os favoritos do seletor no DataStore de verdade, num arquivo temporário: "fechar o app" é abrir outro DataStore no mesmo arquivo. */
class ModelSelectionStoreTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val scopes = mutableListOf<CoroutineScope>()

    @After
    fun tearDown() = runBlocking { scopes.closeAndJoin() }

    private fun open() =
        PreferenceDataStoreFactory
            .create(
                scope = CoroutineScope(SupervisorJob() + Dispatchers.IO).also(scopes::add),
            ) { folder.root.resolve("settings.preferences_pb") }

    private val gemini = "google/gemini-4-neon"
    private val sonnet = "anthropic/claude-sonnet-5.6"

    @Test
    fun `with no favorites stored the list is empty`() =
        runBlocking {
            assertEquals(emptyList<String>(), DataStoreModelSelectionStore(open()).readFavorites())
        }

    @Test
    fun `the favorites survive closing the app, in the order they were saved`() =
        runBlocking {
            DataStoreModelSelectionStore(open()).writeFavorites(listOf(gemini, sonnet))
            scopes.closeAndJoin()

            assertEquals(listOf(gemini, sonnet), DataStoreModelSelectionStore(open()).readFavorites())
        }

    @Test
    fun `the favorites are stored as the list the web keeps, and nothing of the choice is stored`() =
        runBlocking {
            val store = open()
            DataStoreModelSelectionStore(store).writeFavorites(listOf(gemini, sonnet))

            val preferences = store.data.first()
            assertEquals(
                """["google/gemini-4-neon","anthropic/claude-sonnet-5.6"]""",
                preferences[stringPreferencesKey("model_favorites")],
            )
            // O padrão é o da pessoa, no servidor: a escolha de modelo não fica no aparelho (spec #434).
            assertNull(preferences[stringPreferencesKey("model_selection")])
        }
}
