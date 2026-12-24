package app.braid.mobile.data.machines

import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.domain.machines.Machine
import app.braid.mobile.domain.machines.MachineNotFoundException
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.machines.MachinesSessionExpiredException
import retrofit2.HttpException
import javax.inject.Inject

class DefaultMachinesRepository
    @Inject
    constructor(
        private val api: MachinesApi,
    ) : MachinesRepository {
        override suspend fun list(): List<Machine> = translated { api.list().machines.map { it.toDomain() } }

        override suspend fun remove(id: String) = translated { api.remove(id) }

        /** Um 401 que a renovação não resolveu é a sessão que acabou; um 404 é o computador que já tinha saído. */
        private suspend fun <T> translated(block: suspend () -> T): T =
            try {
                block()
            } catch (failure: HttpException) {
                when (failure.code()) {
                    HTTP_UNAUTHORIZED -> throw MachinesSessionExpiredException(failure)
                    HTTP_NOT_FOUND -> throw MachineNotFoundException(failure)
                    else -> throw failure
                }
            }
    }
