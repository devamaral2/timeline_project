package app.braid.mobile.data.projects

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** `/api/projects`, as mesmas rotas que o web usa. */
interface ProjectsApi {
    @GET("api/projects")
    suspend fun list(): List<ProjectSummaryDto>

    /**
     * O catálogo da marca. Com o `ETag` da cópia que o app tem em [ifNoneMatch], a resposta é 304 sem corpo; por isso
     * vem a [Response], e não o corpo.
     */
    @GET("api/projects/mark-catalog")
    suspend fun markCatalog(
        @Header("If-None-Match") ifNoneMatch: String?,
    ): Response<ProjectMarkCatalogDto>

    /**
     * O corpo é `{ name }` e, quando a pessoa os deu, `description` e `repository`; responde 201 com o projeto, 409 para nome
     * repetido e 400 para o corpo que a API recusa.
     */
    @POST("api/projects")
    suspend fun create(
        @Body body: JsonObject,
    ): ProjectDto

    /** Os detalhes do projeto; cada limite diz quantos itens do começo da lista vêm. */
    @GET("api/projects/{projectId}")
    suspend fun detail(
        @Path("projectId") projectId: String,
        @Query("taskLimit") taskLimit: Int,
        @Query("artifactLimit") artifactLimit: Int,
    ): ProjectDetailDto

    /** O corpo leva `description`, `glyph`, `color` e/ou `repository` (`null` volta ao automático, e em `repository` tira o que havia). */
    @PATCH("api/projects/{projectId}")
    suspend fun update(
        @Path("projectId") projectId: String,
        @Body body: JsonObject,
    ): ProjectInfoDto
}

/**
 * `projectSchema` do `packages/contracts`: `glyph` e `hue` são a marca em uso; `color`, só a cor escolhida. O contrato
 * exige `glyph`, `glyphChosen` e `hue`; os padrões são para o servidor de antes deles (o APK é publicado junto com o
 * deploy), que só mandava `glyph` quando escolhido.
 */
@Serializable
data class ProjectDto(
    val id: String,
    val name: String,
    val personal: Boolean,
    val glyph: String? = null,
    val glyphChosen: Boolean? = null,
    val hue: Int? = null,
    val color: String? = null,
)

/**
 * `projectSummarySchema`: um projeto de `GET /api/projects` com o que a tela "Projetos" mostra dele. Os três campos de mais
 * têm padrão para o servidor de antes da ADR 0103 (o APK é publicado junto com o deploy).
 */
@Serializable
data class ProjectSummaryDto(
    val id: String,
    val name: String,
    val personal: Boolean,
    val glyph: String? = null,
    val glyphChosen: Boolean? = null,
    val hue: Int? = null,
    val color: String? = null,
    val description: String = "",
    val repository: String? = null,
    val computers: List<ProjectComputerDto> = emptyList(),
)

/** `projectComputerSchema`: um computador em que o projeto tem uma pasta. */
@Serializable
data class ProjectComputerDto(
    val id: String,
    val name: String,
)
