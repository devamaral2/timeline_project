---
status: accepted
date: 2026-12-23
---

# O que o agente guarda diz de onde veio, e só a pessoa devolve ao mais confiável

Ticket #539, spec #534. Complementa a [ADR 0080](./0080-conteudo-de-fora-chega-ao-modelo-com-moldura-e-regra.md) (a moldura,
que protege a leitura) e a [ADR 0062](./0062-sanitizador-e-modelo-barato-na-nuvem.md) (a conferência de injeção).

## Contexto

Um texto lido na web, num e-mail ou por um MCP de terceiro e guardado num artefato, numa tarefa ou numa tarefa agendada ficava
igual ao que a pessoa escreveu. No turno seguinte, ou na compactação, o agente relia esse registro como se fosse da pessoa e
podia tratá-lo com a autoridade dela. A moldura da ADR 0080 só distingue o que acabou de chegar; não o que já estava gravado.

## Decisão

1. **Três classes, da mais para a menos confiável**: `person` (a pessoa escreveu), `model` (um agente escreveu sem ler nada de
   fora) e `tool` (um agente escreveu depois de ler algo de fora ou de reler um registro `tool`). Elas moram em
   `@repo/contracts/data-origin`, com a regra da classe menos confiável (`leastTrustedOrigin`) e a busca que reconhece um
   registro `tool` numa resposta qualquer (`carriesToolContent`). O domínio, a API, o MCP e o worker leem essa definição.
   `packages/agents` não importa `@repo/contracts` (ADR 0039) e declara as mesmas classes em `origin.ts`;
   `test/arquitetura/origem-do-dado.test.ts` compara as duas. Uma execução que ninguém conhece é `tool`.
2. **Os bancos guardam a classe**: a migration `0031` do `app.db` acrescenta `origin` a `tasks`, `artifacts` e `recurrences`; a
   `0017` do `agents.db` acrescenta a `agent_runs`, `agent_run_events` e `agent_schedules`. O que já existe recebe `model`
   quando tem execução de criação (`created_by_run_id`, ou a primeira ocorrência da série) e `person` no resto. Triggers fazem o
   banco guardar a promessa: a origem da execução só sobe (`model` → `tool`), e a do evento não muda mais depois de gravada.
3. **A execução começa `model` e sobe a `tool` quando lê de fora**: web, e-mail, MCP externo, transcrição, imagem ou um registro
   `tool` em qualquer leitura. Cada capability que lê chama `markOutsideRead` antes de devolver o resultado ao modelo; o turno do
   Claude Code faz o mesmo no `PreToolUse`. A classe efetiva de uma execução é `tool` também quando um turno anterior da mesma
   conversa leu algo de fora (`runOriginIn`), porque o histórico e o resumo o carregam; ela é calculada na leitura, então uma
   execução que já estava na fila também herda o que o turno anterior leu depois. A execução retomada depois de uma queda lê a
   classe gravada; ela não volta a `model`.
4. **A classe vem da execução, nunca de um campo**: a API resolve a classe de quem escreve pela credencial do crachá
   (`writerOrigin`): sessão da pessoa é `person`; token de execução é a classe corrente daquela execução no `agents.db`, lida
   pelo registrador de rotas (`resolveRunOrigin`); chave de acesso e as demais credenciais de dispositivo são `tool`, porque não
   há execução a acompanhar e o texto pode ter vindo de qualquer lugar. Nenhum campo do corpo ou do modelo escolhe a origem. O
   mesmo vale para a tarefa agendada: a que nasce de um pedido de agente herda a classe da execução; a da pessoa é `person`.
5. **Quem cria ou edita herda a menos confiável** (`originAfter`, `leastTrustedOrigin`, `updatedOrigin`): um registro novo fica com
   a pior classe entre a de quem escreve e a que ele traz; um agente nunca melhora a classe de um registro, e uma edição só de
   metadados (data, status, projeto, tags) não muda a classe. A pessoa só devolve o registro a `person` quando foi ela quem
   reescreveu o conteúdo (`rewroteText`: a descrição, ou o nome sem descrição); mover, concluir ou renomear quem tem descrição
   não lava a origem.
6. **Ao reler um registro `tool`, o conteúdo volta dentro da moldura**: o MCP do app emoldura o resultado inteiro quando ele
   traz um registro `tool` (sozinho ou em lista) e põe a regra nas instruções do servidor (`CONTENT_RULE`); a capability `app`
   do worker tira essa moldura para o rastreador e o codemode lerem o JSON, e o montador emoldura de novo, uma vez só, o que
   vai ao modelo. A capability de domínio e o SQL do agente devolvem a coluna `origin` e emolduram o texto de origem `tool` na
   saída; o próprio SQL diz quando um texto `tool` entrou na resposta.

O módulo da moldura (`content-frame.ts`) passa de `packages/agents` para `packages/runtime`, para o MCP do app usá-lo sem
importar o pacote de agentes. `@repo/runtime/content-frame` é o único caminho de importação.

## Consequências

- Mostrar a origem nas telas fica fora deste ticket.
- A classe de origem é uma pista para o modelo e para quem audita; ela não substitui a conferência de injeção da ADR 0062 nem as
  permissões.
- Uma escrita da pessoa que só altera metadado mantém a classe `tool`; a tela ainda não distingue isso.
- O `query_sql` passa a devolver a origem de cada linha e emoldura o texto `tool` na resposta, o que muda o que o agente de
  consulta lê do resultado.
