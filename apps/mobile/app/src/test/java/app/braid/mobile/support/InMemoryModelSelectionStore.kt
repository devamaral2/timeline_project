package app.braid.mobile.support

import app.braid.mobile.domain.chat.ModelSelectionStore

/** Guarda os favoritos do seletor na memória; o DataStore de verdade tem o teste dele (`ModelSelectionStoreTest`). */
class InMemoryModelSelectionStore(
    var favorites: List<String> = emptyList(),
) : ModelSelectionStore {
    override suspend fun readFavorites(): List<String> = favorites

    override suspend fun writeFavorites(favorites: List<String>) {
        this.favorites = favorites
    }
}
