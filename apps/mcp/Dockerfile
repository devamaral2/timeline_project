# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e

# Imagem do servidor MCP (apps/mcp). Mesmo molde da API: contexto de build na
# raiz do monorepo; nenhum segredo entra na imagem nem em runtime: o MCP nao
# tem segredo proprio e chama a API de volta pelo auth.
#
#   docker build -f apps/mcp/Dockerfile -t braid-mcp .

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
RUN turbo prune @repo/mcp --docker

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
    pnpm turbo run build --filter=@repo/mcp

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

# O alcance da chave de acesso e o teto do corpo vem de `@repo/contracts` (os mesmos do auth); o token por execucao do auth,
# de `@repo/runtime/auth-run-token`. So o dist dos pacotes.
COPY --link --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --link --from=builder /app/packages/runtime/dist ./packages/runtime/dist
COPY --link --from=builder /app/apps/mcp/dist ./apps/mcp/dist

# Dentro do container o bind precisa ser 0.0.0.0; quem limita a exposicao e a
# NetworkPolicy do cluster (so o auth chega), alem da credencial.
# So vale no cluster: fora dele (sem KUBERNETES_SERVICE_HOST) o MCP recusa subir com 0.0.0.0 (`assertLocalBind`, #470).
ENV MCP_HOST=0.0.0.0
ENV MCP_PORT=3003
EXPOSE 3003
# O usuario `node` (uid 1000), em numero: o Kubernetes (runAsNonRoot) so consegue verificar uid numerico.
USER 1000:1000
CMD ["node", "apps/mcp/dist/main.js"]
