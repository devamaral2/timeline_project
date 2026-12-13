# 06: Conversa das threads que não são chat

**What to build:** A rota de leitura `/{userId}/execucoes/threads/{id}/conversa`: o título da
thread e, em sequência, um bloco por execução ("Execução #n · hora" e o status), com a Conversa daquela execução (o pedido
e a resposta, como `RunConversation`). Cada bloco tem a âncora `#exec-<runId>`, e o link a abre rolada até ela. Não há
campo de resposta; a linha de status diz "Rotina agendada · só leitura" (ou o tipo). É o que `conversa-thread.html` mostra
para `?id=resumo-matinal`.

**Blocked by:** None (can start immediately)

**Status:** todo

**Leia antes:** o [README](../README.md) (D2); `components/agent-runs/RunConversation.tsx` e `lib/agent-runs/timeline.ts`;
a rota `GET /api/threads/:id`.

- [ ] A tela lê a thread e a conversa de cada execução, da mais antiga para a mais nova, paginando se passar de um limite.
- [ ] A âncora rola e destaca a execução pedida.
- [ ] Thread de chat nunca cai aqui (vai ao painel do chat, 03).
- [ ] Teste de tela: rotina com duas execuções em ordem; âncora leva à segunda.
- [ ] `docs/mobile-parity.md` atualizado.
