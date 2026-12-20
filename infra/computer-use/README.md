# Telas de computer use (testes locais)

Duas telas Linux em containers que o agente pi do worker opera: o `researcher` e o `coder` as recebem como servidores MCP de
`apps/worker/config/mcp.json`. O laço do agente continua no worker; a tela, o navegador e os programas ficam no container, e o
worker os alcança por `docker exec -i`, sem porta aberta.

| Container | O que tem | Onde o dono olha | Servidores MCP |
| --- | --- | --- | --- |
| `agent-desktop-box` | Ubuntu 24.04, Xvfb + openbox + tint2, Google Chrome visível, xterm e mousepad | noVNC: <http://localhost:6080/vnc.html> | `desktop`, `desktop-browser`, `desktop-shell` |
| `agent-webtop` | `linuxserver/webtop:ubuntu-xfce` (XFCE completo), Chromium visível | <https://localhost:6443> (certificado autoassinado) | `webtop`, `webtop-browser`, `webtop-shell` |

Em cada container:

- `computer-use-mcp` é o `agent-desktop mcp` (computer use pela árvore de acessibilidade, AT-SPI) dentro da sessão gráfica. O
  `docker exec` não herda o `DISPLAY` nem o D-Bus da sessão; a sessão grava os dois em `/tmp/agent-session/env` (`session-env`) e
  o script os lê. O worker passa `--headed`: clique, teclado e captura de tela usam entrada física no X da tela.
- `browser-mcp` é o `@playwright/mcp` preso, por CDP (`127.0.0.1:9222`, só dentro do container), ao navegador que já está aberto
  na tela. O agente e o dono veem a mesma janela, e os logins ficam no perfil do volume.
- `shell-mcp` (sem dependências, só o Node do container) dá ao agente a tool `shell`: um comando bash por chamada, como o
  usuário da tela e com o ambiente da sessão, sem TTY. As duas imagens trazem `gh` e `git`; o login do `gh` fica no volume
  (`gh auth login --web` dentro do container: o dono digita o código em github.com/login/device).
- O navegador abre na subida com `--force-renderer-accessibility` e um perfil próprio (o Chrome 136+ ignora a porta de depuração
  no perfil padrão). Se fechar, volta em 2 s.

## Subir

```sh
docker compose -f infra/computer-use/compose.yaml up -d --build
```

No `.env.local` da worktree (o worker lê na partida; reinicie o `pnpm dev` depois):

```sh
COMPUTER_USE_DESKTOP_CONTAINER=agent-desktop-box
COMPUTER_USE_WEBTOP_CONTAINER=agent-webtop
```

Sem essas variáveis, os quatro servidores ficam de fora da execução (`capability.unavailable`, `missing_env`), como em produção.
Cada execução do researcher ou do coder conta `mcp.connected` para os que subiram.

## Conferir sem o worker

```sh
docker exec agent-desktop-box sh -c '. /tmp/agent-session/env && agent-desktop status && agent-desktop list-apps'
docker exec -u abc agent-webtop sh -c '. /tmp/agent-session/env && agent-desktop list-windows'
docker exec agent-desktop-box curl -fsS http://127.0.0.1:9222/json/version
```

`accessibility: granted` e o navegador em `list-apps` querem dizer que a sessão está certa.

## Limites

- Uma tela por container: duas execuções ao mesmo tempo disputam o mesmo mouse, o mesmo teclado e o mesmo navegador.
- Os arquivos da tela ficam no container, não no workspace do projeto (o box do coder).
- O papel só recebe parte das tools (`mcpAllowTools` em `apps/worker/src/agents/general-agent/roles/catalog.ts`): sem sandbox,
  sessões, traces, `browser_run_code_unsafe` nem upload de arquivo. Mesmo assim, `desktop_launch` abre qualquer programa do
  container; trate a tela como um shell do usuário dela.
- O noVNC e o webtop não pedem senha e só escutam no `127.0.0.1` do host. O usuário `abc` do webtop tem `sudo` sem senha.
- Fora da ADR 0050 (o navegador do agente roda no box): é um experimento local, ligado só por variável de ambiente.
