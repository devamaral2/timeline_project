package app.braid.mobile.data.computer

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import app.braid.mobile.domain.computer.Connectivity
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import javax.inject.Inject

/** A rede padrão do aparelho: sem nenhuma, a tela do computador avisa em vez de insistir. */
class AndroidConnectivity
    @Inject
    constructor(
        @param:ApplicationContext private val context: Context,
    ) : Connectivity {
        override val online: Flow<Boolean> =
            callbackFlow {
                val manager = context.getSystemService(ConnectivityManager::class.java)
                val callback =
                    object : ConnectivityManager.NetworkCallback() {
                        override fun onAvailable(network: Network) {
                            trySend(true)
                        }

                        override fun onLost(network: Network) {
                            trySend(false)
                        }
                    }
                trySend(manager.activeNetwork != null)
                manager.registerDefaultNetworkCallback(callback)
                awaitClose { manager.unregisterNetworkCallback(callback) }
            }.distinctUntilChanged()
    }
