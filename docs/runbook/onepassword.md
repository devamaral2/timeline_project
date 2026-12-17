# 1Password: ambiente local e produção

O repositório usa o SDK do 1Password para carregar variáveis no processo. O
token de uma Service Account não é uma variável da aplicação e nunca deve ser
incluído no `.env.example`, em imagens ou em manifests versionados.

## Ambiente local

Crie um Environment para desenvolvimento e configure no shell:

```bash
export OP_SERVICE_ACCOUNT_TOKEN='token-da-service-account-local'
export OP_ENVIRONMENT_ID='timeline-local'
pnpm secrets:check
```

O loader usa `.env.example` como contrato completo no modo padrão. Os overrides
locais permitidos ficam em `.env.local`, que não entra no Git.

## Ambiente de produção

Crie um Environment chamado, por exemplo, `timeline-production` e uma Service
Account somente leitura para ele. Preencha os valores com as credenciais geradas
no [runbook de deploy k3s](./deploy-k3s.md), sem reutilizar senhas locais.

Os scopes de produção são:

- `api-runtime`: `AUTH_SERVICE_URL`, `AUTH_INTERNAL_SERVICE_KEY` (o banco é um
  arquivo SQLite no volume do pod, sem segredo; ADR 0024)
  e, se usados, as chaves dos provedores do modo modelo (`OPENROUTER_API_KEY`,
  `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`). Não há fila de jobs de IA para
  configurar: as execuções vivem no `agents.db` e o worker as lê de lá.
- `auth-runtime`: `NODE_ENV`, `AUTH_DATABASE_URL`, `AUTH_ISSUER`,
  `AUTH_PUBLIC_URL`, `AUTH_WEB_APP_URL`, `AUTH_KEY_ENCRYPTION_KEY`,
  `AUTH_AUDIENCE`, `API_SERVICE_URL`, a chave interna e os limites de senha.
- `web-build`: `BACKEND_URL=http://api.braid.svc.cluster.local:3001` e
  `AUTH_SERVICE_URL=http://auth.braid.svc.cluster.local:3002`.
- `mcp-runtime`: `MCP_TOKEN`, `AUTH_INTERNAL_SERVICE_KEY`, `MCP_OWNER_USER_ID` e,
  em produção, `API_SERVICE_URL=http://api.braid.svc.cluster.local:3001`. Opcional:
  `AGENT_RUN_TOKEN_SECRET` (32+ caracteres, o mesmo valor do worker): com ele o MCP
  também serve as execuções do serviço do agente (ADR 0053), agindo como o usuário do
  token de cada execução; sem ele, só o `MCP_TOKEN` do dono entra.

- `agent-service-runtime`: `AGENT_SERVICE_TOKEN` (o Bearer que o worker apresenta, o mesmo
  valor nos dois), `BRAID_MCP_URL` (o endereço do `apps/mcp`, de onde vêm as ferramentas do
  app, com o token por execução no lugar de `BRAID_MCP_TOKEN`) e as chaves dos provedores de modelo (`OPENROUTER_API_KEY`,
  `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`): o serviço do agente chama o modelo com as
  dele. Todas opcionais para o carregador; sem o token o serviço não sobe. O worker lê
  `AGENT_SERVICE_URL`, `AGENT_SERVICE_TOKEN` e `AGENT_RUN_TOKEN_SECRET` do escopo padrão: sem a URL, o agente
  dele. Os MCPs externos dele (`apps/agent-service/config/mcp.json`) leem `EXA_API_KEY`,
  `FIRECRAWL_API_KEY` (e `FIRECRAWL_API_URL`, opcional), `GITHUB_MCP_TOKEN` (token pessoal),
  `AI_MEMORY_URL` e, do MCP do app, `BRAID_MCP_URL` e `BRAID_MCP_TOKEN`: nenhuma é obrigatória,
  e o servidor sem a variável fica de fora da execução (`capability.unavailable`). Todas opcionais para o carregador; sem o token o serviço não sobe. O worker lê
  `AGENT_SERVICE_URL` e `AGENT_SERVICE_TOKEN` do escopo padrão: sem a URL, o agente
  roda no worker como sempre. Ver [o runbook do serviço do agente](./agent-service.md).
- `transcriber-runtime`: `TRANSCRIBER_API_URL` (o endereço público do gateway) e
  `TRANSCRIBER_DEVICE_KEY` (a chave de dispositivo), mais `HF_TOKEN` (pyannote) e
  ajustes opcionais. É do serviço local de transcrição, que roda no computador de
  casa, não na VPS: ver [o README do app](../../apps/transcriber/README.md).
- `pipeline-runtime`: `DEPLOY_REPORT_API_URL` (o endereço público do gateway) e
  `DEPLOY_REPORT_DEVICE_KEY` (chave de dispositivo com a permissão `deploy:report`). É do
  relator do pipeline local, que o carrega dentro do próprio processo: ver
  [o runbook do pipeline local](./pipeline-local.md#relato-do-deploy-ao-braid).

Não adicione ao ambiente de produção `AUTH_TEST_DATABASE_URL`, `ADMIN_PASSWORD`,
portas locais ou o IP privado usado pelo mobile. O mobile continua fora do
deploy k3s.

Na VPS, salve o token em arquivo root-only e crie o Secret usado pelos pods:

```bash
umask 077
read -rsp "Token da Service Account de produção: " OP_TOKEN; echo
printf '%s' "$OP_TOKEN" > /opt/braid/private/onepassword-token
unset OP_TOKEN
chmod 600 /opt/braid/private/onepassword-token

kubectl -n braid create secret generic onepassword-loader \
  --from-file=OP_SERVICE_ACCOUNT_TOKEN=/opt/braid/private/onepassword-token \
  --from-literal=OP_ENVIRONMENT_ID="$OP_ENVIRONMENT_ID"
```

Valide antes de iniciar os Deployments. Os containers de API e Auth usam,
respectivamente, `ONEPASSWORD_SCOPE=api-runtime` e
`ONEPASSWORD_SCOPE=auth-runtime`.

```bash
OP_SERVICE_ACCOUNT_TOKEN="$(cat /opt/braid/private/onepassword-token)" \
  OP_ENVIRONMENT_ID="$OP_ENVIRONMENT_ID" \
  ONEPASSWORD_SCOPE=api-runtime node scripts/onepassword/check.mjs
```

Com `ONEPASSWORD_SCOPE`, o carregador (`scripts/onepassword/exec.mjs`) não repassa o
`OP_SERVICE_ACCOUNT_TOKEN` ao processo filho: o token (que abre o Environment inteiro) sai
do ambiente do app, do `next build` e dos scripts das dependências. Isso não isola o
processo: o carregador continua com o token no próprio ambiente, e um processo do mesmo
usuário ainda consegue lê-lo em `/proc/<pid>/environ`. A medida evita o vazamento casual
(um dump de ambiente, um log, uma dependência que lê `process.env`), não um invasor que já
executa código no container. Sem scope (`pnpm dev`, `pnpm secrets:exec`) o token continua
no filho, porque os carregadores aninhados precisam dele.

O Deployment do web não tem `envFrom` do Secret `onepassword-loader`: ele só lê valores em
build time, então o pod não recebe o token de forma nenhuma.

Depois de alterar uma variável do Environment, reinicie somente os serviços
afetados. Depois de rotacionar o token da Service Account, atualize o arquivo,
recrie o Secret e reinicie API/Auth.
