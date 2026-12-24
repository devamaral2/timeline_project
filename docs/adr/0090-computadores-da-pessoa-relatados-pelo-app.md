---
status: accepted
date: 2026-12-24
---

# Os computadores da pessoa são relatados pelo app e guardados por pessoa

Ticket #526, spec #501. Usa o desenho do relato do [ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md) e
acompanha o [ADR 0072](./0072-chave-no-servidor-assinatura-e-agentes-da-maquina.md) (os agentes da máquina).

## Contexto

O "Modelos e agentes" precisa saber, sem pedir nada à pessoa, em quais computadores dela o app `candeia` está aberto e quais
programas de agente (Claude, OpenCode, Codex) cada um tem, com conta ou sem. Só o app sabe. "Computador" já é o ambiente da pessoa
na nuvem (ADR 0065), então a máquina dela precisa de outro termo no código e no glossário.

## Decisão

1. **Termo.** No código e na API é `machine` (`Máquina da pessoa` no glossário); na tela continua "computador". Rotas em
   `/api/ai/machines` (o auth já trata `/api/ai*` como o recurso `agent`; `/api/computer*` é o da nuvem e não se usa).
2. **O app relata, a API guarda.** `PUT /api/ai/machines/{id}` com `{name, os, appVersion, programs[]}`, um objeto estrito
   (campo extra é 400). O id é um UUID que o app sorteia na primeira vez e guarda; o `machineUniqueId` do sistema não serve (vem do
   sistema, é o mesmo para qualquer programa que o leia e sobrevive à reinstalação). O id é da instalação do app: as contas que
   entram nela relatam o mesmo id, e a API o guarda por pessoa, sem nunca cruzá-lo entre pessoas. Por programa: `program`, `state` (`ready`, `signed_out`, `missing`) e `version`
   (nula só quando falta ou não deu para ler). **Nunca** credencial, e-mail, plano, caminho de arquivo nem usuário do sistema:
   o contrato não tem campo para isso, o nome só aceita letras, números e poucos sinais, e a versão só o que uma versão tem.
3. **O nome pode trazer o usuário.** O app tira o usuário do sistema do nome da máquina antes de enviar (sem diferenciar
   maiúsculas, tudo se o usuário tem 3 letras ou mais, só a palavra inteira se tem menos) e cai em "Meu computador" quando não
   sobra nada. A API não confia nisso: o contrato recusa o que tem `/`, `\`, `@` e `:`.
4. **Guarda por pessoa no `app.db`**, tabela `machines` (migration `0033`), chave `(user_id, id)`: o mesmo id em duas pessoas são
   duas linhas. No máximo 10 por pessoa; uma máquina nova além disso é 409 `machine_limit_reached`, e as que já existem seguem
   atualizando. Repetir o relato é um upsert, nunca duplica. As três rotas são só da sessão da dona (`sessionOnly`: chave de
   acesso e token por execução levam 403); outra pessoa recebe 404 ao remover o que não é dela.
5. **Ligada ou desligada se calcula na leitura**, de `last_seen_at` com o relógio injetado; não há coluna de estado nem varredor.
   O tempo é um só, `MACHINE_OFFLINE_AFTER_SECONDS` (3 minutos, três batidas) em `packages/contracts`, e o web e o Android leem o
   `online` do DTO, com "visto há ..." do `lastSeenAt`. O app bate a cada 60 s (como o chat local), além de relatar ao entrar, ao
   achar uma mudança (olha os programas de novo a cada 5 minutos, e na hora quando algo pede) e ao pedir.
6. **Remover é esquecer.** O app aberto relata de novo no próximo sinal e a máquina volta; o texto da confirmação diz isso. A
   alternativa (uma lista de removidas) pediria outro estado para uma coisa que a pessoa resolve fechando o app.
7. **Falha do relato no app.** 401 espera a sessão; 400 pára até reabrir o app (corpo que o contrato recusa não melhora repetindo);
   o resto (rede, 5xx, 429, 409 do limite) tenta no próximo batimento.
8. **Um caminho só para o programa local.** A linha de cada serviço do "Modelos e agentes" mostra o programa local a partir das
   máquinas relatadas, com o comando oficial de entrada quando falta a conta (`claude auth login`, `opencode auth login`,
   `codex login`). O `claude_code` da opção de modelos (ADR 0037, só no ambiente do dono) deixa de ligar o "Claude (local)" na
   página; a chave de modelo segue sendo a dele.
9. **Cresce sem trocar de forma.** A resposta é `{machine}` (um objeto) para o #532 acrescentar o pedido de baixar modelos, e os
   modelos entram neste mesmo registro. Nada disso existe ainda.

## Consequências

- O web e o Android não leem arquivo nem processo da máquina: só o que o app relatou. Uma máquina sem sinal fica desligada na
  lista (com o "visto há") até o app voltar ou a pessoa remover.
- O app só relata programas que sabe usar: a lista que ele recebe hoje tem só o Claude; o #528 a troca pela lista única.
- Android (#527): lê a lista e remove, com as regras e os textos conferidos pelas fixtures `machines-*`; o `claude_code` já não liga o "Claude (local)" lá (`docs/mobile-parity.md`).
