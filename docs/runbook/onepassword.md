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

O loader usa `.env.example` como contrato completo no modo padrão. Só segredo precisa
estar no Environment de desenvolvimento: endereços, portas, `NODE_ENV` e limites de senha
usam o valor do próprio `.env.example` quando não estão lá. Um segredo fica vazio no
`.env.example` e, se faltar no Environment, o loader para e diz qual é. Com
`ONEPASSWORD_SCOPE` (produção) esses valores locais nunca são usados. Os overrides locais
permitidos ficam em `.env.local`, que não entra no Git.

## Ambiente de produção

Crie um Environment chamado, por exemplo, `timeline-production` e uma Service
Account somente leitura para ele. Preencha os valores com as credenciais geradas
no [runbook de deploy k3s](./deploy-k3s.md), sem reutilizar senhas locais.

Os scopes de produção são:

- `api-runtime` (o container `api`): `AUTH_INTERNAL_SERVICE_KEY` (o banco é um arquivo SQLite no volume do pod, sem
  segredo; ADR 0024). Opcionais: as chaves dos provedores do modo modelo (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`), `MCP_URL`, `MCP_TOKEN`, `MCP_OWNER_USER_ID`, `AGENT_CONFIG_OWNER_USER_ID` e `COMPOSIO_API_KEY`.
- `worker-runtime` (o container `worker`, [ADR 0058](../adr/0058-api-e-worker-em-dois-containers.md)): nenhuma
  obrigatória. As opcionais estão abaixo, em "As chaves do agente geral".
- `auth-runtime`: `NODE_ENV`, `AUTH_DATABASE_URL`, `AUTH_ISSUER`,
  `AUTH_PUBLIC_URL`, `AUTH_WEB_APP_URL`, `AUTH_KEY_ENCRYPTION_KEY`,
  `AUTH_AUDIENCE`, `API_SERVICE_URL`, a chave interna e os limites de senha.
- `web-build`: `BACKEND_URL=http://auth.braid.svc.cluster.local:3002` (o gateway, nunca a API) e
  `AUTH_SERVICE_URL=http://auth.braid.svc.cluster.local:3002`.
- `mcp-runtime`: `MCP_TOKEN`, `AUTH_INTERNAL_SERVICE_KEY`, `MCP_OWNER_USER_ID` e,
  em produção, `API_SERVICE_URL=http://api.braid.svc.cluster.local:3001`. Opcional:
  `AGENT_RUN_TOKEN_SECRET` (32+ caracteres, o mesmo valor do worker): com ele o MCP
  também serve as execuções do agente geral do worker (ADR 0053), agindo como o usuário do
  token de cada execução; sem ele, só o `MCP_TOKEN` do dono entra.

- `box-controller-runtime`: `AGENT_BOX_MASTER_SECRET` (32+ caracteres, o mesmo valor do
  `worker-runtime`, diferente do `AGENT_RUN_TOKEN_SECRET`) e `BOX_CONTROLLER_TOKEN` (o mesmo do
  `auth-runtime`). O controlador grava no Secret de cada box o segredo derivado do mestre. O
  box de cada usuário não tem escopo: não carrega o 1Password (ADR 0057). Ver
  [o runbook do box](./agent-box.md).
- `auth-runtime` (opcional): `BOX_CONTROLLER_TOKEN`, com que o auth entrega ao controlador o
  pedido do box de cada usuário novo. Sem ele os pedidos ficam guardados no banco do auth.
- **As chaves do agente geral são do worker** (escopo `worker-runtime`; a API não as recebe): as dos
  provedores (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), `BONSAI_URL` e `BONSAI_TOKEN`, `COMPOSIO_API_KEY`,
  `AGENT_CONFIG_OWNER_USER_ID`, `MCP_URL`, `MCP_TOKEN` e `MCP_OWNER_USER_ID`, a chave e o modelo da conferência do que entra de
  fora (`FREE_MODEL_API_KEY` e `FREE_MODEL`), as dos MCPs
  externos (`EXA_API_KEY`, `FIRECRAWL_API_KEY`, `FIRECRAWL_API_URL` opcional,
  `GITHUB_MCP_TOKEN`, `AI_MEMORY_URL`), o segredo `AGENT_RUN_TOKEN_SECRET` e o segredo mestre
  dos boxes `AGENT_BOX_MASTER_SECRET`. Nenhuma é obrigatória: o servidor MCP sem a variável
  fica de fora da execução (`capability.unavailable`). `BRAID_MCP_URL` e `AGENT_BOX_NAMESPACE`
  dispensam o 1Password em produção: o manifesto do pod da API os traz
  (`ops/production/apps.template.yaml`). O box de um usuário só tem o próprio segredo,
  nenhuma chave de modelo, de MCP nem do 1Password. Ver
  [o runbook do worker](./worker.md) e [o do box](./agent-box.md).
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

Valide antes de iniciar os Deployments. Os containers `api`, `worker` e `auth` usam,
respectivamente, `ONEPASSWORD_SCOPE=api-runtime`, `worker-runtime` e `auth-runtime`.

```bash
OP_SERVICE_ACCOUNT_TOKEN="$(cat /opt/braid/private/onepassword-token)" \
  OP_ENVIRONMENT_ID="$OP_ENVIRONMENT_ID" \
  ONEPASSWORD_SCOPE=api-runtime node scripts/onepassword/check.mjs
```

Repita com `ONEPASSWORD_SCOPE=worker-runtime` e `auth-runtime`.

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
