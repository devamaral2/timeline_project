---
status: accepted
date: 2026-12-21
---

# Uso grátis: quem não tem chave conversa no modelo do app, até um total por pessoa

## Contexto

Com o modelo por pessoa (spec #434, [ADR 0066](./0066-vault-com-par-de-chaves.md)), uma conta nova não faz nada antes de
salvar a chave de um provedor. A spec #436 dá a ela um total de pedidos pagos pelo app, sem que a chave do app possa ser
gasta sem contagem.

## Decisão

1. **Três variáveis.** `FREE_MODEL_API_KEY` (a chave do OpenRouter do app, só o worker), `FREE_MODEL` (o modelo; não é
   segredo) e `FREE_REQUEST_LIMIT` (o total de pedidos grátis por pessoa; não é segredo). A API recebe só as duas últimas. Sem
   `FREE_MODEL` escrito ou com o limite ausente, inválido ou zero, não há uso grátis, e o terminal avisa.
2. **Um total único por pessoa, que não renova.** Subir `FREE_REQUEST_LIMIT` libera na hora, contando o que já foi usado.
3. **Conta um:** cada mensagem ao agente, por qualquer rota que crie execução. Não contam o título, o resumo da conversa, a
   roteadora, a conferência do que vem de fora, a nova tentativa nem o reenvio do mesmo `clientMessageId`.
4. **Uma decisão só, `decideModel`**, na ordem: a escolha da conversa, o padrão da pessoa, o uso grátis. Um padrão que não dá
   para usar (sem chave, recusado, modelo aposentado) falha; nunca cai no grátis. O grátis também é uma escolha própria do
   seletor (`provider: "free"`), distinta do OpenRouter com a chave da pessoa.
5. **A API decide e registra; o worker obedece.** Todo pedido ganha um **registro de uso** em `agent_usage` (`agents.db`,
   migration `0009`): pessoa, execução, tipo, origem da credencial (`own`, `free`, `admin`), provedor e modelo. O registro, e
   com ele a vaga grátis, nasce **na mesma transação que cria a execução**, antes de qualquer modelo: dois pedidos ao mesmo
   tempo não dividem a última vaga, e o recusado não deixa execução nem conversa. O worker **só usa a chave do app quando o
   registro da execução diz `free`**; ele não decide isso de novo. Apagar a execução ou a conversa não devolve a vaga.
6. **No limite, a criação responde 403 com `code: "free_limit_reached"`, `used` e `limit`.** Não é 429: esperar não resolve,
   porque o total não renova.
7. **Teto de 30 passos** (`FREE_REQUEST_MAX_STEPS`): as chamadas ao modelo do agente de um pedido grátis, somando os
   sub-agentes e as novas tentativas, contadas no registro. O título e o resumo do histórico não contam. No teto a execução
   falha, sem nova tentativa, com `free_step_limit` e o motivo.
8. **Privacidade e chave.** As chamadas grátis saem pelo OpenRouter com `provider.data_collection: "deny"` e
   `provider.zdr: true`, como as do modelo barato ([ADR 0062](./0062-sanitizador-e-modelo-barato-na-nuvem.md)). A chave chega
   pela config do worker, sai de `process.env` na partida, entra na máscara da execução e nunca vai a processo filho.

## Consequências

- Nesta etapa só a conversa e a execução do agente geral têm uso grátis. A tarefa agendada, a transcrição, a voz e as edições
  continuam no modelo do ambiente até o #480 e o #491: nenhum deles recebe a chave do app.
- A execução que falha ainda não devolve a vaga (#490). O administrador ainda segue o limite comum (#492).
- A API não tem a chave: com o modelo e o limite configurados e sem `FREE_MODEL_API_KEY` no worker, o pedido é contado e
  falha com `free_unavailable`. O worker avisa no terminal ao subir.
- O total por pessoa não limita o gasto do app com muitas contas. **Ponha um teto de gasto na chave do OpenRouter** usada em
  `FREE_MODEL_API_KEY`.
