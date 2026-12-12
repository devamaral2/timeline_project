# syntax=docker/dockerfile:1.7

# Imagem da API (Fastify) e do worker (apps/worker): os dois processos do mesmo container (#350), sob o supervisor de
# scripts/supervisor. Uma imagem so porque os dois abrem os mesmos arquivos SQLite do volume do pod (ADR 0024): um pod,
# um volume, cada processo com a sua conexao.
#
# O contexto de build e a raiz do monorepo, nao apps/api: a API e o worker importam @repo/contracts, @repo/domain,
# @repo/agents, @repo/agent-files, @repo/claude-code, @repo/routing, @repo/voice, @repo/runtime, @repo/sqlite e @repo/timeline, que sao
# workspaces irmaos (o worker usa @repo/routing e @repo/voice; os dois usam @repo/claude-code e @repo/agent-files).
#
#   docker build -f apps/api/Dockerfile -t timeline-api .
#
# Nenhum segredo entra na imagem. loadRootEnv() procura .env na raiz, nao
# encontra dentro do container e segue em frente — o caminho do banco SQLite
# (API_DATABASE_PATH, no volume do pod) e o endereço do serviço de
# autenticação chegam pelo environment do container.

FROM node:24-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="/pnpm:$PATH"
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# --- pruner ----------------------------------------------------------------
# turbo prune reduz o monorepo ao subgrafo de @repo/api e @repo/worker. out/json tem so os
# package.json e o lockfile podado; out/full tem o codigo. A separacao existe
# para que editar src nao invalide a camada de instalacao.
FROM base AS pruner
RUN npm install --global turbo@^2.5.0
COPY . .
RUN turbo prune @repo/api @repo/worker --docker

# --- deps ------------------------------------------------------------------
FROM base AS deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# --- builder ---------------------------------------------------------------
# turbo respeita o dependsOn ["^build"] do turbo.json, entao contracts e
# timeline compilam antes da API — o mesmo motivo pelo qual `dev` depende
# de `^build` fora do container.
FROM base AS builder
COPY --from=deps /app/ ./
COPY --from=pruner /app/out/full/ ./

# turbo prune NAO copia o que esta em globalDependencies do turbo.json, e todo
# tsconfig do repo faz extends de ../../tsconfig.base.json. Sem esse arquivo o
# extends falha, o skipLibCheck: true da base se perde e o tsc passa a checar
# os .d.ts das dependencias — o build morre dentro do ulid, num erro que nao
# tem nada a ver com o codigo daqui.
COPY --from=pruner /app/tsconfig.base.json ./
RUN pnpm turbo run build --filter=@repo/api --filter=@repo/worker

# --- runner ----------------------------------------------------------------
FROM base AS runner
ENV NODE_ENV=production
ENV ONEPASSWORD_SCOPE=api-runtime
COPY --from=pruner /app/out/json/ ./

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod

# Os dist entram depois do install: mudar codigo nao refaz a instalacao.
# A arvore apps/api/dist/... precisa ficar nesse lugar - load-env.ts resolve a
# raiz do monorepo por caminho relativo a __dirname.
COPY --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder /app/packages/timeline/dist ./packages/timeline/dist
COPY --from=builder /app/packages/sqlite/dist ./packages/sqlite/dist
COPY --from=builder /app/packages/domain/dist ./packages/domain/dist
COPY --from=builder /app/packages/runtime/dist ./packages/runtime/dist
COPY --from=builder /app/packages/agents/dist ./packages/agents/dist
COPY --from=builder /app/packages/claude-code/dist ./packages/claude-code/dist
COPY --from=builder /app/packages/routing/dist ./packages/routing/dist
COPY --from=builder /app/packages/voice/dist ./packages/voice/dist
COPY --from=builder /app/packages/agent-files/dist ./packages/agent-files/dist
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/worker/dist ./apps/worker/dist
# As migrations rodam no entrypoint, uma vez, antes dos processos (ADR 0024): o migrador as le de
# packages/domain/migrations e packages/agents/migrations (a pasta fica ao lado do dist do pacote, que a resolve por
# caminho relativo a __dirname).
COPY --from=pruner /app/packages/domain/migrations ./packages/domain/migrations
COPY --from=pruner /app/packages/agents/migrations ./packages/agents/migrations
COPY --from=pruner /app/scripts/onepassword ./scripts/onepassword
COPY --from=pruner /app/scripts/supervisor ./scripts/supervisor
COPY --from=pruner /app/.env.example ./.env.example

# 127.0.0.1 dentro do container nao e alcancavel de fora dele, entao o bind
# padrao da API nao serve aqui. Trocar para 0.0.0.0 liga o enableCors() do
# main.ts: quem passa a limitar a exposicao e a rede do compose, nao o bind.
ENV API_HOST=0.0.0.0
ENV API_PORT=3001
EXPOSE 3001
# Os arquivos SQLite moram num volume montado em /data; sem volume (docker run solto), a pasta da imagem serve.
RUN mkdir -p /data && chown node:node /data
ENV API_DATABASE_PATH=/data/api.sqlite
ENV AGENTS_DATABASE_PATH=/data/agents.sqlite
USER node
# O carregador do 1Password repassa SIGTERM e SIGINT ao supervisor, que migra os dois bancos, sobe a API e o worker, para
# um quando o outro cai e desliga os dois com graca.
CMD ["node", "scripts/onepassword/exec.mjs", "node", "scripts/supervisor/entrypoint.mjs"]
