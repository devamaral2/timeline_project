import { MAX_MACHINE_NAME } from "@repo/contracts";

type OpenApiSchema = Record<string, unknown>;
type OpenApiOperation = {
  summary: string;
  description: string;
  tags: string[];
  security?: Array<Record<string, string[]>>;
  parameters?: unknown[];
  requestBody?: unknown;
  responses: Record<string, unknown>;
};

const json = (schema: OpenApiSchema, description = "Resposta JSON.") => ({
  description,
  content: { "application/json": { schema } },
});
const noContent = (description: string) => ({ description });
const bearer = [{ bearerAuth: [] }];
const errorResponses = {
  "400": json({ $ref: "#/components/schemas/ErrorCode" }, "Requisição inválida: JSON malformado, campo desconhecido ou formato incompatível."),
  "401": noContent("Credenciais, token de acesso ou token de convite inválido, expirado ou revogado."),
  "429": noContent("Limite de tentativas excedido. Consulte o cabeçalho `Retry-After` antes de tentar novamente."),
  "500": json({ $ref: "#/components/schemas/InternalError" }, "Falha inesperada. Informe o `correlationId` ao suporte."),
} as const;
const protectedErrors = {
  ...errorResponses,
  "403": noContent("O token é válido, mas não autoriza esta operação."),
} as const;

const string = (description: string, maxLength?: number): OpenApiSchema => ({ type: "string", description, ...(maxLength === undefined ? {} : { maxLength }) });
const token = (description: string): OpenApiSchema => ({ ...string(description, 1024), format: "password", writeOnly: true });
const dateTime = (description: string): OpenApiSchema => ({ type: "string", format: "date-time", description });
const accessKeyProperties: Record<string, OpenApiSchema> = {
  id: { type: "string", description: "Id da chave." },
  name: { type: "string", description: "Nome que a pessoa deu." },
  lastFour: { type: "string", description: "Os 4 últimos caracteres da chave." },
  createdAt: { type: "string", format: "date-time" },
  expiresAt: { type: ["string", "null"], format: "date-time", description: "Nulo quando não vence." },
  lastUsedAt: { type: ["string", "null"], format: "date-time", description: "Nulo quando nunca foi usada." },
};
const directPermissionsSchema = { type: "array", maxItems: 64, description: "Concessões ou negações diretas, sem duplicar uma permissão.", items: { type: "object", required: ["permission", "effect"], additionalProperties: false, properties: { permission: { type: "string", pattern: "^(?:\\*:manage|(?:task|tag|user|invite|role|grant):(?:create|read|update|delete|manage))$", description: "Permissão concreta no formato `recurso:ação` ou o superadmin `*:manage`." }, effect: { type: "string", enum: ["allow", "deny"] } } } } as const;

const operations: Record<string, Record<string, OpenApiOperation>> = {
  "/health/live": {
    get: { summary: "Verifica se o processo está vivo", description: "Sonda de liveness. Não consulta o banco de dados e pode ser usada pelo orquestrador para saber se o processo responde.", tags: ["Infraestrutura"], responses: { "200": json({ $ref: "#/components/schemas/Health" }) } },
  },
  "/health/ready": {
    get: { summary: "Verifica se o serviço está pronto", description: "Sonda de readiness. Confirma que o banco está acessível e na versão de schema esperada antes de receber tráfego.", tags: ["Infraestrutura"], responses: { "200": json({ $ref: "#/components/schemas/Health" }), "503": json({ $ref: "#/components/schemas/ErrorCode" }, "Banco ou migração necessária indisponível.") } },
  },
  "/.well-known/jwks.json": {
    get: { summary: "Publica as chaves públicas JWT", description: "JWKS usado por serviços consumidores para validar tokens de acesso emitidos pelo Auth. A resposta pode retornar `304` quando o `ETag` enviado em `If-None-Match` ainda for atual.", tags: ["Infraestrutura"], parameters: [{ name: "If-None-Match", in: "header", required: false, schema: { type: "string" }, description: "ETag da versão JWKS já armazenada." }], responses: { "200": json({ $ref: "#/components/schemas/Jwks" }, "Conjunto atual de chaves públicas."), "304": noContent("O conjunto não mudou desde o ETag informado.") } },
  },
  "/auth/invites/inspect": {
    post: { summary: "Inspeciona um convite", description: "Valida um token de convite antes do cadastro e devolve apenas os dados seguros para exibição: nome, email mascarado e expiração.", tags: ["Convites públicos"], requestBody: request("InspectInviteRequest"), responses: { "201": json({ $ref: "#/components/schemas/InviteInspection" }), ...errorResponses } },
  },
  "/auth/invites/accept": {
    post: { summary: "Aceita o convite com senha", description: "Define a senha e ativa o convidado em uma transação, sem emitir sessão. Depois é necessário fazer login.", tags: ["Convites públicos"], requestBody: request("AcceptInviteRequest"), responses: { "201": json({ $ref: "#/components/schemas/InviteAccepted" }), "422": json({ $ref: "#/components/schemas/ErrorCode" }, "Senha não atende à política de segurança."), ...errorResponses } },
  },
  "/auth/login": {
    post: { summary: "Faz login com email e senha", description: "Confere email e senha e emite diretamente uma sessão. Credenciais incorretas não revelam se o email existe.", tags: ["Autenticação pública"], requestBody: request("LoginRequest"), responses: { "201": json({ $ref: "#/components/schemas/SessionTokens" }), ...errorResponses } },
  },
  "/auth/token/refresh": {
    post: { summary: "Renova tokens de sessão", description: "Troca um refresh token válido por um novo par de tokens. O refresh token enviado é consumido; reutilizá-lo é tratado como tentativa inválida.", tags: ["Sessões"], requestBody: request("RefreshTokenRequest"), responses: { "200": json({ $ref: "#/components/schemas/RefreshTokens" }), ...errorResponses } },
  },
  "/auth/logout": {
    post: { summary: "Encerra uma sessão", description: "Revoga a sessão associada ao refresh token informado. É seguro descartar localmente os tokens depois da resposta.", tags: ["Sessões"], requestBody: request("RefreshTokenRequest"), responses: { "204": noContent("Sessão revogada."), ...errorResponses } },
  },
  "/auth/logout-all": {
    post: { summary: "Encerra todas as sessões", description: "Revoga todas as sessões ativas do usuário autenticado, incluindo outros dispositivos.", tags: ["Sessões"], security: bearer, responses: { "204": noContent("Todas as sessões foram revogadas."), ...protectedErrors } },
  },
  "/auth/me": {
    get: { summary: "Consulta a sessão atual", description: "Relê usuário, sessão e permissões efetivas no banco. Isso garante que uma sessão revogada ou uma conta desativada não seja considerada válida apenas pelo JWT.", tags: ["Sessões"], security: bearer, responses: { "200": json({ $ref: "#/components/schemas/CurrentUser" }), ...protectedErrors } },
  },
  "/auth/share-link": {
    get: { summary: "Consulta o link da agenda", description: "Diz se o usuário tem um link ativo e quando ele foi gerado. O segredo não volta.", tags: ["Link da agenda"], security: bearer, responses: { "200": json({ $ref: "#/components/schemas/ShareLinkStatus" }), ...protectedErrors } },
    post: { summary: "Gera o link da agenda", description: "Cria um segredo que dá leitura sem login à agenda e aos artefatos do usuário e revoga o anterior. O segredo só aparece nesta resposta.", tags: ["Link da agenda"], security: bearer, responses: { "201": json({ $ref: "#/components/schemas/CreatedShareLink" }), ...protectedErrors } },
    delete: { summary: "Revoga o link da agenda", description: "O link deixa de abrir a agenda na hora.", tags: ["Link da agenda"], security: bearer, responses: { "204": noContent("Link revogado."), ...protectedErrors } },
  },
  "/auth/share-link/resolve": {
    post: { summary: "Resolve um link da agenda", description: "Devolve o dono de um segredo ativo. Segredo desconhecido ou revogado responde 401.", tags: ["Link da agenda"], requestBody: request("ResolveShareLinkRequest"), responses: { "200": json({ $ref: "#/components/schemas/ShareLinkOwner" }), ...errorResponses } },
  },
  "/auth/access-keys": {
    get: { summary: "Lista as chaves de acesso", description: "As chaves não revogadas da pessoa, com nome, 4 últimos caracteres, criação, validade e último uso. A chave inteira não volta. Exige sessão.", tags: ["Chaves de acesso"], security: bearer, responses: { "200": json({ $ref: "#/components/schemas/AccessKeys" }), ...protectedErrors } },
    post: { summary: "Cria uma chave de acesso", description: "Cria a chave que o agente da pessoa apresenta em `Authorization: Bearer`. Ela só aparece nesta resposta. No máximo 10 criações por hora por pessoa. Exige sessão.", tags: ["Chaves de acesso"], security: bearer, requestBody: request("CreateAccessKeyRequest"), responses: { "201": json({ $ref: "#/components/schemas/CreatedAccessKey" }), "422": json({ $ref: "#/components/schemas/ErrorCode" }, "A validade já passou."), ...protectedErrors } },
  },
  "/auth/access-keys/{keyId}": {
    delete: { summary: "Revoga uma chave de acesso", description: "A chave deixa de valer no pedido seguinte. A chave de outra pessoa responde como um id que não existe. Exige sessão.", tags: ["Chaves de acesso"], security: bearer, parameters: [{ name: "keyId", in: "path", required: true, schema: { type: "string" }, description: "Id da chave." }], responses: { "204": noContent("Chave revogada."), "404": json({ $ref: "#/components/schemas/ErrorCode" }, "A pessoa não tem chave com este id."), ...protectedErrors } },
  },
  "/auth/machine-pairings": {
    post: { summary: "Pede o código do programa dos modelos", description: "Entrega um código de uso único, que vale 15 minutos, para ligar à conta da pessoa o programa que roda modelos no computador dela. Um código novo vale no lugar do anterior. O código só aparece nesta resposta. Exige sessão.", tags: ["Modelos no computador"], security: bearer, responses: { "201": json({ $ref: "#/components/schemas/MachinePairing" }), ...protectedErrors } },
  },
  "/auth/machine-pairings/pair": {
    post: { summary: "Liga o programa dos modelos à conta", description: "O programa troca o código pela chave de dispositivo do computador dele. Ela só abre as rotas daquele computador (`/api/local-models/{machineId}`) e só aparece nesta resposta; as chaves anteriores do mesmo computador deixam de valer. Código desconhecido, usado ou vencido responde 401.", tags: ["Modelos no computador"], requestBody: request("PairMachineRequest"), responses: { "201": json({ $ref: "#/components/schemas/PairedMachine" }), ...errorResponses } },
  },
  "/api/computer/screen-ticket": {
    post: { summary: "Pede um bilhete da tela", description: "Entrega um bilhete de uso único, que vale 15 segundos, para abrir em `/api/computer/screen` o WebSocket (subprotocolos `binary` e `bilhete.<bilhete>`) que mostra a tela do computador da própria pessoa, só para leitura. A resposta grava um cookie `HttpOnly` que o WebSocket precisa apresentar. Exige sessão.", tags: ["Computador"], security: bearer, responses: { "201": json({ $ref: "#/components/schemas/ComputerScreenTicket" }), ...protectedErrors } },
  },
  "/api/computer/wake": {
    post: { summary: "Liga o computador", description: "Pede o computador da própria pessoa ligado e responde como ele está: `running`, `waking` (ligando), `waiting` (esperando vaga, com quantos estão ligados e o máximo), `start_failed` (não ligou) ou `unmanaged` (a instalação não liga nem desliga computadores). Enquanto a página do computador está aberta ela repete o pedido: é o que impede a pausa. `retry` tenta na hora o que não ligou. Exige sessão.", tags: ["Computador"], security: bearer, requestBody: { ...request("ComputerWakeRequest"), required: false }, responses: { "200": json({ $ref: "#/components/schemas/ComputerPowerState" }), ...protectedErrors } },
  },
  "/auth/admin/invites": {
    post: { summary: "Cria um convite", description: "Cria um usuário pendente, define seus papéis e permissões diretas e devolve o link de convite. Exige token de um superadministrador.", tags: ["Administração"], security: bearer, requestBody: request("CreateInviteRequest"), responses: { "201": json({ $ref: "#/components/schemas/CreatedInvite" }), "409": json({ $ref: "#/components/schemas/ErrorCode" }, "Já existe uma conta para o email informado."), ...protectedErrors } },
  },
};

function request(schema: string, description = "Dados da operação.") {
  return { required: true, description, content: { "application/json": { schema: { $ref: `#/components/schemas/${schema}` } } } };
}

export const authOpenApiDocument = {
  openapi: "3.1.1",
  info: {
    title: "Braid Auth API",
    version: "1.0.0",
    description: "API de identidade do Braid: convites, login por senha, sessões e administração de acessos.\n\nRotas protegidas usam `Authorization: Bearer <accessToken>`. Todas as respostas carregam `X-Correlation-Id`; use-o para rastrear falhas. Campos de segredo são apenas de escrita e nunca voltam nas respostas.",
  },
  tags: [
    { name: "Infraestrutura", description: "Sondas de saúde e descoberta de chaves públicas." },
    { name: "Convites públicos", description: "Fluxo de cadastro iniciado por um convite." },
    { name: "Autenticação pública", description: "Login por email e senha sem sessão existente." },
    { name: "Sessões", description: "Ciclo de vida e consulta da sessão autenticada." },
    { name: "Link da agenda", description: "Leitura da agenda sem login por um segredo que o dono gera e revoga." },
    { name: "Chaves de acesso", description: "As chaves que a pessoa cria para ligar o agente dela. Na API, valem só nas rotas das ferramentas do MCP do app, com o papel da pessoa; 30 tentativas com chave ruim em 15 minutos, por origem, passam a responder 429." },
    { name: "Modelos no computador", description: "A entrada do programa que roda modelos no computador da pessoa, sem o app Candeia (ADR 0098)." },
    { name: "Computador", description: "A tela do computador da própria pessoa (ADR 0065)." },
    { name: "Administração", description: "Emissão de convites, exclusiva de superadministradores." },
  ],
  paths: operations,
  components: {
    securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "Access token assinado pelo serviço Auth." } },
    schemas: {
      ErrorCode: { type: "object", required: ["code"], properties: { code: string("Código seguro e estável do erro.") } },
      InternalError: { type: "object", required: ["code", "correlationId"], properties: { code: { type: "string", enum: ["internal_error"] }, correlationId: string("Identificador para rastrear a falha.") } },
      Health: { type: "object", required: ["status"], properties: { status: { type: "string", enum: ["ok"] } } },
      Jwks: { type: "object", required: ["keys"], properties: { keys: { type: "array", items: { type: "object", additionalProperties: true } } } },
      InspectInviteRequest: object({ token: token("Token secreto presente no link de convite.") }),
      AcceptInviteRequest: object({ token: token("Token secreto presente no link de convite."), password: token("Senha inicial, validada pela política de segurança.") }),
      LoginRequest: object({ email: { ...string("Email da conta.", 320), format: "email" }, password: token("Senha da conta.") }),
      RefreshTokenRequest: object({ refreshToken: token("Refresh token da sessão que será renovada ou revogada.") }),
      CreateInviteRequest: object({ email: { ...string("Email do convidado.", 320), format: "email" }, name: string("Nome do convidado.", 120), roleKeys: { type: "array", maxItems: 16, uniqueItems: true, items: { type: "string", enum: ["admin", "member", "viewer"] }, description: "Papéis iniciais do usuário." }, directPermissions: directPermissionsSchema }),
      InviteAccepted: object({accepted:{type:"boolean",enum:[true]}}),
      InviteInspection: object({ name: string("Nome do convidado."), email: string("Email mascarado."), expiresAt: dateTime("Momento de expiração do convite.") }),
      SessionTokens: object({ accessToken: string("JWT para autenticar rotas protegidas."), refreshToken: string("Token opaco para renovar a sessão."), accessTokenExpiresInSeconds: { type: "integer", description: "Vida útil do access token em segundos." }, refreshTokenExpiresAt: dateTime("Expiração do refresh token.") }, ["accessToken", "refreshToken"]),
      RefreshTokens: object({ accessToken: string("Novo JWT de acesso."), refreshToken: string("Novo refresh token; substitui o anterior.") }),
      CurrentUser: object({ userId: string("ID do usuário."), email: string("Email da conta."), name: string("Nome da conta."), sessionId: string("ID da sessão atual."), roles: { type: "array", items: { type: "string" } }, permissions: { type: "array", items: { type: "string" } }, denies: { type: "array", items: { type: "string" } } }),
      ShareLinkStatus: object({ link: { type: ["object", "null"], additionalProperties: false, required: ["createdAt"], properties: { createdAt: dateTime("Quando o link ativo foi gerado.") }, description: "O link ativo, ou nulo." } }),
      CreatedShareLink: object({ token: string("Segredo do link; só aparece aqui."), createdAt: dateTime("Quando o link foi gerado.") }),
      ResolveShareLinkRequest: object({ token: token("Segredo do link da agenda.") }),
      MachinePairing: object({ code: string("Código de uso único; só aparece aqui."), expiresAt: dateTime("Até quando o código vale.") }),
      PairMachineRequest: object({ code: token("Código que a pessoa recebeu no web."), machineId: { ...string("Id do computador, criado pelo programa."), format: "uuid" }, name: string("Nome do computador.", MAX_MACHINE_NAME) }),
      PairedMachine: object({ key: string("A chave de dispositivo do computador; só aparece aqui.") }),
      ComputerScreenTicket: object({ ticket: string("Bilhete de uso único para o WebSocket da tela.") }),
      ComputerWakeRequest: object({ retry: { type: "boolean", description: "Tenta na hora o que não ligou." } }, []),
      ComputerPowerState: object({ state: { type: "string", enum: ["running", "waking", "waiting", "start_failed", "unmanaged"] }, awake: { type: "integer", description: "Quantos computadores estão ligados." }, max: { type: "integer", description: "O máximo de computadores ligados." } }, ["state"]),
      ShareLinkOwner: object({ userId: string("ID do dono da agenda."), name: string("Nome do dono da agenda.") }),
      AccessKeys: object({ keys: { type: "array", items: object(accessKeyProperties) } }),
      CreateAccessKeyRequest: object({ name: string("Nome da chave.", 80), expiresAt: dateTime("Validade, opcional.") }, ["name"]),
      CreatedAccessKey: object({ ...accessKeyProperties, key: string("A chave inteira; só aparece aqui.") }),
      CreatedInvite: object({ userId: string("ID do usuário convidado."), inviteLink: { ...string("Link com token secreto de convite."), format: "uri" }, expiresAt: dateTime("Expiração do convite.") }),
    },
  },
} as const;

function object(properties: Record<string, OpenApiSchema>, required = Object.keys(properties)): OpenApiSchema {
  return { type: "object", additionalProperties: false, required, properties };
}
