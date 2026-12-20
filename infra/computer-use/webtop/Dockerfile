# linuxserver/webtop:ubuntu-xfce com o que o agente pi do worker precisa para operar a tela por `docker exec`: o
# agent-desktop (computer use pela arvore de acessibilidade), o @playwright/mcp preso ao Chromium visivel, um barramento
# D-Bus de sessao num endereco fixo e o Chromium aberto no login. Contexto do build: infra/computer-use.
FROM node:24-bookworm-slim AS node

FROM lscr.io/linuxserver/webtop:ubuntu-xfce

ARG AGENT_DESKTOP_VERSION=1.4.1
ARG PLAYWRIGHT_MCP_VERSION=0.0.87

ENV AGENT_SESSION_ENV=/tmp/agent-session/env

# O gh do repositorio oficial do GitHub (o do apt da distribuicao fica para tras).
RUN install -d -m 0755 /etc/apt/keyrings \
 && curl -fsSLo /etc/apt/keyrings/githubcli-archive-keyring.gpg https://cli.github.com/packages/githubcli-archive-keyring.gpg \
 && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh git \
 && rm -rf /var/lib/apt/lists/*

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -sf ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && npm install -g --no-fund --no-audit --allow-scripts=agent-desktop "agent-desktop@${AGENT_DESKTOP_VERSION}" "@playwright/mcp@${PLAYWRIGHT_MCP_VERSION}" \
 && npm cache clean --force \
 && agent-desktop version

COPY bin/computer-use-mcp bin/browser-mcp bin/shell-mcp bin/session-env webtop/agent-chromium /usr/local/bin/
COPY webtop/startwm.sh /defaults/startwm.sh
COPY webtop/agent-chromium.desktop /etc/xdg/autostart/agent-chromium.desktop
COPY webtop/runtime-dir.sh /custom-cont-init.d/10-agent-runtime-dir
RUN chmod 0755 /usr/local/bin/computer-use-mcp /usr/local/bin/browser-mcp /usr/local/bin/shell-mcp /usr/local/bin/session-env \
      /usr/local/bin/agent-chromium /defaults/startwm.sh /custom-cont-init.d/10-agent-runtime-dir
