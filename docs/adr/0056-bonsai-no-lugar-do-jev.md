---
status: superseded
date: 2026-12-20
---

# O Bonsai 9B no lugar do JEV: dado sensível, caminho rápido do banco e as ferramentas do agente

> Substituída pela [ADR 0062](./0062-sanitizador-e-modelo-barato-na-nuvem.md): o sanitizador não usa modelo, e a roteadora,
> o caminho rápido do banco e a conferência de conteúdo usam um modelo barato na nuvem. O Bonsai saiu do projeto.

## Contexto

O JEV (ADR 0020, ADR 0041) é um serviço externo (`api.typesafe.ai`) que responde perguntas de sim ou não com probabilidade:
o pedido sai da máquina, e ele só escolhe o destino e, com a ADR 0051, o papel. O dono quer um roteador local que, na ordem:
barre o pedido que vaza dado sensível, resolva rápido o que é consulta, criação ou edição no banco, e escolha as ferramentas
do próximo agente (código, internet ou as duas), sem nunca deixar de dar uma ferramenta necessária.

Medido numa CPU de 4 núcleos com o Bonsai 2 Ternary 9B (Q2_0, llama-cpp-python 0.3.38): ~16 tokens por segundo de leitura e
~4 de escrita. Escrever SQL livre levou de 30 a 60 s e saiu errado; um rótulo leva ~2,5 s.

## Decisão

1. **Servidor local** `apps/bonsai` (Python, llama-cpp-python): `POST /v1/complete` com texto de sistema, texto do usuário e a
   resposta presa por `choices` ou GBNF; o estado depois do texto de sistema fica guardado (o modelo tem atenção linear e o
   llama.cpp não reaproveita o prefixo sozinho). O worker o chama por `BONSAI_URL` (e `BONSAI_TOKEN`, se houver).
2. **Uma chamada de roteamento** com um rótulo: `SENSIVEL`, `consulta`, `registro`, `config`, `conversa`, `internet`, `codigo`,
   `internet+codigo`. Antes dela, um filtro de padrões (cartão com Luhn, CPF válido, chaves com prefixo conhecido, chave
   privada, URL com senha) barra o que tem forma fixa, mesmo com o Bonsai fora do ar.
3. **Dado sensível vira erro**: `SENSIVEL` ou o filtro fazem a execução falhar com `sensitive_data:` (sem nova tentativa, sem
   `routing.decision`, nada vai a modelo, ferramenta ou banco). `sensitive_data` entra no `RequestErrorCode` e os clientes
   mostram o texto dele.
4. **Caminho rápido do banco**: em `consulta` e `registro`, o Bonsai devolve um comando curto por gramática (`agenda | amanha`,
   `criar | Dentista | amanha | 09:00 | -`, `concluir | #2`...). O worker o executa com as ferramentas do agente básico: um
   SELECT pronto no executor somente-leitura do agente de consulta (passo `query` com as linhas) ou UMA chamada de
   `apply_changes` da capability de domínio (passo `entity`, `entity.touched`, chave `bonsai-write:<runId>`). A resposta é
   montada do resultado, sem modelo. `outro`, um alvo fora da lista ou um projeto inexistente no `mover` seguem o agente de
   consulta ou de escrita de antes, com o modelo do ambiente.
5. **Ferramentas → papel** (ADR 0051): `conversa` → `organizador`, `internet` → `researcher`, `codigo` e `internet+codigo` →
   `coder` (que já traz a internet). Bonsai fora do ar ou rótulo desconhecido: `researcher`. A `routing.decision` ganha
   `label` e `tools`, e `source`/`roleSource` ganham `bonsai` (`jev` fica para os logs antigos).

## Consequências

- O pedido não sai da máquina para rotear. O Bonsai precisa rodar onde o worker o alcança: nada disso está nos manifests de
  produção ainda.
- Numa CPU de 4 núcleos (avaliação de 20/12/2026, casos sintéticos): rotear custa ~2,5 s; a consulta rápida inteira
  (roteadora + comando + SELECT) ~6 a 7 s e a escrita rápida inteira ~15 a 19 s (a lista numerada de tarefas pesa na
  leitura). Em GPU ou com os kernels PQ2_0 da PrismML deve cair bastante (não medido).
- O Bonsai de 2 bits às vezes inventa um campo: o comando só vale se a hora, o dia e o projeto estão no pedido (ou o projeto
  já existe), e concluir ou cancelar não vale numa pergunta. Fora disso o agente de escrita de antes assume.
- O roteador deixa de ver a tela e a hora do pedido (o JEV via); a hora vai só para o comando do banco.
- Com o Bonsai fora do ar, o que só ele pega (uma senha solta) passa; o filtro de padrões continua.
- O artefato `router` do dono passa a ser "Bonsai · Despacho"; o antigo "JEV · Despacho" fica como estava.
