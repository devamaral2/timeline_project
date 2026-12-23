# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e

# Imagem do box do coder (apps/agent-box, ADR 0050 e ADR 0057): o servidor MCP das ferramentas de arquivo, shell e navegador, um
# container por usuario. Contexto de build na raiz do monorepo. Nenhum segredo entra na imagem, e o box NAO roda o loader do
# 1Password: o dono (AGENT_BOX_OWNER_USER_ID) vem do Secret que o apps/box-controller cria para aquele usuario, e o JWKS do auth
# vem do manifesto. Nenhum segredo combinado chega ao box. Diferente das outras, o runner traz o que o coder usa: git, ripgrep e fd (grep e find),
# bash, o Chromium do Debian (o navegador do coder, que o box aciona pelo @playwright/mcp fixado, sem `npx`) e a tela do computador
# (ADR 0065): o servidor grafico (Xvfb), o gerenciador de janelas (openbox), o `xmodmap` dos acentos, o barramento D-Bus com a arvore de acessibilidade
# (AT-SPI), por onde o agent-desktop (versao fixada no package.json; o binario vem no pacote npm) le e opera a tela, e o x11vnc, que
# mostra a tela so para ver. So a porta do box e exposta: o X, o D-Bus e o x11vnc so tem soquete local e a depuracao do Chromium so
# atende o loopback.
#
#   docker build -f apps/agent-box/Dockerfile -t braid-agent-box .
#   docker compose -f apps/agent-box/compose.yaml up --build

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
RUN turbo prune @repo/agent-box --docker

FROM base AS deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS builder
COPY --from=pruner /app/out/full/ ./
COPY --from=pruner /app/tsconfig.base.json ./
RUN --mount=type=cache,id=turbo,target=/app/.turbo/cache \
    pnpm turbo run build --filter=@repo/agent-box

# --- prod-deps: so as dependencias de producao, com o cache do pnpm preso aqui -
FROM base AS prod-deps
COPY --from=pruner /app/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod

# --- runner: Node limpo (sem corepack nem pnpm), com as ferramentas do coder ----
FROM ${NODE_IMAGE} AS runner
ENV NODE_ENV=production

# git (o coder trabalha em repositorios), ripgrep e fd (as tools grep e find; no Debian o fd se chama fdfind), o Chromium do Debian
# (um .deb de verdade, nao um snap) com fontes, o Xvfb, o openbox, o D-Bus e o AT-SPI da tela, o x11vnc que a mostra, e tini para
# recolher os processos que o bash, o navegador e a tela deixam orfaos. O machine-id e gravado aqui porque a raiz do pod e so leitura
# e o D-Bus o exige. O `/run/systemd` que sobra dos pacotes sai: com `/run/systemd/seats` o agent-desktop acha que ha um logind e
# exige `/run/user/<uid>` para a entrada fisica (teclado e ponteiro), e no conteiner nao ha nem um nem outro.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git ripgrep fd-find chromium fonts-liberation xvfb openbox x11vnc x11-xserver-utils dbus at-spi2-core tini \
 && rm -f /etc/machine-id && dbus-uuidgen --ensure=/etc/machine-id \
 && rm -rf /run/systemd \
 && ln -s "$(command -v fdfind)" /usr/local/bin/fd

WORKDIR /app
COPY --link --from=prod-deps /app/ ./

# So o token por execucao de @repo/runtime (sem banco nem pi): o dist do pacote e o do box.
COPY --link --from=builder /app/packages/runtime/dist ./packages/runtime/dist
COPY --link --from=builder /app/apps/agent-box/dist ./apps/agent-box/dist

# O volume do workspace: uma pasta por projeto, o unico lugar onde as tools de arquivo escrevem, e o estado do box (diario das
# chamadas e posses) em `.box/`, e a pasta pessoal em `.home/` (o perfil do navegador e os logins da pessoa: nada disso sai quando o
# conteiner e trocado). O usuario `node` (uid 1000), em numero: o Kubernetes (runAsNonRoot) so verifica uid numerico. Cache e
# temporarios ficam fora do volume, no `/tmp`.
RUN mkdir -p /workspace && chown 1000:1000 /workspace
ENV WORKSPACE_ROOT=/workspace
# Dentro do container o bind precisa ser 0.0.0.0; quem limita a exposicao e a rede (so o pod da API chega, e um box nao chega a
# outro), alem do token por execucao assinado com o segredo deste usuario.
ENV AGENT_BOX_HOST=0.0.0.0
ENV AGENT_BOX_PORT=3800
# O navegador do coder e o da tela: o Chromium da imagem, visivel e sempre aberto, sem o sandbox do proprio Chromium (o seccomp e o
# AppArmor padrao do pod nao o deixam subir: `browserSandbox` em src/config.ts, provado pela fumaca) e sem baixar navegador. As tools `browser_*` (o @playwright/mcp na versao fixada do package.json) se prendem a ele.
ENV AGENT_BOX_CHROMIUM_PATH=/usr/bin/chromium
ENV AGENT_BOX_SCREEN=1
# A pasta pessoal no volume (o box a cria ao subir). O cache do npm, do pnpm, do pip e do navegador fica no /tmp.
ENV HOME=/workspace/.home
ENV XDG_CACHE_HOME=/tmp/cache
ENV npm_config_cache=/tmp/cache/npm
ENV npm_config_store_dir=/tmp/cache/pnpm
VOLUME ["/workspace"]
EXPOSE 3800
USER 1000:1000
WORKDIR /workspace
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/app/apps/agent-box/dist/main.js"]
