# syntax=docker/dockerfile:1.7

# Imagem do controlador dos boxes (apps/box-controller, ADR 0057): cria o box de cada usuario que o auth pede, por server-side apply
# no namespace dos boxes. Contexto de build na raiz do monorepo; nenhum segredo entra na imagem (o loader do 1Password, scope
# box-controller-runtime, traz o AGENT_BOX_MASTER_SECRET e o BOX_CONTROLLER_TOKEN em runtime).
#
#   docker build -f apps/box-controller/Dockerfile -t braid-box-controller .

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

FROM base AS pruner
# Versao exata do turbo do pnpm-lock.yaml (conferida pelo teste de deriva).
ARG TURBO_VERSION=2.10.11
RUN --mount=type=cache,target=/root/.npm npm install --global "turbo@${TURBO_VERSION}"
COPY . .
RUN turbo prune @repo/box-controller --docker

FROM base AS deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS builder
COPY --from=pruner /app/out/full/ ./
COPY --from=pruner /app/tsconfig.base.json ./
# Cache local do turbo, compartilhado pelas quatro imagens: o hash do turbo inclui as variaveis de globalEnv, entao
# um valor novo e um miss dentro deste mesmo passo.
RUN --mount=type=cache,id=turbo,target=/app/.turbo/cache \
    pnpm turbo run build --filter=@repo/box-controller

# --- prod-deps: so as dependencias de producao, com o cache do pnpm preso aqui -
FROM base AS prod-deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod

# --- runner: Node limpo, sem corepack, pnpm nem /root/.cache -------------------
FROM ${NODE_IMAGE} AS runner
ENV NODE_ENV=production
ENV ONEPASSWORD_SCOPE=box-controller-runtime
WORKDIR /app
COPY --link --from=prod-deps /app/ ./

# O nome, o endereco e o segredo de cada box vem de `@repo/runtime/user-box` (o mesmo modulo do worker): so o dist do pacote.
COPY --link --from=builder /app/packages/runtime/dist ./packages/runtime/dist
COPY --link --from=builder /app/apps/box-controller/dist ./apps/box-controller/dist
COPY --link --from=pruner /app/scripts/onepassword ./scripts/onepassword
COPY --link --from=pruner /app/.env.example ./.env.example

# Dentro do container o bind precisa ser 0.0.0.0; quem limita a exposicao e a NetworkPolicy (so o auth chega), alem do Bearer.
ENV BOX_CONTROLLER_HOST=0.0.0.0
ENV BOX_CONTROLLER_PORT=3810
EXPOSE 3810
# O usuario `node` (uid 1000), em numero: o Kubernetes (runAsNonRoot) so consegue verificar uid numerico.
USER 1000:1000
CMD ["node", "scripts/onepassword/exec.mjs", "node", "apps/box-controller/dist/main.js"]
