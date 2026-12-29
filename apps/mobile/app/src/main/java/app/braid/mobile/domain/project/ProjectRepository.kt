package app.braid.mobile.domain.project

/** Os projetos do usuário e a criação de um novo, pelo mesmo campo "Projeto" do formulário da tarefa, e os detalhes de um. */
interface ProjectRepository {
    /** Os projetos do usuário (`GET /api/projects`): `diario` primeiro e os outros por nome. */
    suspend fun list(): List<Project>

    /**
     * Os mesmos projetos com a descrição, o repositório e os computadores de cada um, como a tela "Projetos" os mostra. A
     * sessão que acabou sobe como [ProjectsSessionExpiredException].
     */
    suspend fun summaries(): List<ProjectSummary>

    /**
     * Cria um projeto (`POST /api/projects`); só o [name] é obrigatório, e o que fica vazio não vai. Um nome que já existe, sem
     * distinguir maiúsculas, sobe como [ProjectNameTakenException] (409); um corpo que a API recusa (nome vazio ou longo demais,
     * repositório que não é do GitHub), como [InvalidProjectNameException] (400). [repository] é `dono/nome`.
     */
    suspend fun create(
        name: String,
        description: String = "",
        repository: String? = null,
    ): Project

    /**
     * Os detalhes do projeto com as [taskLimit] primeiras tarefas e os [artifactLimit] primeiros artefatos
     * (`GET /api/projects/{id}`). O que não existe ou é de outro usuário sobe como [ProjectNotFoundException].
     */
    suspend fun detail(
        id: String,
        taskLimit: Int,
        artifactLimit: Int,
    ): ProjectDetail

    /** Troca a descrição do projeto (`PATCH /api/projects/{id}`); vazia apaga a que havia. */
    suspend fun updateDescription(
        id: String,
        description: String,
    ): ProjectInfo

    /** Liga o repositório do GitHub (`dono/nome`) ao projeto, ou o tira com `null` (`PATCH /api/projects/{id}`). */
    suspend fun updateRepository(
        id: String,
        repository: String?,
    ): ProjectInfo

    /** Troca o glifo e a cor predefinidos do projeto (`PATCH /api/projects/{id}`); `null` volta ao automático. */
    suspend fun updateAppearance(
        id: String,
        glyph: String?,
        color: String?,
    ): ProjectInfo
}

/** Já existe um projeto com esse nome. */
class ProjectNameTakenException(
    cause: Throwable? = null,
) : Exception("Já existe um projeto com esse nome.", cause)

/** O nome do projeto é vazio ou passa de 60 caracteres. */
class InvalidProjectNameException(
    cause: Throwable? = null,
) : Exception("O nome do projeto tem de 1 a 60 caracteres.", cause)

/** A sessão acabou e a renovação não a trouxe de volta. */
class ProjectsSessionExpiredException(
    cause: Throwable? = null,
) : Exception("Sua sessão venceu.", cause)
