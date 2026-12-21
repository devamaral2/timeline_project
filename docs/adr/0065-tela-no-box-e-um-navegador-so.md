---
status: proposed
date: 2026-12-21
---

# O box de cada pessoa tem tela, e o navegador é um só

## Contexto

A ADR 0057 deu um box a cada usuário e deixou a tela visível de fora: o `coder` usava um Chromium sem janela por execução, e a
única tela visível era a de contêineres de teste no computador do dono, que não existem em produção e não servem a mais de uma pessoa.
A spec #433 pede que o box vire o **computador** da pessoa: arquivos, terminal, navegador e tela, com os logins dela.

## Decisão

1. **A tela mora no box.** O mesmo contêiner sobe com o servidor gráfico (Xvfb), o gerenciador de janelas (openbox) e o Chromium do
   Debian, visível e sempre aberto. A imagem liga a tela com `AGENT_BOX_SCREEN=1`; no modo `local` ela não existe.
2. **Um navegador só.** As ferramentas `browser_*` se prendem a esse Chromium pelo CDP (`@playwright/mcp --cdp-endpoint`, porta 9222
   só no loopback) em vez de abrir um por execução. O que o agente abre está na tela, com o mesmo perfil, e `release` e `cancel` não
   o fecham. Antes de agir, o box traz para a frente a aba em que o agente está.
3. **Posse da tela**, como a posse do workspace: uma execução por vez usa as ferramentas da tela; outra recebe um erro de ferramenta
   que diz o motivo. `release`, `cancel` e o vencimento (`AGENT_BOX_IDLE_MS`) a liberam. Toda ferramenta da tela passa por um ponto
   só (`Box.enterScreen`).
4. **A pasta pessoal fica no volume** (`HOME=/workspace/.home`): o perfil do navegador (`~/.config/chromium-computador`), os logins e
   os arquivos da pessoa. O cache HTTP e os temporários ficam no `/tmp`; o que os sites guardam (inclusive o `CacheStorage` de
   service workers) é dado do perfil e fica no volume. O box fecha o navegador pelo CDP ao desligar: só assim o Chromium grava os
   cookies (um `SIGTERM` os perde) e volta com as abas e os logins de sessão.
5. **A sessão se cuida sozinha.** O processo do box supervisiona os processos da sessão; o que cai volta, sem reiniciar o contêiner, sem derrubar
   comandos em andamento nem o diário.
6. **Nada muda no isolamento.** Mesmo perfil `restricted`, sem root, sem capabilities, seccomp padrão, raiz só leitura, sem conta de
   serviço, mesma rede e mesmo Service. O X só tem soquete local e nenhum processo da tela recebe o segredo do box.

## As ferramentas da tela inteira (#440)

1. **O box oferece `desktop_*`** no mesmo MCP das outras: o `agent-desktop mcp` de cada execução, na versão fixada no
   `package.json` do box (o binário vem no pacote npm; nada é baixado numa execução). Seguem o token, a chave da chamada, o diário, o
   cancelamento (os processos morrem) e a posse da tela. No modo `local` não há tela e elas não aparecem.
2. **A lista fechada é do box** (antes era do catálogo de papéis do worker): observar e agir. Sem sandbox, sessões, traces,
   notificações, clipboard e teclas presas. Comando de terminal é o `bash`; o `desktop_launch` passa pela mesma trava de comando
   destrutivo.
3. **A sessão gráfica ganha o D-Bus** e a árvore de acessibilidade (AT-SPI), e o Chromium sobe com `--force-renderer-accessibility`.
4. **O print da tela inteira** vai para um arquivo do projeto, que o box escolhe, e o modelo o vê com `read`.
5. **O texto das `desktop_*` passa pela conferência de conteúdo** como o das `browser_*`.
6. **Entrada física, menos o clique.** A tela é de verdade, então o padrão é `--headed`. `desktop_click` e `desktop_right_click` vão
   por um segundo processo sem `--headed`, que aciona o elemento pela árvore de acessibilidade: o clique físico confere antes o ponto na
   árvore, e no Chromium essa conferência recusa qualquer elemento da página (`sibling_overlap`). `desktop_double_click` e
   `desktop_hover` não funcionam em página web (ficam na lista, para outros programas); para páginas há as `browser_*`.
7. **A imagem não tem `/run/systemd`**: com ele o `agent-desktop` acha que há um logind e recusa a entrada física.
8. **As telas locais saíram**, com os servidores de MCP e as variáveis delas. O worker não alcança contêiner por linha de comando
   (`test/arquitetura`). O `researcher` não tem tela.

## O que muda na ADR 0057

- A frase "A tela visível do desktop (noVNC) fica fora desta decisão" deixa de valer para a tela em si; ver a tela pelo app continua
  fora (spec #433, tickets seguintes).
- O `emptyDir` da pasta pessoal saiu do Deployment; o pedido de memória do pod passou de 512 MiB para 768 MiB.

## Consequências

- O agente age no navegador com os logins da pessoa. O texto das ferramentas `browser_*` segue passando pelo Bonsai (ADR 0057).
- A posse da tela coordena as execuções, não é uma fronteira de segurança: o `bash` do `coder` roda no mesmo contêiner, com o mesmo
  usuário, e alcança o perfil, o CDP e o soquete do X. O computador é de uma pessoa só, e o isolamento continua sendo o contêiner.
- Depois de uma queda do navegador ou do contêiner (sem o fechamento pelo CDP), ele pode voltar na página inicial do Debian, em vez
  das abas de antes (uma requisição para a internet), e perder os cookies dos últimos segundos.
- Cada computador ligado passa a gastar a memória da tela parada, e a imagem cresce (o Xvfb traz as bibliotecas do Mesa).
- Detalhes: `docs/runbook/agent-box.md`.
