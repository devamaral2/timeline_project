---
status: accepted
date: 2026-12-23
---

# O token por execução só vale enquanto a execução está viva

Ticket #548, spec #534. Emenda a [ADR 0061](./0061-token-por-execucao-assinado-pelo-auth.md).

## Contexto

O token por execução vale 10 minutos e o gateway conferia só a assinatura, o prazo, o destino e a pessoa. Uma execução
cancelada ou já terminada deixava um token que ainda escrevia até vencer. O estado da execução vive no `agents.db`, que o auth
não lê (e não passa a ler). O token do app também saía com o papel pedido, e não com o que a execução de fato rodou.

## Decisão

1. **O auth guarda a recusa**, na tabela `revoked_runs` do banco dele (migration `0009`), por pessoa e execução. A conferência é
   uma só, depois da assinatura, e vale no `/api/*` e no `/mcp`: recusado é 401, na escrita e na leitura. Guardada em banco, ela
   sobrevive a um reinício; se não der para lê-la, o pedido falha.
2. **A execução que acabou** (concluída, falha, cancelada ou `awaiting_user`) não tem mais token que entre, emitido antes ou
   depois. Na espera pela resposta o token **não vale**: a resposta abre uma execução nova
   ([ADR 0046](./0046-aguardando-resposta-e-um-status-da-execucao.md)).
3. **A que devolveu a vez** (nova tentativa, adiamento, desligamento do worker, lease vencido recuperado) perde os tokens
   emitidos até ali. O da retomada entra: ele nasce depois do corte mesmo que seja pedido no mesmo segundo. Dois tokens da mesma
   execução convivem na renovação, como antes, e caem juntos.
4. **O worker avisa** pela porta interna (`POST /internal/run-tokens/revoke`, `{userId, runId, resumable}`, com a credencial da
   [ADR 0069](./0069-identidade-do-worker-em-producao.md)), depois de gravar o estado. Quem perdeu o lease não avisa: a execução
   é de outro. Fechar ou renovar um arrendamento não avisa nada: isso acontece com a execução viva.
5. **O cancelamento pedido pela pessoa corta na hora.** A API responde com `x-braid-run-cancelled: <execução>` e o auth, que
   repassa a resposta, grava a recusa antes de entregá-la (sempre como quem pediu) e tira o cabeçalho. A API não chama o auth.
   O caminho do pedido não bastaria: `/api/requests/:id/cancel` aceita o id de uma conversa. Cancelar por outro caminho (excluir
   a tarefa agendada) depende do aviso do worker, que vê o pedido em até 2 s.
6. **Quando o aviso falha**, a execução não muda. O worker tenta três vezes (cerca de 10 s no pior caso), registra no log e o
   token **vence sozinho em no máximo 10 minutos**, o prazo da ADR 0061. O mesmo vale para o worker que cai, até outro recuperar
   o lease e avisar. Um aviso de "voltou à fila" que chegue depois de a retomada ter o token custa um 401: o worker pede outro e
   repete. Se o auth não conseguir gravar o cancelamento da pessoa, a resposta segue como está e o aviso do worker vem em seguida.
7. **A recusa fica 24 h** e sai na escrita seguinte. O auth continua emitindo token para a execução recusada; quem o recusa é o
   gateway.
8. **O papel assinado é o aplicado**: o `coder` que roda como `researcher` leva `researcher` no token do app. O do computador só
   é pedido quando o `coder` roda, e o do `claude_code` segue `organizador`.

## Consequências

- O box confere sem rede e **mantém a janela de 10 minutos** da ADR 0061: cortar o destino `computer` não faz parte disto. O
  worker segue encerrando a sessão do box no cancelamento.
- Um fim de execução é mais um pedido do worker ao auth. Sem `AUTH_INTERNAL_URL` não há token nem aviso.
- O schema do auth vai para a 18, e a imagem anterior recusa esse banco (volta por `docs/runbook/deploy-k3s.md`). Não há
  variável nem segredo novo.
