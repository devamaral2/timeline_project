# Braid

Braid é o codinome interno do Candeia, um app pessoal de agenda em que pessoas e agentes de IA executam tarefas e guardam o que produzem como artefatos. Na tela o produto se chama Candeia; no código, no identificador do Android (`app.braid.mobile`) e na infraestrutura ele continua `braid` (ADR 0007 e 0008).

## Estrutura do monorepo

O repositório é um monorepo Turborepo com workspace pnpm (`braid-monorepo`). Os frontends não têm regra de negócio: do backend eles importam só tipos de `@repo/contracts`.

| Pasta | O que é | Tecnologia |
| --- | --- | --- |
| `apps/web` | Frontend web (porta 3000). Repassa `/api/*` para a API por `rewrites`. | Next.js 16, React |
| `apps/mobile` | App Android nativo (`app.braid.mobile`, minSdk 26, targetSdk 37). | Kotlin, Jetpack Compose, Gradle |
| `apps/api` | Backend HTTP sobre `packages/domain`: casos de uso, regras de negócio e a criação, leitura e cancelamento das execuções de agente. Não roda IA (porta 3001, só loopback por padrão). | Fastify, SQLite (`node:sqlite`) |
| `apps/worker` | Segundo processo do contêiner da API: executa as execuções de agente (`agents`) e os jobs sem IA (`domain`), uma pasta por funcionalidade. | Node, pi-ai, SQLite |
| `apps/auth` | Identidade: convite, login, sessão e permissões, e proxy de autenticação na frente da API (porta 3002). | Fastify, SQLite |
| `apps/mcp` | Servidor MCP que expõe as entidades da agenda a agentes. | MCP SDK |
| `apps/desktop` | App desktop para Linux Mint 22 e Omarchy, fora do pnpm. | C++, Qt Quick, CMake |
| `apps/extension` | Extensão do Chrome “Leitura diária”: uma aba para guardar a página aberta ou pedir a transcrição de um vídeo do YouTube, com tags, resumo, autor e, se a pessoa quiser, uma tarefa. | Chrome MV3 |
| `apps/transcriber` | Serviço local (systemd de usuário) que baixa e transcreve os vídeos pedidos. | Node, Python, yt-dlp, whisper.cpp, pyannote |
| `packages/contracts` | Contratos de dados compartilhados (`@repo/contracts`). | Zod |
| `packages/timeline` | Datas, janelas, agrupamento e regras de agendamento (`@repo/timeline`). | TypeScript |
| `packages/theme` | Tokens de cor do design system (`@repo/theme`). | TypeScript |
| `packages/domain` | Entidades, regras, migrations e persistência SQLite do `app.db` (projetos, tarefas de pessoas, artefatos). | TypeScript, SQLite |
| `packages/agents` | O runtime de agentes e o `agents.db` (execuções, atualizações, jobs, conversas, agendamentos). | TypeScript, pi-ai, SQLite |
| `packages/routing` | O roteamento JEV (sim ou não por destino), puro, com portas injetadas. | TypeScript |
| `packages/voice` | Da frase falada ao comando, puro. | TypeScript |
| `packages/sanitizer` | Recusa e mascara dado sensível por padrões, sem modelo nem rede. | TypeScript |
| `packages/agent-files` | A pasta de skills e agentes em markdown (`AGENT_FILES_DIR`), com backup antes de escrever. | TypeScript |
| `packages/claude-code` | O Claude Code da assinatura, usado pela API (opções) e pelo worker (turno `claude_code`). | TypeScript |
| `packages/sqlite` | Cliente SQLite dividido entre API e auth: template `sql`, codecs, escritor único e migrador (`@repo/sqlite`). | TypeScript |

Os pacotes compilam antes dos apps (`dependsOn: ["^build"]`). O Android é compilado pelo Gradle e o desktop pelo CMake, fora do build TypeScript.

## Modelo de dados

O app tem uma única entidade de ação, a **tarefa**, e uma entidade de conteúdo, o **artefato** (ADR 0011 e 0015). Todo o resto é entrada, roteamento ou visão sobre essas duas.

### Tarefa

Uma tarefa carrega executor, tipo, status e tempo. O executor (`actor`) é uma pessoa (`human`) ou um agente (`agent`), e cada um tem o seu conjunto de status: lendo só o status, sabe-se quem executou.

| Campo | Valores |
| --- | --- |
| Tipo de pessoa (`kind`) | `common`, `meal`, `sleep`, `training` |
| Tipo de agente (`kind`) | `request`, `chat`, `save_content`, `save_content_with_transcription`, `search_request`, `build_request`, `inquiry_request`, `review_request`, `cron`, `cron_run`, `deploy`, `step` |
| Status de pessoa | `todo`, `toDefine`, `doing`, `inHold`, `done`, `cancel`, `missed` |
| Status de agente | `preparing`, `queued`, `starting`, `running`, `waiting`, `awaiting_transcription`, `completed`, `interrupted`, `failed`, `cancelled`, `rolled_back` |

- **Agenda:** mostra as tarefas que têm início (`startedAt`) e não são longas. Uma tarefa sem status é só de referência e marca um horário.
- **Tarefa longa:** tarefa de pessoa com status que fica fora da agenda; o trabalho nela aparece como subtarefas com horário.
- **Tarefa agendada:** `cron` guarda a instrução e o agendamento (modo, horário e fuso IANA); cada vez que roda é uma subtarefa `cron_run` (ADR 0036).
- **Lugar:** `location` guarda o endereço completo devolvido pela busca de lugares.

### Artefato

O artefato guarda conteúdo e não tem status, horário nem executor. Tipos de texto livre: `text`, `news`, `email_summary`, `whatsapp_summary`, `youtube_transcript`, `web_page`. Há também `router`, `food`, `sleep`, `training` e `workout`, e os treinos do relógio `walking_running`, `treadmill` e `free_training`.

Quem registra o artefato é uma tarefa, pela relação `creates`, `updates`, `uses` ou `deletes`, sempre no sentido de quem produz para o que foi produzido (ADR 0012). O campo `artifactTypes` da tarefa lista os tipos dos artefatos ligados a ela, de qualquer relação; `artifacts[].relation` diz qual é a relação.

### Regras de escrita

- Para ligar o seu agente (Claude Code, Codex ou outro) ao MCP com a chave de acesso, veja `docs/runbook/mcp.md`.
- Pelo MCP não há exclusão: encerrar uma tarefa é mudar o status (por exemplo, para `done` ou `cancel`).
- Editar uma tarefa ou um artefato exige a `revision` lida antes (`expectedRevision`), e a edição é recusada se a entidade mudou desde a leitura. Há uma exceção. Um artefato editado pelo campo `artifacts` do `PATCH /api/tasks/:taskId` é gravado sobre a versão atual dele: o `expectedRevision` dessa chamada confere só a tarefa. Para conferir a revisão do artefato, edite-o direto em `PATCH /api/artifacts/:artifactId`.
- Uma refeição (`meal`) gera um artefato `food` com o nome da faixa do dia, os totais zerados e uma execução `food-generation` que calcula os nutrientes no worker. Para achar o que foi comido, leia a descrição do artefato ou a tarefa ligada, não o título.

## Roteamento de pedidos

Antes de qualquer escrita, o JEV decide para qual agente segue cada pedido feito pelo chat, com perguntas de sim ou não numa só chamada (ADR 0020). As execuções de tarefas agendadas também passam por ele, mas sem a pergunta `schedule`. O roteamento vive em `packages/routing` e é chamado pelo worker (ADR 0041).

- **Endpoint:** `https://api.typesafe.ai/v1/systemone`, modelo `jev-latest`, tempo limite de 8 s.
- **Certeza mínima:** 0,7 num `yes`. Como a confiança de uma pergunta de sim ou não é `2p - 1`, isso pede probabilidade acima de 0,85.
- **Regra:** um único `yes` certo, entre todas as perguntas feitas (as de conversa incluídas), escolhe o destino. Todas `no`, um `yes` incerto, dois ou mais `yes` ou o JEV fora do ar mandam o pedido ao agente geral.
- **Perguntas de conversa:** `conversation_project` e `conversation_review` só são feitas numa conversa de chat.

| Pergunta | Destino |
| --- | --- |
| `query` | Agente de consulta: só lê o banco para responder |
| `write` | Agente de escrita: cria e altera tarefas, artefatos e séries numa chamada |
| `config` | Modo modelo: configuração do app, do modelo e do provedor |
| `schedule` | Agente que cria a tarefa agendada |
| `conversation_project`, `conversation_review` | Ações sobre a própria conversa de chat, na API, sem modelo |
| nenhuma | Agente geral: o agente que executa pedidos abertos, com as ferramentas do app |

O texto de cada agente e as skills vivem em markdown na pasta `AGENT_FILES_DIR`, com backup antes de cada escrita; só o dono edita, por uma execução `agent-file-edit` (ADR 0005 e ADR 0040). Na tela o agente se chama Candeia.

## Desenvolvimento local

O ambiente local precisa de Node 24 ou superior, pnpm 11 (o repositório declara `pnpm@11.24.0`) e acesso aos Environments de desenvolvimento do 1Password. O Docker é opcional, porque API, worker e auth usam arquivos SQLite.

1. Ative o pnpm e instale as dependências:

```bash
corepack enable pnpm
pnpm install
```

2. Crie no 1Password os Environments `auth_dev` (o do auth), `api_dev` (o da API) e `worker_dev` (o do worker), cada um com a própria Service Account de leitura, e exporte no shell `AUTH_OP_SERVICE_ACCOUNT_TOKEN`, `AUTH_OP_ENVIRONMENT_ID`, `API_OP_SERVICE_ACCOUNT_TOKEN`, `API_OP_ENVIRONMENT_ID`, `WORKER_OP_SERVICE_ACCOUNT_TOKEN` e `WORKER_OP_ENVIRONMENT_ID`. O par sem prefixo (`OP_SERVICE_ACCOUNT_TOKEN` e `OP_ENVIRONMENT_ID`), do Environment único antigo, não vale mais. Só segredo vem do 1Password; o resto usa o valor do `.env.example`. O passo a passo está em [`docs/runbook/onepassword.md`](docs/runbook/onepassword.md). `pnpm secrets:check` mostra, por Environment, os nomes resolvidos e os que faltam.
3. Suba os serviços:

```bash
pnpm dev          # API, auth, web e MCP
pnpm dev:api      # só a API
pnpm dev:auth     # só o auth
pnpm dev:web      # só o web
pnpm dev:mcp      # só o servidor MCP
```

| Serviço | Endereço | Documentação interativa |
| --- | --- | --- |
| Web | `http://localhost:3000` | — |
| API | `http://127.0.0.1:3001` | só com o crachá do auth: leia o OpenAPI dela pelo Auth (`/docs`) |
| Auth | `http://127.0.0.1:3002` | `/docs` (OpenAPI em `/openapi.json`); em produção nenhum dos dois existe |

Numa worktree isolada as portas podem mudar; o `.env.local` da worktree é a fonte de verdade. Worktrees são criadas com `pnpm worktree:new`. Os bancos ficam em `.data/api.sqlite` e `.data/auth.sqlite` na raiz de cada worktree.

## App Android

O app Android é nativo, em Kotlin e Jetpack Compose, e repete a experiência mobile do web (paridade em `docs/mobile-parity.md`). Ele é compilado pelo Gradle com JDK 21 e alvo Java 17.

### Como o app fala com a API

Toda chamada do app à API passa antes pelo `apps/auth`, que funciona como proxy: ele valida o bearer do usuário e as permissões e só então repassa `/api/*` para a API com os headers do gateway. O auth só intermedeia a autenticação, e quem responde é a API. No APK de release, o endereço da API (`MOBILE_API_BASE_URL`) é `https://api.braidapp.site`, que chega ao auth. No build debug, `API_BASE_URL` e `AUTH_BASE_URL` são a porta local do auth (`localhost:3002`, ou `braid.authUrl` no `local.properties`), e o app nunca fala direto com a porta da API.

Esse caminho depende do PR #357, que aponta o host `api.` para o auth e muda o build debug, então faça o merge dele antes deste. Até lá, `api.braidapp.site` chega direto à API, e o `release.sh` recusa esse endereço.

### Rodar em modo debug

Com um emulador ou aparelho visível em `adb devices` e a API e o auth no ar:

```bash
pnpm dev:mobile
```

O script faz `adb reverse` da porta do auth, compila o APK debug (`./gradlew installDebug`) e abre o app. A preparação completa da máquina (JDK, Android SDK, `ANDROID_HOME`) está em `docs/runbook/mobile-local-development.md`.

### Gerar uma versão de release

```bash
pnpm release:mobile                # testes do mobile, build assinado e conferência
pnpm release:mobile --skip-tests   # sem os testes
pnpm release:mobile --install      # e instala no aparelho visível no adb
pnpm release:mobile --bump patch   # sobe a versão base (patch, minor ou major)
pnpm release:mobile --drive        # e envia o APK para o Google Drive
```

O keystore e as senhas ficam no 1Password, e o script completa o que faltar com `apps/mobile/.secrets/release.env`, fora do Git. Depois do build ele confere a assinatura, a versão e as URLs de produção dentro do APK, e copia o resultado para `dist/mobile/braid-<versão>.apk` e `dist/mobile/braid-latest.apk`.

- **Versão:** o `versionName` é a base de `apps/mobile/package.json` mais um patch por commit que mexeu no app ou nos pacotes, seguida da data (por exemplo `0.1.110-20261208.2110`).
- **Atualização:** cada build recebe um `versionCode` maior que o anterior, então o APK novo instala por cima do que já está no aparelho.
- **Release automático:** o serviço de usuário `braid-android-release` roda quando uma rodada do timer de limpeza de worktrees remove alguma (a limpeza manual não o dispara) ou quando o settle do T3 Code pede, e só gera e publica um APK se a `origin/main` mudou `apps/mobile`, `packages/contracts`, `packages/theme` ou `packages/timeline` desde o último APK automático (detalhes em `docs/mobile-release.md`).

### Instalar o APK

Com `--drive`, o release envia `braid-<versão>.apk` e `braid-latest.apk` para a pasta `Braid/APKs` do Google Drive, pelo rclone. Para instalar, baixe `braid-latest.apk` dessa pasta no aparelho, ou rode `pnpm release:mobile --install` com o aparelho conectado ao `adb`.

## Testes e build

```bash
pnpm gate                      # a bateria inteira (tudo abaixo); obrigatória antes do push
pnpm test:related <arquivos>   # só os testes unitários que esses arquivos alcançam
pnpm test                      # testes unitários (Vitest, todos os projetos)
pnpm run --silent test:ai --project api   # só um projeto, um teste por linha
pnpm test:integration          # testes de integração
pnpm test:e2e                  # Playwright
pnpm --filter @repo/mobile test   # testes do Android (Gradle)
pnpm turbo run build
pnpm turbo run typecheck
pnpm lint
```

O pipeline de testes e deploy roda localmente (`pnpm pipeline`); o GitHub Actions só confere lint, tipos, build e o APK de debug, e nenhum teste roda lá. O roteiro está em `docs/runbook/pipeline-local.md`; a bateria de entrega, a fila de testes entre worktrees e o teto de memória dos agentes, em `docs/runbook/bateria-e-fila.md`.

## Documentação

| Onde | O que tem |
| --- | --- |
| `CONTEXT.md` | O vocabulário do domínio: tarefa, artefato, agenda, executor, agentes |
| `docs/adr/` | As decisões de arquitetura, numeradas |
| `docs/prd/` e `docs/tdd/` | Requisitos de produto e desenhos técnicos |
| `docs/runbook/` | Procedimentos: 1Password, Android local, deploy no k3s, execuções de agente, worker, pipeline local |
| `docs/mobile-release.md` | Assinatura, versão e publicação do APK |
| `apps/desktop/README.md`, `apps/extension/README.md`, `apps/transcriber/README.md` | Build e uso de cada um desses apps |
