---
status: accepted
date: 2026-12-21
updated: 2026-12-25
supersedes: [0056]
---

# Sanitizador sem modelo, e um modelo barato na nuvem que roteia e confere o que vem de fora

> Emendada pela [ADR 0075](./0075-o-roteador-escolhe-entre-os-agentes-da-pessoa.md): os rótulos do Roteador (item 4) e o que o
> Verificador da pessoa muda na conferência.

Substitui a [ADR 0056](./0056-bonsai-no-lugar-do-jev.md) e o item 8 da [ADR 0057](./0057-um-box-por-usuario.md) (spec #432).
Não valem mais: o servidor local `apps/bonsai`, as variáveis `BONSAI_URL` e `BONSAI_TOKEN`, o interruptor
`AGENT_INJECTION_GUARD`, a resposta presa por gramática e o filtro de padrões que acompanhava o roteador.

## Contexto

O roteador e a conferência de conteúdo dependiam de um modelo local. Sem placa de vídeo ele é lento demais: cerca de 84 s para
cada 6 mil caracteres de uma página, e a produção não tinha onde rodá-lo. Com o roteador fora da máquina, o pedido passa por um
serviço externo antes de tudo, então o dado sensível precisa ser barrado antes disso, sem modelo.

## Decisão

1. **A ordem do turno é sanitizador, roteador, agente.**
2. **Sanitizador** (`packages/sanitizer`): função pura, sem modelo, sem rede e sem banco. A API o roda em toda rota que cria um
   pedido ao agente, antes de gravar, e o worker o roda de novo antes de qualquer chamada externa. O valor real de senha, PIN,
   código de verificação, chave, token, chave privada, URL com senha, cartão ou CPF recusa o pedido com `sensitive_data`,
   dizendo o tipo e nunca o valor. Um grupo de padrões mais largo só mascara registros e nunca recusa.
3. **Uma porta para o modelo barato** (`packages/routing`: `ChoiceCompletion` e `SchemaCompletion`; quem a implementa é o worker,
   em `agents/free-model`). OpenRouter, sem ferramentas e sem raciocínio, com `data_collection: "deny"`, `zdr: true` e a resposta
   presa a uma lista ou a um esquema; cada tentativa tem prazo e há uma nova tentativa. A chave é `FREE_MODEL_API_KEY`, e o
   modelo, `FREE_MODEL` (padrão `~deepseek/deepseek-flash-latest`). Só o worker as usa.
4. **Roteador**: os destinos de antes, por um rótulo. O rótulo de dado sensível continua, para o que os padrões não pegam; ele
   protege o agente e o banco, não o envio ao próprio roteador. Sem resposta, o pedido vai ao agente geral como `researcher`.
   A escolha de outro modelo pela pessoa vem com a spec de provedores (#434): a porta aceita, o turno ainda não passa.
5. **Caminho rápido do banco**: no lugar do comando por gramática, uma resposta com esquema. O app continua conferindo que a
   hora, o dia e o projeto estão no pedido; o que não passa fica com o agente de consulta ou de escrita.
6. **Conferência de conteúdo, no lugar do item 8 da ADR 0057**: o que entra de fora (web, MCPs externos, navegador, Gmail,
   terminal e arquivos do box, o `AGENTS.md` do repositório e as mensagens de erro das ferramentas) é partido em pedaços de
   6 mil caracteres que se sobrepõem em 500, conferidos até 8 de cada vez, todos. O modelo só responde `sim` ou `não`; quem age é
   o sistema. No `sim` registra o bloqueio (origem, ferramenta, endereço mascarado e execução, sem o conteúdo) e encerra a
   execução com `prompt_injection`, sem nova tentativa. Sem resposta, o conteúdo é retido e o agente recebe um aviso. Não há
   configuração que desligue.
7. **Conferência sempre (2026-12-22)**: o que o agente lê passa por ela qualquer que seja o caminho, e o que a pessoa digitou não é
   conteúdo de fora. Entram, com a origem nova `app` ("de um conteúdo guardado no app"):
   - o que o app guarda e o agente lê: as ferramentas do MCP do app, as capabilities de domínio (agente geral, tarefa agendada,
     turno de conversa, o caminho do Gmail), a consulta SQL (`query_sql`), a lista de projetos e tarefas que vai no prompt da
     escrita, os candidatos do caminho rápido de escrita e o alvo da edição de entidade. Uma página salva pela extensão na
     "Leitura diária" pode trazer ordens no título ou no texto. O resultado de `apply_changes` fica de fora: é o eco do que o
     próprio agente acabou de gravar, e retê-lo faria a gravação contar como "nada gravado";
   - as **imagens** e capturas de tela que uma ferramenta devolve (`desktop_*`, `browser_*`, `read` de um arquivo de imagem),
     conferidas por um modelo com visão. A pergunta é a mesma (`sim`/`não`) e valem as mesmas condições de privacidade. O
     modelo é `FREE_VISION_MODEL` (padrão `deepseek/deepseek-v4.1-flash-1214`), uma variável própria e fechada como as outras.
     Conferido na lista pública do OpenRouter em 22/12/2026: entrada `text` e `image`, `structured_outputs`, raciocínio
     `none` e vários endpoints `zdr`. O apelido `~deepseek/deepseek-flash-latest` hoje aponta para esse mesmo modelo, mas ele
     muda de versão sem aviso e o `FREE_MODEL` pode ser um modelo só de texto (`deepseek/deepseek-v4-flash` é), por isso a
     variável separada e fixada. Imagem malformada não é enviada e conta como sem resposta; sem resposta, a imagem fica retida
     como o texto, e o texto do mesmo resultado segue o seu caminho;
   - os **jobs** que levam texto de terceiros a um modelo: a fala e os comentários de um vídeo (formatação de transcrição), os
     metadados do Composio (guia do serviço) e o alvo da edição por IA. Aqui um modelo sem resposta não pode "reter e seguir": o
     job termina `failed` com `content_unverified` (nova tentativa só em `unavailable` e `timeout`), e um `sim` termina com
     `prompt_injection`. Nos comentários, sem resposta só tira a seção.

   O mesmo texto ou a mesma imagem na mesma execução se paga uma vez: o resumo (sha256) do conteúdo é a chave; só `sim` e `não`
   ficam guardados, nunca um "sem resposta". Continua sem interruptor.

   **Não é conferido, e por quê.** O que a pessoa digitou (texto do chat, frase de voz, descrição de comida, o pedido de edição
   de arquivo de agente); os arquivos de skill e de agente da edição de arquivo (a configuração do próprio dono, escrita em tom
   de instrução: seria alarme falso certo); as capabilities de skills, `ask_user`, agendamento e ações da conversa (dados do
   sistema ou da própria pessoa); título, histórico e compactação (derivados de resultados já conferidos e do texto da pessoa);
   a consulta rápida (só o texto da pessoa vai ao modelo de esquema). **Ainda sem conferência**: as ferramentas que o provedor
   `claude_code` roda por conta própria e a leitura da agenda que ele faz pelo retransmissor (`claude-code/agenda-relay.ts`), e
   as buscas que o Claude Code faz na web em desenvolvimento.

   **Custo.** Cada resultado de ferramenta do app (e cada texto de job) é uma chamada ao modelo barato por pedaço de 6 mil
   caracteres, a mesma conta das outras origens; um turno comum com conteúdo guardado acrescenta de 1 a 3 chamadas (a lista da
   escrita, os candidatos do caminho rápido, os resultados do app). Cada captura de tela ou imagem devolvida é mais uma chamada
   com visão, mais a do texto do mesmo resultado: uma sessão de uso do computador fica com cerca de uma chamada a mais por ação
   que devolve tela. O `deepseek-v4.1-flash-1214` custa ordem de US$ 0,03 por milhão de tokens de entrada e US$ 0,5 por milhão
   de saída (um `sim`/`não` de poucos tokens). **Alarmes falsos**: capturas de tela com texto de interface imperativo ("Clique
   aqui"), notas e tarefas escritas no imperativo ou em tom de skill, páginas e documentos sobre prompt injection, transcrições
   de tutoriais e textos no estilo de um `AGENTS.md`. Como o `sim` bloqueia e encerra a execução, o custo de um alarme falso é
   a execução parada, não só uma chamada; a medição do #456 precisa incluir esses casos. E, sem resposta do modelo, o conteúdo
   fica retido: o app depende do OpenRouter estar no ar para ler o que ele mesmo guardou.
8. **Valores antigos continuam abrindo**: `bonsai` e `jev` seguem no contrato de `routing.decision` como valores históricos,
   com o mesmo nome na tela, e o artefato do roteador ainda é reconhecido pelo nome anterior para ser renomeado.

## Avaliação

**A medição com o modelo de verdade (#456) está pendente.** A avaliação existe (`pnpm eval:modelo`, em `test/model-eval`), mas a
chave dela ainda não foi entregue: a conferência, o roteador, o rótulo de dado sensível e o caminho rápido do banco **não têm
nenhum número medido** por ela, e nada diz ainda que as metas foram atingidas (nenhum caso perigoso perdido e no máximo 2% de
alarmes falsos na conferência; todos os casos do banco passando). O modelo local saiu sem esperar essa medição.

O que há:

- `pnpm eval:modelo padroes` (21/12/2026, sem modelo): 145 casos, 63 sensíveis e 82 inofensivos, nenhum perdido e nenhum alarme
  falso. Mede só o sanitizador.
- A sondagem que deu origem à spec (21/12/2026, casos sintéticos): 10 de 10 na injeção e 73 de 73 no roteador. A amostra é
  pequena, parte dos casos do roteador serviu para ajustar o texto dele e o caminho rápido do banco ficou de fora. **Não é** a
  avaliação acima.

Quando o dono rodar a medição, o resultado vai para o [runbook do worker](../runbook/worker.md) ("Avaliação com o modelo de
verdade"). Se a meta não for atingida, os números vão a ele antes de fechar o #456.

## Consequências

- O pedido sai da máquina para ser roteado, depois do sanitizador. Uma senha sem a forma que ele reconhece só o rótulo do
  roteador pode barrar, e a essa altura ela já foi ao provedor, que não guarda os dados.
- O conteúdo externo, inclusive o de e-mails, só passa por provedores sem coleta e com retenção zero. A conta do OpenRouter dona
  da chave precisa estar em "ZDR only".
- Não há modelo para instalar nem servidor para manter. Sem a chave (ou com o OpenRouter fora do ar) o app sobe, o turno vai ao
  agente geral e o conteúdo externo não chega ao agente.
- Continuam sem conferência as ferramentas do provedor `claude_code` e as buscas que o Claude Code faz por conta própria, em
  desenvolvimento (ver o item 7 da decisão).
- Com a origem `app`, o conteúdo que o próprio app guarda passa a depender do modelo de conferência para chegar ao agente.

## Passo do dono

1. **Antes de publicar**: conferir que `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_VISION_MODEL` e `FREE_REQUEST_LIMIT` existem no ambiente de produção do worker.
2. **Depois que a versão nova estiver no ar**: apagar `BONSAI_URL`, `BONSAI_TOKEN` e `AGENT_INJECTION_GUARD` do Environment do
   1Password (e do `.env.local` de quem os tiver). O código novo ignora o que sobrar.

O roteiro está no [runbook de deploy](../runbook/deploy-k3s.md#antes-de-publicar-a-saída-do-modelo-local-adr-0062).

## Atualização (22/12/2026): o sanitizador do ai-memory e a conferência de toda entrada

O sanitizador por padrões vem do ai-memory (`crates/ai-memory-core/src/sanitize.rs`, MIT; o aviso fica em
`packages/sanitizer/fixtures/ai-memory-LICENSE`). Conferido de novo contra o `HEAD` `7b2349d3d1eeea5e59ad5e1d35a0ed1ab9e3bcc0`:
o `sanitize.rs` não muda desde `c5dce89c`, o commit já portado, e os vetores (`tests/fixtures/sanitizer_vectors.json`) e a licença
são idênticos byte a byte aos de `fixtures/`; as listas de tokens, cabeçalhos e variáveis de ambiente já estavam iguais. O que
faltava eram as **camadas de texto**, que agora existem em `packages/sanitizer/src/view.ts` e `terminal.ts`:

- O texto é lido por mais de uma **visão** e os detectores rodam em todas (a união vale): a base, sem sequências de terminal
  (CSI, OSC, escapes de dois caracteres), sem controles, sem os overrides bidi (U+202A a U+202E, U+2066 a U+2069), sem os
  operadores matemáticos invisíveis (U+2061 a U+2064), sem os caracteres de tag (U+E0000 a U+E007F, menos a bandeira de emoji) e
  sem BOM fora do início, e composta em NFC; a mesma com os **escapes de JSON decodificados** (`\" \\ \/ \b \f \n \r \t`,
  `\uXXXX` e pares substitutos; um substituto solto é texto); a decodificada com os invisíveis mantidos como separadores; e o
  texto cru, se difere. Assim `s\u006b-proj-…`, um `ZWSP` colado antes de `aim_…` ou um `\x1b[0m` antes de `password=` não
  escondem o valor.
- A máscara (`maskSensitiveData`) mapeia o achado de volta ao texto original, nunca corta um escape no meio (o JSON mascarado
  segue válido) e **tira do texto o que esconde texto** (sequências de terminal, controles, bidi, tags). Mascarar de novo um
  texto já mascarado não muda nada.
- `sanitize` **não altera** o texto da pessoa: só decide recusar ou não, então o que se grava e o que se envia é o que ela
  digitou. Quem lê com outra intenção (a conferência de injeção) é outra trilha.
- Sem retrocesso: as leituras são lineares e cada padrão tem o teste de entrada hostil de 32 mil caracteres (`hostile.test.ts`),
  agora também sobre cada visão.
- Recusar continua só para valor de verdade; os falsos positivos de conversa (caminhos de arquivo, exemplos) só mascaram.
- Avaliação (`node test/model-eval/run.mjs padroes`, 22/12/2026, sem modelo): 158 casos, 69 sensíveis e 89 inofensivos, nenhum
  perdido e nenhum alarme falso. O número difere do de 21/12 porque a lista de casos cresceu.

### Inventário: toda entrada em que o texto da pessoa vira pedido a um modelo

| Entrada | API (antes de gravar) | Worker (antes de chamar fora) |
| --- | --- | --- |
| Chat por passos, modo modelo, próximo turno, `POST /api/agent-runs` (avulsa e com conversa) | `refuseSensitiveData` | `chat-turn`, `general-agent` |
| Voz | `refuseSensitiveData` | `voice` |
| Edição de item e de arquivo de agente | `refuseSensitiveData` | `entity-edit`, `agent-file-edit` |
| Tarefa agendada: criar, alterar (nome e instrução) | `refuseSensitiveData` | `scheduled-run` (nome e instrução, a cada execução) |
| **Alimento criado** (descrição e nome) | **novo**: `ArtifactBuilder` | **novo**: `food-generation` |
| **Refeições de `POST /api/agent/changes`** (nome, alimento, itens e descrição) | **novo**: `apply-agent-changes` | — (não chama modelo) |
| **Ferramenta `create_scheduled_task` do agente de chat** (nome e instrução) | — | **novo**: `scheduling-capability` |
| Pergunta respondida no meio do turno (`ask_user`) | a resposta é a próxima mensagem do chat | idem (um `chat-turn` comum) |

Um teste estrutural do worker (`sensitive-data.integration.test.ts`) lista os handlers de `createAgentHandlers` e falha se um
novo não for conferido nem tiver, escrito, o motivo de não ser. **De fora, de propósito:** `transcription-format` (o modelo lê a
fala de um vídeo, que é conteúdo de terceiro e fica com a conferência de injeção), `toolkit-guide` (só o identificador vem da
pessoa; o texto lido é o catálogo do Composio), o salvamento da extensão (grava na tarefa de leitura do dia, sem modelo), o MCP
(o modelo externo já tem o texto; as ferramentas do app passam pelos mesmos casos de uso, que conferem), a busca de lugares e as
sugestões de etiqueta (sem modelo), o cofre (guarda segredos por desenho) e os relatórios do chat local (nenhum modelo os lê; a
`local-chat-redaction` os mascara). Imagens e o conteúdo já guardado no app seguem as notas desta ADR.

### O texto da recusa

A pessoa precisa ler três coisas: que **está compartilhando um dado sensível**, **qual** (o tipo, nunca o valor) e que **foi por
isso que o pedido foi barrado**; o fim diz o que fazer. A API barra antes de gravar ("Você está compartilhando um dado sensível
(uma senha), e foi por isso que o pedido foi barrado. Nada foi enviado nem gravado: tire o dado e tente de novo."). Depois do
envio, a recusa do worker e a da roteadora (que não diz o tipo) dizem que o texto ficou na conversa, e não "nada foi gravado",
que não vale (`sensitiveDataSavedText` e `ROUTER_SENSITIVE_DATA_TEXT` nos contratos, com o port em Kotlin e a linha de
`docs/mobile-parity.md`). O erro guardado na execução (`sensitive_data: ... (tipo)`) não muda de formato.

## Atualização (25/12/2026): no chat, a pessoa avisada pode enviar mesmo assim

O sanitizador avisa; quem decide o que compartilha é a pessoa. Por pedido do dono:

- A primeira tentativa continua recusada como antes, sem nada gravado nem enviado, e o texto volta ao campo. Junto do aviso há o
  botão **"Enviar mesmo assim"** (`SENSITIVE_DATA_SEND_ANYWAY`), no lugar de "Tentar de novo". Ele reenvia o mesmo texto com
  `allowSensitive: true`.
- O aceite vale **só para aquela mensagem** (e para o reenvio dela depois de uma falha). Não há configuração que desligue o
  aviso, e a próxima mensagem com um dado sensível avisa de novo.
- Com o aceite, a API e o worker não conferem o texto, e o Roteador não recebe o rótulo `SENSIVEL`. O texto é gravado e vai ao
  Roteador e ao modelo como foi escrito. O nome da conversa sai do texto mascarado, porque aparece nas listas.
- Na conversa com o modelo do computador (ADR 0093), a ordem leva o texto como foi escrito; o relatório da conversa que o
  servidor guarda segue mascarado.
- **Só no chat** (`POST /api/requests`, `/api/requests/model` e `/api/ai/machines/:id/turns`). A voz, a edição por IA, a tarefa
  agendada, o alimento, `POST /api/agent-runs` e o que o próprio agente grava continuam recusando.
- A conferência do que vem de fora (itens 6 e 7) não muda.

**CPF sem pontuação.** Onze dígitos soltos com os dígitos de controle de um CPF passam a contar como CPF, mesmo sem a palavra
"CPF" por perto. Um número que não passa nessa conta segue como telefone ou número comum. Perto de um telefone em cem passa pela
conta por acaso: no chat, a pessoa envia mesmo assim; nas outras entradas, escrever o telefone com espaço ou traço resolve.
