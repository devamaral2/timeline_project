package app.braid.mobile.domain.project

/**
 * Um projeto como a tela "Projetos" o mostra (`projectSummarySchema`, ADR 0103): a marca e o nome, a descrição, o repositório do
 * GitHub e os computadores em que ele tem uma pasta.
 */
data class ProjectSummary(
    val project: Project,
    /** Vazia enquanto a pessoa não escreve. */
    val description: String,
    /** `dono/nome`; nulo sem um. */
    val repository: String?,
    val computers: List<ProjectComputer>,
)
