---
status: proposed
date: 2026-12-17
---

# Codemode no worker, com o manifesto de proveniência do toolcraft

> Nota (2026-12-17, [ADR 0050](./0050-laco-do-agente-no-worker-box-so-ferramentas.md) reescrita): o codemode roda no **worker** (esta ADR se chamava "Codemode no serviço do agente"; o serviço deixou de existir); a sandbox e o script nunca vão ao box. O que o script chama como `bash`, `read`, `write` e o `$keep` (que grava em `.codemode/<toolCallId>/` do projeto) vai ao box, uma requisição por chamada, com a chave `<runId>:<toolCallId>:<n>` no diário do box. As decisões abaixo (quais tools ficam de fora, os helpers, o manifesto e a chave de idempotência) não mudam.

## Contexto

O codemode transforma várias chamadas de tool num script, que roda e filtra a saída de uma vez. No Pi de linha de comando,
ele às vezes misturava dados de chamadas diferentes e injetava dado errado no contexto. O toolcraft resolveu isso com
helpers e com um manifesto que diz de qual chamada veio cada dado.

## Decisão

1. A capability `codemode` entra no `researcher` e no `coder`. Ela usa a sandbox do `@earendil-works/pi-codemode`.
2. O script chama as tools das outras capabilities ativas. Ficam de fora a própria `codemode`, o `ask_user` e as escritas no
   domínio, que continuam uma chamada por vez.
3. Os helpers (`$unwrap`, `$json`, `$clip`, `$keep`, `$settled`) e o manifesto `<codemode_provenance>` são portados do
   toolcraft.
4. Cada chamada de dentro do script tem a chave de idempotência `<runId>:<toolCallId>:<n>`.

## Consequências

- Uma retomada repete o script inteiro. As chamadas repetidas devolvem o mesmo resultado pela chave.
