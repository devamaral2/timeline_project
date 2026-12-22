---
status: accepted
date: 2026-12-21
updated: 2026-12-22
supersedes: [0056]
---

# Sanitizador sem modelo, e um modelo barato na nuvem que roteia e confere o que vem de fora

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
