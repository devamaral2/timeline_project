# syntax=docker/dockerfile:1.7

# Imagem do servico de autenticacao (Fastify).
#
#   docker build -f apps/auth/Dockerfile -t timeline-auth .
#
# O auth depende de @repo/contracts (as constantes das chaves de dispositivo e de
# acesso e do link da agenda), de @repo/sqlite e de @repo/runtime (o token por
# execucao, ADR 0061): o turbo prune poda o monorepo a eles. O contexto continua
# sendo a raiz porque o lockfile e o
# pnpm-workspace.yaml vivem la.
#
# Duas particularidades deste servico, as duas verificadas no codigo:
#
# 1. findMonorepoRoot() sobe os diretorios ate achar pnpm-workspace.yaml e
#    LANCA se nao achar. O arquivo vem junto do out/json e precisa continuar
#    na raiz da imagem, senao o processo morre no bootstrap.
# 2. O banco e um arquivo SQLite (AUTH_DATABASE_PATH, num volume em /data; ADR
#    0025). bootstrap() abre o arquivo, aplica as migrations pendentes (com uma
#    copia antes) e chama SigningKeyService.ensureActive() ANTES do listen.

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
FROM base AS pruner
# Versao exata do turbo do pnpm-lock.yaml (conferida pelo teste de deriva).
ARG TURBO_VERSION=2.10.11
RUN --mount=type=cache,target=/root/.npm npm install --global "turbo@${TURBO_VERSION}"
COPY . .
RUN turbo prune @repo/auth --docker

# --- deps ------------------------------------------------------------------
FROM base AS deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# --- builder ---------------------------------------------------------------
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
    pnpm turbo run build --filter=@repo/auth

# --- prod-deps: so as dependencias de producao, com o cache do pnpm preso aqui -
FROM base AS prod-deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod

# --- runner: Node limpo, sem corepack, pnpm nem /root/.cache -------------------
FROM ${NODE_IMAGE} AS runner
ENV NODE_ENV=production
ENV ONEPASSWORD_SCOPE=auth-runtime
WORKDIR /app
COPY --link --from=prod-deps /app/ ./

COPY --link --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --link --from=builder /app/packages/runtime/dist ./packages/runtime/dist
COPY --link --from=builder /app/packages/sqlite/dist ./packages/sqlite/dist
COPY --link --from=builder /app/apps/auth/dist ./apps/auth/dist
# As migrations rodam na subida (ADR 0025): o migrador as le de apps/auth/migrations.
COPY --link --from=pruner /app/apps/auth/migrations ./apps/auth/migrations
COPY --link --from=pruner /app/scripts/onepassword ./scripts/onepassword
COPY --link --from=pruner /app/.env.example ./.env.example

# Mesmo motivo do bind da API: loopback dentro do container nao e alcancavel.
ENV AUTH_HOST=0.0.0.0
ENV AUTH_PORT=3002
EXPOSE 3002

# O auth tem /health/live e /health/ready. O live basta para o orquestrador
# saber que o processo esta de pe; o ready toca o banco. Sem curl na imagem
# slim, o fetch do proprio Node resolve.
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.AUTH_PORT||3002)+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# O arquivo SQLite mora num volume montado em /data; sem volume, a pasta da imagem serve.
RUN mkdir -p /data && chown 1000:1000 /data
ENV AUTH_DATABASE_PATH=/data/auth.sqlite
# O usuario `node` (uid 1000), em numero: o Kubernetes (runAsNonRoot) so consegue verificar uid numerico.
USER 1000:1000
CMD ["node", "scripts/onepassword/exec.mjs", "node", "apps/auth/dist/main.js"]
