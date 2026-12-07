package app.braid.mobile.domain.project

import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.task.TaskCard
import java.time.Instant

/** A marca que o projeto tem sem escolha da pessoa, como o servidor a resolve. */
data class AutomaticProjectMark(
    val glyph: String,
    val hue: Int?,
)

/** O projeto com a descrição e as datas (`projectInfoSchema`). */
data class ProjectInfo(
    val project: Project,
    /** Nula no servidor de antes da marca em uso. */
    val automatic: AutomaticProjectMark?,
    /** Vazia enquanto a pessoa não escreve. */
    val description: String,
    val createdAt: Instant,
    val updatedAt: Instant,
)

/** O começo de uma lista do projeto, do mexido mais recentemente para o mais antigo, e quantos são ao todo. */
data class ProjectItems<T>(
    val items: List<T>,
    val total: Int,
)

/** Os detalhes de um projeto (`projectDetailSchema`). */
data class ProjectDetail(
    val info: ProjectInfo,
    val tasks: ProjectItems<TaskCard>,
    val artifacts: ProjectItems<Artifact>,
)

/** O projeto não existe ou é de outro usuário (404 e 403 não se distinguem na tela). */
class ProjectNotFoundException(
    cause: Throwable? = null,
) : Exception("Projeto não encontrado.", cause)
