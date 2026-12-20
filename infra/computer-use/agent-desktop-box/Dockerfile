# agent-desktop-box: uma tela Linux (Xvfb + openbox) com o Chrome visivel, para o agente pi do worker operar por
# `docker exec`: computer use pelo agent-desktop (arvore de acessibilidade) e o navegador pelo @playwright/mcp preso ao
# mesmo Chrome. O dono olha a tela pelo noVNC. Contexto do build: infra/computer-use.
FROM node:24-bookworm-slim AS node

FROM ubuntu:24.04

ARG AGENT_DESKTOP_VERSION=1.4.1
ARG PLAYWRIGHT_MCP_VERSION=0.0.87

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    TZ=America/Sao_Paulo \
    DISPLAY=:99 \
    AGENT_SESSION_ENV=/tmp/agent-session/env

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg git tini tzdata \
      xvfb x11-utils xdotool openbox tint2 xterm lxterminal mousepad \
      dbus dbus-x11 at-spi2-core libatk-bridge2.0-0t64 \
      x11vnc novnc websockify \
      fonts-dejavu fonts-liberation fonts-noto-color-emoji \
 && curl -fsSLo /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
 && apt-get install -y --no-install-recommends /tmp/chrome.deb \
 && rm -f /tmp/chrome.deb \
 && install -d -m 0755 /etc/apt/keyrings \
 && curl -fsSLo /etc/apt/keyrings/githubcli-archive-keyring.gpg https://cli.github.com/packages/githubcli-archive-keyring.gpg \
 && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/*

# O Node da mesma imagem que o resto do repo usa; o do apt do Ubuntu 24.04 e velho demais para o @playwright/mcp.
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && npm install -g --no-fund --no-audit --allow-scripts=agent-desktop "agent-desktop@${AGENT_DESKTOP_VERSION}" "@playwright/mcp@${PLAYWRIGHT_MCP_VERSION}" \
 && npm cache clean --force \
 && agent-desktop version

# O usuario `ubuntu` da imagem base ocupa o uid 1000; o desktop e do usuario `agent`.
RUN userdel -r ubuntu 2>/dev/null || true \
 && useradd --uid 1000 --create-home --shell /bin/bash agent \
 && mkdir -p /tmp/.X11-unix \
 && chmod 1777 /tmp/.X11-unix

COPY bin/computer-use-mcp bin/browser-mcp bin/shell-mcp bin/session-env /usr/local/bin/
COPY agent-desktop-box/start-desktop.sh agent-desktop-box/abrir-chrome /usr/local/bin/
RUN chmod 0755 /usr/local/bin/computer-use-mcp /usr/local/bin/browser-mcp /usr/local/bin/shell-mcp /usr/local/bin/session-env \
      /usr/local/bin/start-desktop.sh /usr/local/bin/abrir-chrome

USER agent
WORKDIR /home/agent
EXPOSE 6080
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/usr/local/bin/start-desktop.sh"]
