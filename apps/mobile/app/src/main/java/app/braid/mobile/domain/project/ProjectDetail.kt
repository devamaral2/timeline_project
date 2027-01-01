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
    /** O repositório do GitHub, `dono/nome`; nulo sem um. Não diz o que o agente pode fazer nele (ADR 0095). */
    val repository: String?,
    val createdAt: Instant,
    val updatedAt: Instant,
)

/** O começo de uma lista do projeto, do mexido mais recentemente para o mais antigo, e quantos são ao todo. */
data class ProjectItems<T>(
    val items: List<T>,
    val total: Int,
)

/** Um computador da pessoa em que o projeto tem uma pasta (ADR 0103). O caminho dela o servidor não sabe. */
data class ProjectComputer(
    val id: String,
    val name: String,
)

/** Os detalhes de um projeto (`projectDetailSchema`). */
data class ProjectDetail(
    val info: ProjectInfo,
    val computers: List<ProjectComputer>,
    val tasks: ProjectItems<TaskCard>,
    val artifacts: ProjectItems<Artifact>,
)

/** O projeto não existe ou é de outro usuário: a API responde o mesmo 404. */
class ProjectNotFoundException(
    cause: Throwable? = null,
) : Exception("Projeto não encontrado.", cause)
