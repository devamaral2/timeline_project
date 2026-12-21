# syntax=docker/dockerfile:1.7

# Imagem do frontend (Next.js).
#
#   docker build -f apps/web/Dockerfile -t timeline-web \
#     --build-arg "BUILD_NONCE=$(date +%s%N)" --build-arg "OP_ENVIRONMENT_ID=<id do Environment>" \
#     --secret id=onepassword-token,env=OP_SERVICE_ACCOUNT_TOKEN .
#
# O web e o unico dos quatro que precisa de segredo em BUILD time, e nao em
# runtime. Dois motivos, os dois estruturais do Next:
#
# 1. NEXT_PUBLIC_* e inlined no bundle pelo next build. Passar essas variaveis
#    no `docker run` nao tem efeito nenhum: o valor ja foi congelado.
# 2. rewrites() e avaliado durante o build e serializado no routes-manifest,
#    entao BACKEND_URL tambem e decidido aqui. Em compose isso quer dizer o
#    nome do servico do gateway (http://auth:3002), nao 127.0.0.1.
#
# Por isso o .env entra como secret do BuildKit, montado so durante o RUN do
# build: ele nao vira camada e nao aparece em `docker history`. Nunca use ARG
# nem ENV para isso — ARG fica gravado no metadado da imagem.
#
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
RUN turbo prune @repo/web --docker

# --- deps ------------------------------------------------------------------
FROM base AS deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# --- builder ---------------------------------------------------------------
# Este e o estagio que le o 1Password, entao o passo de build abaixo roda em TODO build: o BUILD_NONCE (obrigatorio, muda a
# cada build) entra no ambiente do RUN e invalida o cache dele, enquanto base, pruner e deps seguem em cache. Nao use
# --no-cache-filter aqui: o BuildKit entrega um cache mount vazio a um passo sem cache, e o turbo nunca acertaria.
FROM deps AS builder
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=pruner /app/out/full/ ./

# turbo prune NAO copia o que esta em globalDependencies do turbo.json, e todo
# tsconfig do repo faz extends de ../../tsconfig.base.json. Sem esse arquivo o
# extends falha, o skipLibCheck: true da base se perde e o tsc passa a checar
# os .d.ts das dependencias — o build morre dentro do ulid, num erro que nao
# tem nada a ver com o codigo daqui.
COPY --from=pruner /app/tsconfig.base.json ./
COPY --from=pruner /app/scripts/onepassword ./scripts/onepassword
COPY --from=pruner /app/.env.example ./.env.example
ARG OP_ENVIRONMENT_ID
ARG BUILD_NONCE

# O token e montado como secret temporario do BuildKit. O carregador resolve as
# variaveis antes do next build, sem gravar um .env na imagem.
# Os caches de turbo (compartilhado pelas quatro imagens) e do Next ficam fora da camada. O hash do turbo inclui
# BACKEND_URL, AUTH_SERVICE_URL e NODE_ENV (globalEnv do turbo.json): um valor novo do 1Password e um miss aqui dentro.
RUN --mount=type=cache,id=turbo,target=/app/.turbo/cache \
    --mount=type=cache,id=next-cache,target=/app/apps/web/.next/cache \
    --mount=type=secret,id=onepassword-token,target=/run/secrets/onepassword-token \
    test -n "${BUILD_NONCE:?BUILD_NONCE must be supplied as a build argument (a value that changes on every build)}" && \
    OP_SERVICE_ACCOUNT_TOKEN="$(cat /run/secrets/onepassword-token)" \
    OP_ENVIRONMENT_ID="${OP_ENVIRONMENT_ID:?OP_ENVIRONMENT_ID must be supplied as a build argument}" \
    ONEPASSWORD_SCOPE=web-build \
    node scripts/onepassword/exec.mjs /app/node_modules/.bin/turbo run build --filter=@repo/web

# --- runner ----------------------------------------------------------------
FROM ${NODE_IMAGE} AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# O output standalone ja carrega o node_modules que o tracing do Next provou
# necessario — este estagio nao roda pnpm install nenhum. O .next/static fica
# de fora do standalone por design e precisa ser copiado a parte.
COPY --link --from=builder /app/apps/web/.next/standalone ./
COPY --link --from=builder /app/apps/web/.next/static ./apps/web/.next/static

# server.js do standalone le HOSTNAME e PORT.
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
EXPOSE 3000
# O usuario `node` (uid 1000), em numero: o Kubernetes (runAsNonRoot) so consegue verificar uid numerico.
USER 1000:1000
CMD ["node", "apps/web/server.js"]
