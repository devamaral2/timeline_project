# syntax=docker/dockerfile:1.7

# Imagem do servico do agente (apps/agent-service), o box do coder (TDD item 8, ADR 0050). Mesmo molde do MCP: contexto de build
# na raiz do monorepo; nenhum segredo entra na imagem (o loader do 1Password, scope agent-service-runtime, os le em runtime).
# Diferente das outras quatro, o runner traz o que o coder usa: git, ripgrep e fd (grep e find), bash, o Chromium do Debian (o
# `playwright` MCP) e o `npx` (os MCPs stdio). So a porta do servico e exposta.
#
#   docker build -f apps/agent-service/Dockerfile -t braid-agent-service .
#   docker compose -f apps/agent-service/compose.yaml up --build

# Base fixada por digest (indice multi-arquitetura): a mesma nas cinco imagens, conferida por ops/production/dockerfiles.test.mjs.
# Para atualizar: docker buildx imagetools inspect node:24-bookworm-slim e troque o digest nos cinco arquivos (um commit).
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

# --- base: so para construir (corepack, pnpm); o runner NAO parte daqui ------
FROM ${NODE_IMAGE} AS base
# Mesma versao do packageManager do package.json raiz (conferida pelo teste de deriva).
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
RUN turbo prune @repo/agent-service --docker

FROM base AS deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS builder
COPY --from=pruner /app/out/full/ ./
COPY --from=pruner /app/tsconfig.base.json ./
RUN --mount=type=cache,id=turbo,target=/app/.turbo/cache \
    pnpm turbo run build --filter=@repo/agent-service

# --- prod-deps: so as dependencias de producao, com o cache do pnpm preso aqui -
FROM base AS prod-deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod

# --- runner: Node limpo (sem corepack nem pnpm), com as ferramentas do coder ----
FROM ${NODE_IMAGE} AS runner
ENV NODE_ENV=production
ENV ONEPASSWORD_SCOPE=agent-service-runtime

# git (o coder trabalha em repositorios), ripgrep e fd (as tools grep e find; no Debian o fd se chama fdfind), o Chromium do Debian
# (um .deb de verdade, nao um snap) com fontes, e tini para recolher os processos que o bash e o navegador deixam orfaos.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git ripgrep fd-find chromium fonts-liberation tini \
 && ln -s "$(command -v fdfind)" /usr/local/bin/fd

WORKDIR /app
COPY --link --from=prod-deps /app/ ./

# So o runtime e o protocolo de @repo/agents (sem banco): o dist do pacote e o do servico.
COPY --link --from=builder /app/packages/agents/dist ./packages/agents/dist
COPY --link --from=builder /app/apps/agent-service/dist ./apps/agent-service/dist
# O que o servico le do disco ao lado do `dist` (o papel, a config dos MCPs e as skills): sem estas tres pastas ele nao sobe.
COPY --link --from=pruner /app/apps/agent-service/roles ./apps/agent-service/roles
COPY --link --from=pruner /app/apps/agent-service/config ./apps/agent-service/config
COPY --link --from=pruner /app/apps/agent-service/skills ./apps/agent-service/skills
COPY --link --from=pruner /app/scripts/onepassword ./scripts/onepassword
COPY --link --from=pruner /app/.env.example ./.env.example

# O box: o workspace do coder e o unico lugar onde as tools de arquivo escrevem. O usuario `node` (uid 1000), em numero: o
# Kubernetes (runAsNonRoot) so verifica uid numerico. O HOME dele guarda o cache do npx dos MCPs stdio.
RUN mkdir -p /workspace && chown 1000:1000 /workspace
ENV AGENT_SERVICE_SANDBOX=container
ENV WORKSPACE_ROOT=/workspace
# Dentro do container o bind precisa ser 0.0.0.0; quem limita a exposicao e a rede (so o worker chega), alem do Bearer.
ENV AGENT_SERVICE_HOST=0.0.0.0
ENV AGENT_SERVICE_PORT=3800
# O playwright MCP (npx) usa o Chromium da imagem: sem sandbox do Chromium (o container e o sandbox) e sem baixar navegador.
ENV PLAYWRIGHT_MCP_BROWSER=chromium
ENV PLAYWRIGHT_MCP_EXECUTABLE_PATH=/usr/bin/chromium
ENV PLAYWRIGHT_MCP_SANDBOX=false
ENV HOME=/home/node
EXPOSE 3800
USER 1000:1000
WORKDIR /workspace
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/app/scripts/onepassword/exec.mjs", "node", "/app/apps/agent-service/dist/main.js"]
