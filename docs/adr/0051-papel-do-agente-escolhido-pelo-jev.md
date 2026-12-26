---
status: superseded
date: 2026-12-17
---

# O JEV escolhe o papel do agente geral: organizador, researcher ou coder

> Substituída pela [ADR 0075](./0075-o-roteador-escolhe-entre-os-agentes-da-pessoa.md): o Roteador escolhe entre os agentes da
> pessoa. Os três papéis continuam, como o que cada agente pode usar.

## Contexto

Todo pedido que cai no agente geral recebe o mesmo conjunto de capabilities. Com MCPs, skills e as tools do coder, dar tudo a
todo pedido custa tokens, confunde a escolha de tool e expõe shell a pedidos que só querem criar uma tarefa. A ADR 0020
aposentou o JEV gerando configuração, e o TDD `perfil-de-agente-por-projeto.md` dizia que o JEV não participaria dessa
escolha. O dono decidiu o contrário para os papéis, porque as escolhas são óbvias: pesquisar na internet, mexer em código,
ou nenhum dos dois.

## Decisão

1. Três papéis fechados, definidos em código no serviço do agente:
   - `organizador`: tarefas, artefatos, rotinas;
   - `researcher`: o do organizador, mais a internet;
   - `coder`: o do researcher, mais arquivos, shell e navegador.
2. O JEV ganha duas perguntas de sim ou não, `web` e `code`, na mesma chamada das três de hoje. `decideRole` escolhe o papel
   pela mesma certeza mínima (0,7).
3. **Na dúvida, `researcher`.** Ele contém o organizador, então errar para ele custa só tokens.
4. O `coder` só roda com o box. Sem ele, a execução roda como `researcher` e o registro diz por quê.
5. O worker só manda o nome do papel. O que cada papel usa é do serviço.
6. Antes de ligar, mede-se a taxa de fallback dos destinos com 5 perguntas contra a de hoje, com 3. Se subir mais de 5 pontos,
   as perguntas de papel vão numa segunda chamada, só quando o destino é `agent`.

## Consequências

- Revoga, para os papéis, o "o JEV não participa" do TDD de perfil. O perfil por projeto, se vier, só restringe um papel.
- A atualização `routing.decision` ganha `role` e `roleSource`.
