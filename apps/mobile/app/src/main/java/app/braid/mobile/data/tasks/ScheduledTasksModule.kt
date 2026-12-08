package app.braid.mobile.data.tasks

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.task.ScheduledTaskRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class ScheduledTasksBindings {
    @Binds
    @Singleton
    abstract fun bindScheduledTaskRepository(repository: DefaultScheduledTaskRepository): ScheduledTaskRepository
}

@Module
@InstallIn(SingletonComponent::class)
object ScheduledTasksProvider {
    @Provides
    @Singleton
    fun provideScheduledTasksApi(clients: ApiClientFactory): ScheduledTasksApi = clients.create(ScheduledTasksApi::class.java)
}
