---
status: proposed
date: 2026-12-20
---

# Um box por usuário, criado com o usuário; o agente segue no worker

## Contexto

A ADR 0050 pôs o laço do agente no worker e deixou no box só as ferramentas que precisam de isolamento (arquivos, shell e
navegador). Mas havia **um box para todos**: uma pasta por projeto, o mesmo `AGENT_RUN_TOKEN_SECRET` do worker e do MCP do app, e o
token do 1Password dentro do container. A auditoria da PR 419 apontou o que isso permite: o `bash` de um coder lê o token do
1Password e o segredo que o MCP do app aceita, uma execução alcança os projetos das outras, e nada prende um box a um usuário.

A comparação com Hermes Agent, OpenClaw e n8n mostrou o mesmo desenho nos três: o laço e as chaves fora do sandbox, um sandbox por
usuário, e o sandbox tratado como não confiável.

O dono decidiu (20/12): o agente roda no worker, sem alterar arquivos da aplicação; shell, arquivos e Chrome são chamadas ao
sandbox do usuário por API; o mesmo agente trabalha nos arquivos do computador do dono com acesso completo, como num harness comum;
cada usuário ganha o próprio container quando é criado, e nenhum usuário alcança o container de outro. Depois (20/12, 22:49):
quem não tem container ganha um quando a aplicação sobe de novo; o container pausa; e o Bonsai é o sanitizador de toda resposta que
vem da internet, sem permissão nenhuma, respondendo só sim ou não para prompt injection, e no sim o processo para.

## Decisão

1. **Um box por usuário.** Nome, endereço e segredo do box saem do id do usuário por funções puras (`@repo/runtime/user-box`): o
   nome é um hash do id (`box-<24 hex>`), o endereço é o Service com esse nome no namespace `braid-boxes`, e o segredo é
   `HMAC(AGENT_BOX_MASTER_SECRET, id)`. O worker chama com o `userId` da execução, que vem do banco. **Alterado pela ADR 0061**: o
   token da chamada é assinado pelo auth, e o segredo derivado é a credencial anterior.
2. **O box confere o dono.** O box recebe só o próprio segredo e o id do dono (`AGENT_BOX_TOKEN_SECRET`,
   `AGENT_BOX_OWNER_USER_ID`). Um token de outro usuário não fecha a assinatura; um que fechasse com outro `userId` é `403`. O segredo
   mestre fica no worker e no controlador; o `AGENT_RUN_TOKEN_SECRET` (do MCP do app) nunca chega a um box, e o worker recusa subir
   com os dois iguais. O box não carrega o 1Password. **Alterado pela ADR 0061**: o box confere a assinatura do auth, o destino
   `computer`, o papel `coder` e o dono.
3. **O box nasce com o usuário.** Um gatilho no banco do auth grava um pedido de box na mesma transação de todo `INSERT INTO users`,
   e os usuários que já existem ganham um na migração. O auth entrega os pedidos ao `apps/box-controller`, e o que falha volta. O
   controlador aplica, por server-side apply, o Secret, o volume, o Deployment e o Service daquele usuário. Aplicar de novo não muda
   nada. Só o controlador tem credencial do Kubernetes, e só para esses quatro tipos no `braid-boxes`.
4. **A rede isola.** O `braid-boxes` nega tudo por padrão. Só o pod da API entra num box, e o box só sai para o DNS e a internet
   pública: não alcança outro box, o controlador, a API, o MCP, o auth nem o Kubernetes. Os pods seguem o perfil `restricted`.
5. **O worker não tem mãos.** O agente geral no worker não importa `child_process` nem grava em disco
   (`test/arquitetura/agente-sem-maos-no-worker.test.ts`); arquivos, shell e navegador vão ao box do usuário.
6. **Modo local.** O mesmo servidor do box roda no computador do dono (`AGENT_BOX_MODE=local`) com acesso completo: o diretório de
   trabalho é a pasta escolhida (padrão: a pessoal), caminhos absolutos valem na máquina toda, e o estado do box fica fora dos arquivos
   do dono. Continua preso a um dono e a um segredo. O worker usa o box local quando `AGENT_LOCAL_BOX_URL` existe. Em `pnpm dev` é
   o que sobe.
7. **Pausa e reconciliação.** O pedido leva o estado: `running`, ou `paused` quando o usuário está suspenso ou desativado (o
   Deployment fica com `replicas: 0`, e o volume fica). Mudar o status do usuário reabre o pedido dele no mesmo gatilho. Toda vez que
   o auth sobe, ele reabre todos os pedidos: o controlador aplica de novo, e quem não tem container ganha um.
8. **O Bonsai sanitiza o que entra da internet.** **Substituído pela
   [ADR 0062](./0062-sanitizador-e-modelo-barato-na-nuvem.md)**: a conferência é feita por um modelo barato na nuvem, está
   sempre ligada e cobre também o terminal e os arquivos do box. O que vinha aqui: Antes de o modelo ler, o resultado das ferramentas que trazem conteúdo de fora (a
   web, os MCPs externos, as ferramentas `browser_*` do box e o Gmail) vai ao Bonsai, em pedaços de 6 mil caracteres, com a resposta
   presa a `sim` ou `não`. O Bonsai não vê ferramenta e não age. No `sim` a ferramenta falha e o sinal da execução aborta com
   `PromptInjectionError`, que não tenta de novo; o conteúdo não chega ao modelo nem ao log. Sem resposta do Bonsai o conteúdo é
   retido e o modelo recebe só um aviso. `AGENT_INJECTION_GUARD`: vazio liga quando há `BONSAI_URL`, `required` liga sempre (o
   manifesto de produção usa este), `off` desliga.

## Consequências

- O que a auditoria listou como 1 (token do 1Password legível pelo coder), 3 (o mesmo segredo nos pods, no caso do box) e 5
  (workspaces compartilhados) deixa de valer para o box. O item 4 (papéis sem checagem de dono) fica coberto para o box: um usuário
  só usa o próprio.
- Cada usuário custa um volume, e um pod enquanto não está pausado. Pausar por falta de uso e apagar o box de quem saiu ficam para
  depois.
- O box local só é alcançado por um worker na mesma máquina. Um worker de produção falando com o computador do dono precisa de uma
  conexão aberta a partir do computador (pareamento e túnel reverso), ainda não feita.
- A tela visível do desktop (noVNC) fica fora desta decisão. **Alterado pela ADR 0065**: o box passou a ter tela e um navegador só.
- (**Substituído pela ADR 0062**) O que o sanitizador ainda não lê: o que o `bash` do box baixa (um `curl`), o WebFetch do provider `claude_code` (roda no
  processo do Claude Code) e imagens. Numa CPU o Bonsai lê alguns milhares de tokens por minuto, então uma página longa atrasa a
  execução; o prazo de cada pergunta é de 120 s, e passado ele o conteúdo é retido.
- Detalhes: `docs/runbook/agent-box.md`.
