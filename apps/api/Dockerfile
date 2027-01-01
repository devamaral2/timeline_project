# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e

# Imagem da API (Fastify) e do worker (apps/worker): a mesma imagem, com comandos diferentes (ADR 0058). No pod da API de
# producao ela roda tres containers: o `initContainer` das migrations (scripts/db/migrate.cjs), a API (o CMD daqui) e o
# worker (o `command` do manifesto). Os tres abrem os mesmos arquivos SQLite do volume do pod (ADR 0024): um pod, um
# volume, cada processo com a sua conexao.
#
# O contexto de build e a raiz do monorepo, nao apps/api: a API e o worker importam @repo/contracts, @repo/domain,
# @repo/agents, @repo/agent-files, @repo/claude-code, @repo/generative-ui, @repo/routing, @repo/voice, @repo/sanitizer,
# @repo/runtime, @repo/sqlite, @repo/timeline e @repo/vault, que sao workspaces irmaos (o worker usa @repo/routing, @repo/voice
# e @repo/sanitizer; os dois usam @repo/claude-code, @repo/agent-files e @repo/generative-ui, que monta a tela dos artefatos,
# ADR 0074; no @repo/vault a API so cifra e o worker abre, ADR 0066).
#
#   docker build -f apps/api/Dockerfile -t timeline-api .
#
# Nenhum segredo entra na imagem. loadRootEnv() procura .env na raiz, nao
# encontra dentro do container e segue em frente — o caminho do banco SQLite
# (API_DATABASE_PATH, no volume do pod) e o endereço do serviço de
# autenticação chegam pelo environment do container.

# Base fixada por digest (indice multi-arquitetura): a mesma nos quatro Dockerfiles, conferida por
# ops/production/dockerfiles.test.mjs. Para atualizar: docker buildx imagetools inspect node:24-bookworm-slim
# e troque o digest nos quatro arquivos (um commit, que reconstroi as quatro imagens).
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

# --- base: so para construir (corepack, pnpm); o runner NAO parte daqui ------
FROM ${NODE_IMAGE} AS base
# Mesma versao do packageManager do package.json raiz (conferida pelo teste de deriva). Preparada aqui, uma vez,
# para os estagios seguintes nao baixarem o pnpm de novo.
ARG PNPM_VERSION=11.24.0
ENV PNPM_HOME="/pnpm"
ENV PATH="/pnpm:$PATH"
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare "pnpm@${PNPM_VERSION}" --activate
WORKDIR /app

# --- pruner ----------------------------------------------------------------
# turbo prune reduz o monorepo ao subgrafo de @repo/api e @repo/worker. out/json tem so os
# package.json e o lockfile podado; out/full tem o codigo. A separacao existe
# para que editar src nao invalide a camada de instalacao.
FROM base AS pruner
# Versao exata do turbo do pnpm-lock.yaml (conferida pelo teste de deriva).
ARG TURBO_VERSION=2.11.17
RUN --mount=type=cache,target=/root/.npm npm install --global "turbo@${TURBO_VERSION}"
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
FROM deps AS builder
COPY --from=pruner /app/out/full/ ./

# turbo prune NAO copia o que esta em globalDependencies do turbo.json, e todo
# tsconfig do repo faz extends de ../../tsconfig.base.json. Sem esse arquivo o
# extends falha, o skipLibCheck: true da base se perde e o tsc passa a checar
# os .d.ts das dependencias — o build morre dentro do ulid, num erro que nao
# tem nada a ver com o codigo daqui.
COPY --from=pruner /app/tsconfig.base.json ./
# Cache local do turbo, compartilhado pelas quatro imagens: o hash do turbo inclui as variaveis de globalEnv, entao
# um valor novo e um miss dentro deste mesmo passo.
RUN --mount=type=cache,id=turbo,target=/app/.turbo/cache \
    pnpm turbo run build --filter=@repo/api --filter=@repo/worker

# --- prod-deps: so as dependencias de producao, com o cache do pnpm preso aqui -
FROM base AS prod-deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod

# --- runner: Node limpo, sem corepack, pnpm nem /root/.cache -------------------
FROM ${NODE_IMAGE} AS runner
ENV NODE_ENV=production
WORKDIR /app
COPY --link --from=prod-deps /app/ ./

# Os dist entram depois das dependencias: mudar codigo nao refaz a instalacao.
# A arvore apps/api/dist/... precisa ficar nesse lugar - load-env.ts resolve a
# raiz do monorepo por caminho relativo a __dirname.
COPY --link --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --link --from=builder /app/packages/timeline/dist ./packages/timeline/dist
COPY --link --from=builder /app/packages/sqlite/dist ./packages/sqlite/dist
COPY --link --from=builder /app/packages/domain/dist ./packages/domain/dist
COPY --link --from=builder /app/packages/runtime/dist ./packages/runtime/dist
COPY --link --from=builder /app/packages/agents/dist ./packages/agents/dist
COPY --link --from=builder /app/packages/claude-code/dist ./packages/claude-code/dist
COPY --link --from=builder /app/packages/connections/dist ./packages/connections/dist
COPY --link --from=builder /app/packages/generative-ui/dist ./packages/generative-ui/dist
COPY --link --from=builder /app/packages/routing/dist ./packages/routing/dist
COPY --link --from=builder /app/packages/voice/dist ./packages/voice/dist
COPY --link --from=builder /app/packages/sanitizer/dist ./packages/sanitizer/dist
COPY --link --from=builder /app/packages/vault/dist ./packages/vault/dist
COPY --link --from=builder /app/packages/agent-files/dist ./packages/agent-files/dist
COPY --link --from=builder /app/apps/api/dist ./apps/api/dist
COPY --link --from=builder /app/apps/worker/dist ./apps/worker/dist
# O que o agente com papel do worker le do disco ao lado do `dist` (as instrucoes dos papeis, a config dos MCPs e as skills,
# ADR 0050): sem estas tres pastas o worker nao sobe. A API le as dos papeis e das skills para a ficha do agente (ADR 0108).
COPY --link --from=pruner /app/apps/worker/roles ./apps/worker/roles
COPY --link --from=pruner /app/apps/worker/config ./apps/worker/config
COPY --link --from=pruner /app/apps/worker/skills ./apps/worker/skills
# As migrations rodam no initContainer, uma vez, antes dos processos (ADR 0024 e 0058): o migrador as le de
# packages/domain/migrations e packages/agents/migrations (a pasta fica ao lado do dist do pacote, que a resolve por
# caminho relativo a __dirname).
COPY --link --from=pruner /app/packages/domain/migrations ./packages/domain/migrations
COPY --link --from=pruner /app/packages/agents/migrations ./packages/agents/migrations
COPY --link --from=pruner /app/scripts/db ./scripts/db

# 127.0.0.1 dentro do container nao e alcancavel de fora dele, entao o bind
# padrao da API nao serve aqui. Quem limita a exposicao e a rede (a
# NetworkPolicy da API em producao), nao o bind. So vale no cluster: fora dele (sem KUBERNETES_SERVICE_HOST, um `docker run`
# solto) a API recusa subir com 0.0.0.0 (`assertLocalBind`, #470).
ENV API_HOST=0.0.0.0
ENV API_PORT=3001
EXPOSE 3001
# Os arquivos SQLite moram num volume montado em /data; sem volume (docker run solto), a pasta da imagem serve.
RUN mkdir -p /data && chown 1000:1000 /data
ENV API_DATABASE_PATH=/data/api.sqlite
ENV AGENTS_DATABASE_PATH=/data/agents.sqlite
# O usuario `node` (uid 1000), em numero: o Kubernetes (runAsNonRoot) so consegue verificar uid numerico.
USER 1000:1000
# A API. O node e o processo 1 e recebe SIGTERM direto. O worker e as migrations trocam o comando no manifesto. A imagem nao
# leva carregador nem segredo (#461): o que o servico le chega pelo ambiente do container (manifesto, ConfigMap e Secret).
CMD ["node", "apps/api/dist/main.js"]
