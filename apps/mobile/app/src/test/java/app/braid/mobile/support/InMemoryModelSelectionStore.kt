package app.braid.mobile.support

import app.braid.mobile.domain.chat.ModelFavorite
import app.braid.mobile.domain.chat.ModelSelectionStore

/** Guarda os favoritos da folha na memória; o DataStore de verdade tem o teste dele (`ModelSelectionStoreTest`). */
class InMemoryModelSelectionStore(
    var favorites: List<ModelFavorite> = emptyList(),
) : ModelSelectionStore {
    override suspend fun readFavorites(): List<ModelFavorite> = favorites

    override suspend fun writeFavorites(favorites: List<ModelFavorite>) {
        this.favorites = favorites
    }
}
