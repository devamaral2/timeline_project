---
status: accepted
date: 2026-12-31
---

# Os comandos da barra "/" do chat, e só o agente que tem a skill atende

Usa os recursos do [ADR 0096](0096-recursos-de-cada-agente-escolhidos-pela-pessoa.md) e as skills do
[ADR 0097](0097-skills-que-vem-com-o-app-e-skills-que-a-pessoa-instala.md).

## Contexto

A barra "/" do chat só completava cinco atalhos. `/model`, `/modelo`, `/app`, `/compact` e `/email` funcionavam, mas quem não os
conhecia não os achava, e não havia comando para provedores, projetos, tema e conexões. As skills e os servidores MCP que a pessoa
ligou nos agentes dela não apareciam em lugar nenhum do chat.

Havia um problema a mais com as skills: elas são **de alguns agentes**, e quem escolhe o agente é o Roteador, pelo assunto da
mensagem. "/tdd crie um lembrete" podia cair num agente sem a skill, que responderia como se a tivesse usado.

## Decisão

1. **Há dois tipos de comando.** Os **do app** a própria tela executa e não viram mensagem; a lista é fechada e fica em
   `@repo/contracts` (`APP_CHAT_COMMANDS`). Os **da pessoa** vão como mensagem e o servidor os entende: `/compact`, `/email` e um por
   skill e por servidor MCP que algum agente dela tem ligado. Saem de `GET /api/requests/commands`.
2. **O comando diz quem o tem.** Cada um traz os agentes que o podem atender (`agents`), e a tela põe o ícone deles na linha e, com o
   nome já escrito, em cima do campo ("Vai para Programador"). Lista vazia é comando da conversa, ou skill que a Conversa também tem.
3. **O comando restringe o Roteador, não o substitui.** Com um agente só, ele é o escolhido. Com vários, o Roteador escolhe entre
   eles (`onlyAgents`). Uma mensagem comum segue como antes: o Roteador escolhe entre todos, com ou sem a skill.
4. **A mesma função decide na lista e na execução** (`agentCommands`): o worker relê os agentes e as skills ao receber a mensagem.
   Se ninguém mais tem o comando, a resposta diz isso, sem chamar modelo. Se o agente tem a skill mas ela não montou (o computador não
   ligou, o servidor MCP está fora), ele é avisado e começa dizendo isso. O agente que roda no Claude (local) não conta como dono: ele
   usa as skills do próprio Claude Code. Sem outro dono, a mensagem segue ao Roteador como foi escrita, para poder chegar a ele.
5. **A lista depende de quem lê a próxima mensagem.** Pelo Roteador, todos os comandos da pessoa. No modo modelo, só os da conversa.
   Com o Claude Code da assinatura, os dele (ADR 0037). Com um modelo do computador, nenhum.
6. **Um servidor MCP é um comando**, com o nome do servidor (`/context7`). O que pede chave só aparece com ela no Vault.
7. **O nome é único.** A skill com o nome de um comando do app vira `/skill:nome`, e o servidor, `/mcp:nome`. A instalada com o nome
   de uma skill que o app ganhou depois não vira comando: a execução monta a do app.

## Alternativas rejeitadas

- **Mostrar só as skills do agente que vai atender.** Ele só é conhecido depois de a mensagem ser enviada.
- **Dar a skill chamada ao agente que o Roteador escolher.** Passaria por cima do que a pessoa ligou em cada um (ADR 0096) e do papel:
  a skill do Programador pede terminal, que o organizador não tem.
- **Um comando por prompt do servidor MCP.** Listá-los exige conectar com a chave da pessoa, que só o worker abre (ADR 0066). A API
  teria de pedir a ele a cada "/" digitado.
- **A API devolver também os comandos do app.** Cada um deles abre uma tela do cliente: um que o cliente não conhece não faria nada.

## Consequências

- Comando do app novo: uma linha em `APP_CHAT_COMMANDS`, a ação em cada cliente e a linha no enum `ChatCommand` do Android, que um teste
  compara com o contrato.
- Skill do app que exige um recurso além do dela (o terminal, o computador) entra em `APP_SKILL_NEEDS`; um teste do worker confere com
  o `SKILL.md`.
- `/projects` lista os projetos dentro do chat, porque o app não tem uma tela só deles.
- Com um dono só, o comando pula o Roteador e, com ele, o rótulo `SENSIVEL` que o modelo do Roteador dá. O sanitizador por padrões
  segue rodando antes, na API e no worker. `/email` e `fallback:` já pulavam; agora vale para quase todas as skills.
- O comando vale para a mensagem que ele abre. A seguinte, sem ele, volta ao Roteador inteiro, que recebe quem respondeu antes.
- O desktop (`apps/desktop`) ainda não tem a lista. O comando escrito inteiro funciona nele, porque quem o lê é o worker.
