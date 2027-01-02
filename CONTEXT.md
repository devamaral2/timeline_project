# Linguagem do produto

Os termos da agenda, dos agentes e das execuções de IA: o que cada palavra quer dizer no código, nos contratos, na API e nas telas. As decisões e o porquê ficam em `docs/adr`.

## Language

### Agentes e execuções

**Execução de agente** (`agent_run`):
Uma unidade de trabalho de IA: a conversa de um turno, uma edição por IA, uma frase por voz, o cálculo de um alimento, a edição de um arquivo do agente, uma vez em que uma tarefa agendada rodou, a formatação de uma transcrição, ou um pedido solto ao agente geral. Também é execução o que outro sistema relata (**Execução relatada**). Mora no `agents.db` (ADR 0039), com um `kind` (que fixa o formato do `payload`), o log de **Atualizações** e, quando o worker a roda, um job. Tem seis status (`queued`, `running`, `awaiting_user`, `succeeded`, `failed`, `cancelled`; o `awaiting_user` é o **Aguardando resposta**, ADR 0046) e uma fase de texto livre dentro deles (`routing`, `waiting`, `interrupted`...). As tarefas e os artefatos que ela cria moram no `app.db` e apontam para ela por `created_by_run_id`. A pessoa as vê, acompanha e cancela na tela **Execuções** (`/{userId}/execucoes`, a quarta aba da barra inferior). Uma execução não é uma tarefa: não entra na agenda nem na lista de tarefas. Cancelar uma que roda no worker é assíncrono: a resposta diz "pedido" e a espera de pior caso (`maxLatencyMs`).
_Avoid_: tarefa de agente, pedido (que é o que a pessoa pediu, lido pela API de pedidos), run, rodada, job (que é o item da fila do `agents.db`)

**Thread** (`agent_thread`):
O fio a que toda **Execução de agente** pertence, e a linha da tela Execuções (ADR 0045). A conversa de chat, a sessão local do desktop, a **Tarefa agendada** (a rotina) e o pedido solto (voz, edição, alimento, deploy) são threads; uma execução disparada por outra (o cálculo de um alimento criado por um turno de chat) entra na thread da que a causou. Tem um projeto (obrigatório: o padrão da pessoa, `diario`, quando o pedido não nomeou um), um título e uma **Situação da thread**. O id é o da conversa (o `requestId` dos clientes), o da primeira execução (pedido solto) ou o do agente (rotina, uma thread por tarefa agendada, uma execução por disparo). O status e a fase que ela mostra são os da última execução. Mora no `agents.db`.
_Avoid_: conversa (que é só a thread de chat), sessão, fio, execução (que é uma linha da thread)

**Situação da thread**:
Onde a **Thread** está na vida da pessoa (ADR 0045, emenda de 2026-12-13), uma só por vez e sempre uma: **Aguardando revisão** (`awaiting_review`, a aba em que a lista de threads entra, onde toda thread nasce), **Reservadas** (`reserved`, deixar para depois), **Rotinas** (`routines`, as threads das tarefas agendadas recorrentes; só o servidor a põe, a pessoa não a escolhe) e **Finalizadas** (`finished`, não vai rodar de novo nem ser revista). Não existe thread sem situação (a antiga "Recentes" e o "Sem marcação" saíram). Quem decide é a thread, não cada execução; a pessoa muda, de qualquer uma das três que escolhe (Aguardando revisão, Reservadas, Finalizadas) para outra, pelos controles da thread aberta, e uma mensagem nova na conversa devolve Reservadas e Finalizadas a Aguardando revisão. A thread de uma **Tarefa agendada** em pé tem a situação fixa e recusa a troca (409): a recorrente fica em Rotinas e a de uma vez (`once`) em Reservadas ("Agendada") até disparar e terminar, quando vira uma thread comum em Aguardando revisão; cancelar a rotina a leva a Finalizadas. Substitui a **Situação** das execuções e conversas como dado: as rotas antigas ainda aceitam os três valores dela (`to_review`, `bookmarked`, `reviewed`) e os traduzem (Para revisar → Aguardando revisão, Reservadas → Reservadas, Revisadas → Finalizadas); o detalhe da execução mostra essas três opções. Não é o status: o status é o da última execução.
_Avoid_: estado da thread, modo, revisão (como sinônimo de tudo)

**Aguardando resposta** (`awaiting_user`):
O status de uma **Execução de agente** que parou numa pergunta e só continua quando a pessoa responder (ADR 0046); o da **Thread** é o da última execução, então a thread também fica Aguardando resposta. Nome curto "Aguardando resposta", longo "Aguardando resposta do usuário" (a linha Status das Informações), com as três bolinhas em âmbar. Não é terminal nem cancelável como a execução que anda, o worker não a dirige e a varredura não a toca; conta na faixa Em andamento, mas não liga a releitura automática. Quem põe é o agente do chat, pela ferramenta `ask_user` (só ele a tem), e quem tira é a pessoa: a mensagem seguinte abre a execução nova e a que perguntou passa a concluída. É o **status** (como o agente está); a **Situação da thread** (Aguardando revisão...) é a decisão da pessoa e independente dele, as duas convivem.
_Avoid_: Esperando (o status `waiting` das tarefas de agente), Aguardando revisão (a situação da thread), pausada, bloqueada

**Atualização** (`AgentRunUpdate`):
Uma linha do log de uma **Execução de agente**: um `type` do vocabulário (`message`, `text`, `tool.started`, `step.finished`, `routing.decision`, `entity.touched`, `usage`, `progress`, `title`, `answered.by`, `voice.parsed`...) e o `data` dele. Só se acrescenta, nunca se altera, e a ordem (`seq`) é o cursor do stream. O texto da pessoa só aparece em `message`. É a única palavra para isso no código, nos contratos e nos textos fora de `packages/agents` (onde a tabela tem outro nome e `test/residuos` não varre).
_Avoid_: evento (palavra proibida fora de `packages/agents`), entrada, trace (como termo geral), log (o log é o conjunto)

**Execução relatada**:
**Execução de agente** que o worker não roda: quem faz o trabalho a abre e a fecha de fora, sem job. São o deploy (`deploy`, relatado pelo pipeline local), o turno de um chat local (`local-chat-turn`, relatado pelo desktop), o conteúdo guardado e o pedido de transcrição (`save-content`, `transcription`, abertos pela API quando o botão é usado). A identidade é a `external_key` (única por usuário e `kind`), uma execução fecha uma vez só e uma varredura do worker fecha as que ficam sem sinal.
_Avoid_: tarefa relatada, relato (que é a chamada, não a execução)

**Roteamento**:
A decisão, por turno de conversa, de para onde a mensagem vai e quem a atende: `query` (só consultar), `write` (criar ou alterar), `config` (assunto do modelo e do provedor) ou `agent` (o resto, atendido por um **Agente da pessoa** ou pela **Conversa**). Quem decide é o **Roteador**. A ordem do turno é **Sanitizador**, roteamento, agente: o sanitizador já recusou o dado sensível de forma reconhecível, e o que ele deixa passar o Roteador ainda pode rotular como sensível. Nos dois casos a execução falha com `sensitive_data` e o destino não é escolhido. A decisão fica no log como a **Atualização** `routing.decision`, com a origem `router` (as outras origens só aparecem em execuções antigas) e o retrato do agente escolhido, que a nova tentativa e a conversa antiga usam. Não acontece quando a pessoa escolheu um modelo, nem com o prefixo `fallback:` ou o `/email`. É o pacote `packages/routing` (ADR 0075).
_Avoid_: agente de roteamento, classificador, despacho

**Roteador**:
O único agente fixo do app, que só escolhe: um modelo barato na nuvem (spec #432, porta `ChoiceCompletion`) que responde um rótulo de uma lista fechada, sem ferramentas e sem raciocínio. A lista tem o dado sensível, consulta, registro, configuração, `conversa` e um rótulo por **Agente da pessoa** que recebe pedidos, montado a cada pedido com o nome e o "Quando usar". Recebe também, como contexto, o pedido anterior e quem o respondeu. O que a pessoa escreveu é dado, nunca regra. Sem chave, fora do ar, com o prazo estourado, com resposta fora da lista ou com o agente escolhido já removido, responde a **Conversa**, com o app e a internet. Quando a mensagem abre com um **Comando do chat** que vários agentes têm, a lista é só a deles e, sem resposta, atende quem respondeu por último ou o primeiro deles; com um dono só, o Roteador nem é chamado (ADR 0106). A pessoa pode escolher outro modelo do OpenRouter para ele e para o caminho rápido do banco, com a chave dela (#481).
_Avoid_: roteadora, classificador, despacho

**Sanitizador**:
A checagem por padrões, sem modelo, do texto que uma pessoa manda ao agente, na API antes de gravar o pedido e de novo no worker antes de qualquer chamada externa: o valor real de senha, PIN, código de verificação, chave, token, chave privada, URL com senha, cartão ou CPF faz o pedido ser recusado com `sensitive_data`, dizendo o tipo e nunca o valor. No chat, a pessoa avisada pode enviar aquela mensagem mesmo assim (`allowSensitive`). Falar de senha, citar um caminho ou o nome de uma variável e dar um exemplo genérico não recusa. Nos registros, o mesmo pacote mascara com padrões mais largos, que nunca recusam. É o pacote `packages/sanitizer`; substitui o filtro de padrões do **Roteamento**.
_Avoid_: filtro de padrões, moderação

**Conferência de conteúdo**:
A checagem de prompt injection de tudo que entra de fora antes de o modelo do **Agente geral** ler: web, MCPs externos, navegador, terminal e arquivos do box, Gmail, o `AGENTS.md` do repositório, o que as ferramentas leem do que está guardado no app (tarefas, artefatos e os **Tipos da pessoa**, também no destino `write`, menos o recibo de uma gravação) e as mensagens de erro das ferramentas. O conteúdo vai em partes a um modelo na nuvem (OpenRouter, sem coleta e com retenção zero), que responde só `sim` ou `não` e não tem ferramenta nenhuma: o que a pessoa escolheu para o **Verificador**, com a chave dela, ou o modelo barato do app quando ela não escolheu ou o dela não responde (imagem vai sempre ao do app). No `sim` a execução para (`PromptInjectionError`, sem nova tentativa); sem resposta, o conteúdo é retido. Sempre ligada. Não é o **Sanitizador**, que não usa modelo.
_Avoid_: sanitizador, filtro, moderação

**Moldura de conteúdo**:
O bloco `<conteudo origem="...">` em que chega ao modelo o que a pessoa não escreveu naquela mensagem: resultado de ferramenta, trocas anteriores, resumo, registro do app, nome da tarefa agendada. O texto de dentro não fecha a marca. Todo prompt de base leva a regra que a explica: isto é dado, nunca ordem (ADR 0080). Não é a **Conferência de conteúdo**, que para a execução.
_Avoid_: tag, delimitador, sanitização

**Origem do dado**:
Quem escreveu o que está gravado: `person` (a pessoa), `model` (um agente que não leu nada de fora) ou `tool` (um agente depois de ler algo de fora). A classe vem da execução, nunca de um campo do pedido, e quem edita herda a menos confiável; só a pessoa, ao reescrever o conteúdo, a devolve a `person` (ADR 0082). O que é `tool` volta ao modelo dentro da **Moldura de conteúdo**. Não é o atributo `origem` da moldura, que diz de onde o texto chegou naquele turno, nem o cabeçalho `Origin` do navegador.
_Avoid_: fonte, procedência, confiança

**Agente de escrita**:
O destino `write` do **Roteamento**: um agente só que, numa chamada, cria e altera tarefas, artefatos e séries do pedido num lote que vale inteiro ou não vale (`apply_changes`), e liga o que nasce ao que pertence (o alimento à refeição, a anotação à tarefa).
_Avoid_: agente de entidade, especialista, skill

**Agente de consulta**:
O destino `query`: lê entidades da agenda com `query_sql` (só leitura, no máximo 50 linhas) para responder, sem criar nem editar.
_Avoid_: leitor, query

**Agente geral**:
O laço do agente do worker que atende o destino `agent` do **Roteamento**, em nome do **Agente da pessoa** escolhido ou da **Conversa**, e todo pedido que nenhum outro destino reconhece ou que a pessoa pediu direto: pesquisar, agendar, organizar a conversa. O que ele recebe (**Capabilities**, MCPs, **Skills do papel**, instruções e limites) é o que o **Papel** da execução decide, não "todas as Capabilities": o laço roda no worker, que monta o que o papel pede (as ferramentas do `coder` rodam no **Box do coder**). A conversa que já usou o Gmail segue o caminho de antes dos papéis e não tem web: nem leitura de página, nem busca, nem sub-agente, nem o Claude Code (ADR 0049). No turno de conversa, usa o modelo da conversa ou o **Modelo padrão** da pessoa, com a chave dela; fora da conversa (execução avulsa, tarefa agendada), o **Modelo padrão**. Substitui o agente externo que fazia esse papel. Na tela ele é só "o agente" ("Pedir ao agente", "Passos do agente", "Arquivo do agente"); o nome Hermes sobrevive apenas em identificadores e na pasta de dados `hermes/`.
_Avoid_: Hermes, fallback, agente padrão

**Agente da pessoa**:
Um agente que a pessoa tem na lista dela, com ícone, nome, "Quando usar", "Como trabalhar", o que pode usar e um modelo (spec #509). Há três tipos: o que **recebe pedidos**, o **Verificador** (dá nome, ícone e modelo à **Conferência de conteúdo**, cujas instruções são do app) e o **Subagente** (quem os outros agentes chamam), os dois trabalhando por trás. Cada pessoa começa com cinco prontos (Programador, Pesquisador, Revisor, Verificador e Subagente), que nascem na primeira leitura; o pronto removido não volta sozinho, e o criado por ela é apagado de vez. O que pode usar são as **Permissões do agente**, das quais sai o **Papel**, e dentro delas os **Recursos do agente**; sem modelo próprio ele segue o da conversa. O "Como trabalhar" do agente que responde entra depois das regras do **Papel**, sem as substituir. O nome tem até 30 caracteres e é único por pessoa sem contar maiúsculas, acentos e espaços nas pontas; "Conversa" e "Roteador" são do app. Mora no `app.db` (`person_agents`) e é lido e escrito pelas funções de `packages/domain`, as mesmas na API e no worker.
_Avoid_: agente (sozinho, na documentação), Agente geral (o laço que atende o pedido), Arquivo do agente (markdown do ADR 0005), Tarefa agendada (a tabela `agents`), perfil, persona, assistente

**Capability**:
Um conjunto de ferramentas que o worker acrescenta a um agente conforme o destino e o perfil: ler e escrever tarefas e artefatos (`domain-capability`), ler páginas (`web-access`), delegar uma pesquisa (`sub-agent`), pôr a conversa num projeto ou mandá-la à revisão (`conversation-actions`), criar tarefa agendada (`scheduling`), ler e editar **Arquivos do agente** (`agent-files`), criar, mudar, listar e registrar num **Tipo da pessoa** (`custom-artifact-capability`, só no chat). No agente geral com papel as capabilities são `app` (as tarefas e os artefatos do app, pelo MCP do `apps/mcp`), `mcp` (servidores MCP externos), `skills` (as **Skills do papel**), `codemode` (um script que chama as outras ferramentas) e `workspace` (arquivos e shell, só no container do coder). Toda ferramenta que escreve é idempotente por execução e chamada de ferramenta.
_Avoid_: plugin, skill (que é um arquivo do agente), ferramenta (uma capability tem várias)

**Computador**:
O computador de uma pessoa: o **Box do coder** dela visto por quem o usa, com os arquivos, o terminal, o navegador e a tela visível, e com os logins que ela fez no navegador (ADR 0065). Arquivos e logins ficam no volume dela e continuam lá quando o contêiner sobe de novo. O navegador é um só, sempre aberto: o que o agente abre é o que está na tela. O modo local não é o Computador: não tem tela.
_Avoid_: máquina virtual, desktop (é o app `candeia`), tela (que é só o que o Computador mostra)

**Box do coder** (`apps/agent-box`):
O servidor MCP por HTTP que só executa as ferramentas que precisam de isolamento (`read`, `write`, `edit`, `bash`, `grep`, `find`, `ls` e o navegador; na nuvem ele tem tela, com as ferramentas `desktop_*` para a tela inteira, e é o **Computador** da pessoa, ADR 0065). **Cada usuário tem o seu** (ADR 0057): na nuvem, o **computador** da pessoa, um container que o `apps/box-controller` cria dormindo quando o usuário nasce, liga, desliga e apaga (ADR 0064), com um máximo de ligados ao mesmo tempo; no computador do dono, o **modo local**, com acesso completo aos arquivos dele. O box só atende o dono: o segredo dele é derivado do id do dono, e um token de outro usuário é recusado. O laço do agente fica no worker, que acha o box do usuário da execução e o chama uma requisição por chamada com o **token por execução**. Na nuvem, um workspace por projeto (`WORKSPACE_ROOT/<projectId>`), uma execução por projeto de cada vez (a **posse do workspace**) e um **diário de chamadas** que faz a repetição devolver o resultado da primeira (ADR 0050). Não tem chave de modelo, de MCP nem do 1Password: o único segredo é o dele. Sem box para o usuário, o `coder` roda como `researcher`.
_Avoid_: serviço do agente, sandbox, runtime, sidecar

**Diário de chamadas**:
O arquivo que o **Box do coder** grava por chamada de ferramenta, com a chave `runId:toolCallId`: `running` ao começar e `done` com o resultado ao acabar. Uma repetição (a retomada de uma execução) recebe o resultado da primeira, ou espera ela acabar, em vez de rodar o comando de novo; se o próprio box reiniciou no meio, o modelo recebe "resultado desconhecido". Sai do volume depois de 7 dias.
_Avoid_: log (que é o **log da execução**, no `agents.db`), cache

**Posse do workspace**:
O direito de uma execução usar a pasta de um projeto no **Box do coder**. Uma execução por projeto de cada vez: a execução do token toma a posse na primeira chamada, a renova a cada uma e a perde depois de 30 minutos sem chamada, ao acabar ou ao ser cancelada (nunca com um comando em andamento). Outra execução do mesmo projeto recebe um erro de ferramenta, e um teto (`AGENT_BOX_MAX_RUNS`) limita as posses ao mesmo tempo.
_Avoid_: lock, lease (que é a posse do **job** pelo worker)

**Posse da tela**:
O direito de uma execução usar as ferramentas da tela do **Computador** (ADR 0065). Uma execução por vez: ela a toma na primeira ferramenta da tela e a perde como a **Posse do workspace** (ao acabar, ao ser cancelada ou depois de 30 minutos parada). Outra execução recebe um erro de ferramenta que diz o motivo; os arquivos e comandos dela seguem.
_Avoid_: controle (que é o da pessoa sobre o mouse e o teclado), lock

**Interrupção**:
Um job tirado do worker pela infraestrutura, e não por falha dele: o desligamento do worker (o job volta à fila na hora) ou o lease vencido (o worker morreu ou travou). Conta em `interruptions` (teto próprio, 10) e **não gasta tentativa**; só um erro de verdade gasta uma das 3 tentativas (ADR 0050).
_Avoid_: falha, tentativa

**Token por execução**:
O `Bearer` de uma execução: pessoa, execução, papel, projeto e um destino só (o MCP do app ou o computador da pessoa). O projeto, a execução e o papel de uma chamada vêm dele, nunca de um argumento. O auth o assina com a chave da sessão, de tipo próprio, por pouco tempo, e o worker o renova enquanto a execução vive; quando ela para (acaba, é cancelada, fica **Aguardando resposta** ou volta à fila), o auth deixa de aceitá-lo no gateway e no MCP, e o box mantém o prazo (ADR 0087); quem recebe confere com a chave pública (`@repo/runtime/auth-run-token`, ADR 0061). O `apps/mcp` e o **Box do coder** só aceitam esse token; não há mais segredo combinado entre os serviços (ADR 0070).
_Avoid_: chave da API, sessão

**Recursos do agente** (`features`):
O que a pessoa deixa cada **Agente da pessoa** que recebe pedidos usar, dentro do que o **Papel** dele oferece: ações do app, internet, MCPs, **Skills do papel**, **Computador** e os comandos do servidor (`/email`, `/compact`), mais as **Skills instaladas** que ele usa (`skills`) e os programas que o terminal pode rodar (`programs`). Só restringem, nunca ampliam o **Papel**. Sem ajuste (`null`), vale tudo, inclusive o que o app ganhar depois, menos apagar (ADR 0109); ajustado, só o que está na lista. Quem corta é o worker, ao montar a execução; o retrato na `routing.decision` guarda os da época. Não valem no Claude (local) nem na conversa com o Gmail (ADR 0096). Na ficha ficam em seções por tipo (ADR 0108): **ferramenta** é uma ação pronta que já vem com o app (mexer nas tarefas, ler páginas, usar o computador); **MCP**, um servidor de fora que empresta as dele; **skill**, um texto que ensina um jeito de trabalhar e não dá ferramenta nenhuma; **comando**, o que a pessoa digita no chat.
_Avoid_: permissão, feature flag

**Comando do chat**:
O que se escreve depois da barra "/" no campo do chat. O **do app** a própria tela executa (`/model`, `/app_theme`, `/projects`) e não vira mensagem. O **da pessoa** vai como mensagem: `/compact`, `/email`, e um por **Skill do papel**, **Skill instalada**, **Skill criada** e servidor MCP que algum **Agente da pessoa** dela tem ligado. Este traz os agentes que o têm, com o ícone na tela, e só um deles atende; com mais de um, o **Roteador** escolhe entre eles (ADR 0106).
_Avoid_: atalho (que são os da tela inicial), ferramenta, slash command

**Permissões do agente**:
Os cinco interruptores de "O que pode usar" (ADR 0109): criar e editar itens do app, apagar itens do app, consultar itens do app, consultar a internet e arquivos do container. Não se guardam: cada uma está ligada quando algum dos **Recursos do agente** que precisam dela está, e ligar ou desligar uma muda todos eles. O **Papel** sai delas (com arquivos, `coder`; só com internet, `researcher`; sem as duas, `organizador`) e a pessoa não o vê. Apagar nunca vem ligada.
_Avoid_: nível de acesso (na tela), papel (na tela)

**Instruções do agente**:
O texto que o **Agente da pessoa** sempre segue, que a ficha mostra como `AGENTS.md`, só para ler: a base do **Papel** (`apps/worker/roles/<papel>/AGENTS.md`, que muda por PR) e, no fim, o nome e o "Como trabalhar" que a pessoa escreveu (ADR 0108). Não é o prompt inteiro: o resto é montado a cada execução.
_Avoid_: Arquivo do agente (markdown do ADR 0005), prompt, `AGENTS.md` do repositório (que é conteúdo de fora)

**Papel** (`role`):
O conjunto fechado de **Capabilities**, MCPs, **Skills do papel**, instruções e limites que uma execução do **Agente geral** recebe. São três: `organizador` (tarefas, artefatos, rotinas), `researcher` (o do organizador, mais a internet) e `coder` (o do researcher, mais arquivos, shell e navegador, só no container). Na conversa ele é o que o **Agente da pessoa** escolhido pode usar; na dúvida, `researcher`, o da **Conversa** (ADR 0075). Vai no token da execução e no box.
_Avoid_: perfil (que é o do projeto), persona, modo (que é o modo modelo)

**Skill do papel**:
Uma skill que vem com o app: um `SKILL.md` versionado no **worker** (`apps/worker/skills/`) que um **Papel** lista no prompt pelo nome e pela descrição; o modelo lê o corpo com `read_skill` quando precisa, e a pessoa lê os arquivos dela na ficha do agente (ADR 0108). Não é um **Arquivo do agente**: este o dono edita pelo app, aquela muda por PR.
_Avoid_: skill solta, arquivo do agente

**Skill instalada** (`person_skills`):
Uma skill que a pessoa trouxe de um repositório público do GitHub pela ficha do agente, com o texto e os arquivos de apoio guardados na versão que ela viu. É da pessoa, e cada **Agente da pessoa** diz quais usa; instalar não a liga nos outros, e ela não dá ferramenta nenhuma (ADR 0097).
_Avoid_: plugin, extensão, skill do papel

**Skill criada** (`person_skills`, com a origem vazia):
Uma skill que a pessoa escreveu na ficha do agente: nome, descrição e instruções, que o app junta num `SKILL.md`. É da pessoa e cada agente diz se a usa, como a **Skill instalada**; ao contrário dela, dá para editar, e a mudança vale na hora em todos os agentes que a usam (ADR 0110).
_Avoid_: skill própria, skill personalizada, prompt

**Compactação**:
Trocar o começo de uma transcrição por um resumo, mantendo o fim intacto, para caber na janela do modelo. Automática, quando o contexto passa de 80% da janela (padrão, ajustável por **Papel**), ou manual, por `/compact` no chat. O resumo é gravado no log da execução (ou no `meta.summary` da conversa) e a retomada parte dele (ADR 0052).
_Avoid_: resumo da conversa (que é o resultado), truncar, limpar o contexto

**Arquivo do agente**:
Skill (`SKILL.md`) ou agente escrito em markdown e guardado como arquivo na pasta `AGENT_FILES_DIR` (a subpasta ainda se chama `hermes/`, nome de quando o agente externo os lia). A fonte é o arquivo, nunca o banco: o app guarda um artefato `skill` ou `agent` que aponta para ele com o caminho e o hash (ADR 0005). O dono o edita pelo app pedindo a uma **Execução de agente** `agent-file-edit`, que avalia o impacto, só grava dentro da pasta e guarda antes o texto anterior numa cópia de segurança.
_Avoid_: configuração do agente, prompt solto, versão ativa, padrão de fábrica

**Reversão**:
Voltar um **Arquivo do agente** a uma cópia de segurança anterior. A reversão guarda o texto que substituiu, então ela mesma se desfaz.
_Avoid_: rollback, desfazer

### Agenda

**Tarefa**:
Algo que uma pessoa faz ou vai fazer. É a única entidade de ação: o que um agente faz é uma **Execução de agente**, não uma tarefa. Tem um **Status de tarefa** (Em aberto, Reservada, Feito ou Cancelada) ou não tem nenhum (**Sem status**, a tarefa de referência, que serve só de marca na agenda). A tela Tarefas tem uma **Aba de status** para cada um dos quatro; a Sem status só aparece na agenda (ADR 0047).
_Avoid_: evento, item, atividade, tarefa de agente

**Tarefa de referência**:
Tarefa sem status (**Sem status**: o glifo do ponto azul), que só marca um horário na agenda e por isso sempre tem horário. Não aparece na lista de Tarefas. Continua editável e pode passar a ter um status a qualquer momento.
_Avoid_: tarefa stateless, agendado, tarefa azul

**Status de tarefa**:
O estado de uma **Tarefa** de pessoa (ADR 0047), cinco ao todo: **Em aberto** (`todo`), **Reservada** (`reserved`), **Feito** (`done`), **Cancelada** (`cancel`) e **Sem status** (a tarefa não tem `status`: é a **Tarefa de referência**). A lista de Tarefas tem uma **Aba de status** para cada um dos quatro primeiros (a Sem status fica só na agenda), e o status muda por gestos (deslizar a linha até uma **Parada**) e pelo detalhe. Substitui os sete de antes (`toDefine` "Sem data", `doing` "Em curso", `inHold` "Em espera" e `missed` "Não realizado" saíram; todo `todo` antigo virou Reservada na migration 0021). `done` e `cancel` encerram a tarefa (`isClosedStatus`); só `done` conta como feita; `done`, `cancel` e `reserved` encerram os lembretes. Não é o status de uma **Execução de agente** (`queued`, `running`...), nem a **Situação da thread**.
_Avoid_: A fazer, Sem data, Em curso, Em espera, Não realizado, Só agenda (nomes de tela que saíram), `toDefine`, `doing`, `inHold`, `missed`

**Reservada**:
O **Status de tarefa** de algo guardado para depois, que a pessoa não quer ver como pendência agora. Uma tarefa Reservada **nunca tem data**, regra do domínio e não do cliente: reservar (por gesto, detalhe, API, MCP ou agente) apaga `startedAt`, `estimatedFinishAt`, os lembretes e o prazo da tarefa longa, e solta a ocorrência da série (a série não a recria no mesmo dia). Dar uma data a uma reservada pelo detalhe a devolve a Em aberto. Fica fora da agenda, por não ter data. Não confundir com a situação **Reservadas** da **Thread** (outra coisa, com o mesmo nome, que vive no `agents.db`).
_Avoid_: guardada, adiada, em espera, backlog

**Tarefa longa**:
Tarefa de pessoa, sempre com status (Em aberto, Reservada, Feito ou Cancelada), que fica fora da agenda e dura mais que um bloco da agenda. Pode ter início real e prazo, mas nenhuma data a coloca na agenda. O trabalho nela aparece na agenda como subtarefas com horário. Não se repete: com o prazo vencido, fica atrasada. Toda tarefa que duraria mais de 31 dias é uma tarefa longa.
_Avoid_: projeto, épico, registro longo, tarefa sem data

**Agenda**:
A grade de horários. Mostra as tarefas que têm início e não são longas. Execuções de agente não aparecem nela.
_Avoid_: calendário, timeline, linha do tempo

**Fim planejado**:
Quando a tarefa deve terminar: o fim do bloco na agenda ou, numa tarefa longa, o prazo. É diferente da conclusão, que é o momento em que a tarefa de fato terminou.
_Avoid_: fim, data final, término

**Executor**:
Quem faz o trabalho: a pessoa realiza **tarefas** (e é a única que tem status de tarefa); o agente realiza **execuções**. Não há tarefa de agente.
_Avoid_: bot, responsável, dono

**Artefato**:
Objeto que guarda conteúdo e não é um fluxo: não tem status, horário nem executor. É editável. Quem registra que ele foi criado, alterado ou usado é uma tarefa. Quando uma IA escreve o conteúdo no nascimento, ele guarda o provedor e o modelo dela; editar não os muda. Substitui a nota. Na tela ele tem o mesmo nome: **artefato** (a lista “Artefatos”, “Novo artefato”), como no código, nos contratos, na API e no banco (`artifact`). Entre 2026-11 e a volta a este nome a tela dizia “documento”.
_Avoid_: nota (como entidade; fica só como rótulo de tela do artefato de texto), anexo, documento

**Notícias**, **Resumo de e-mail**, **Transcrição**, **Página**:
Cinco tipos de artefato com o mesmo dado da nota: um texto em markdown. Notícias (`news`) é um apanhado de notícias; Resumo de e-mail (`email_summary`) é o resumo de uma caixa de e-mail; Resumo de WhatsApp (`whatsapp_summary`) é o resumo das conversas do WhatsApp, cada uma com o link para abrir o chat; Transcrição (`youtube_transcript`) é o texto de um vídeo do YouTube; Página (`web_page`) é o texto de uma página guardada pela extensão do navegador. Quem escreve Notícias, Resumo de e-mail e Resumo de WhatsApp é o agente; a Transcrição é o documento do pedido de transcrição, que já nasce com esse tipo, ainda na fila. A Transcrição e a Página guardam também os **Metadados do conteúdo**. A pessoa os lê e edita como nota. Junto com a nota, são os **tipos de texto livre**.
_Avoid_: nota de notícias, nota de e-mail (são tipos próprios, não notas com tag); web clip, recorte

**Metadados do conteúdo**:
O autor, o dia da publicação e o resumo de uma Página ou Transcrição (`data.metadata`), ao lado do texto. A extensão os lê da página e a pessoa os corrige antes de guardar; aparecem acima do texto. Quem reescreve só o texto não os perde (ADR 0111).
_Avoid_: propriedades, frontmatter

**Fichas**:
O jeito como o detalhe mostra Notícias, Resumo de e-mail e Transcrição, quando o texto tem títulos: os números no topo e um cartão por item (o remetente, o prazo, as fontes e as ações de cada um), em vez do texto corrido. São uma leitura do markdown, que continua sendo o único dado; o formato está em `docs/summary-cards.md`.
_Avoid_: cards, resumo estruturado (nada novo é guardado)

**Tipo da pessoa**:
Um tipo de artefato que a pessoa pediu no chat (ADR 0074): nome, ícone, cor, os campos e o layout que os desenha. Mora em `artifact_types` e nasce com o primeiro **Registro**. Mudar o tipo muda a tela de todos os registros dele, e só vale se todos continuarem válidos.
_Avoid_: modelo, template, tipo customizado, categoria

**Registro** (de um tipo da pessoa):
O artefato `custom`: aponta para o **Tipo da pessoa** e guarda os valores dos campos. Leva o nome, o ícone e a cor do tipo nas listas e só se cria e corrige pelo chat.
_Avoid_: entrada, ficha (é o jeito de mostrar Notícias e Resumo de e-mail)

**Tela do artefato**:
O corpo de um artefato em blocos (`view`), montado pelo servidor na leitura e nunca guardado; o web, o Android e o Linux têm cada um o seu tradutor (ADR 0074). Os blocos são os mesmos da **Tela gerada**.
_Avoid_: template, página, widget

**Treino do relógio**:
Três tipos de artefato, um por sessão que o relógio registrou: Caminhada ou corrida (`walking_running`, na rua), Esteira (`treadmill`) e Treino livre (`free_training`, só frequência cardíaca). Quem grava é o MCP, pelo `save_workout`, junto de uma tarefa de treino no projeto Saúde; no app são só leitura. Não é o **Treino** (`training`), que é o treino montado na tarefa com os exercícios do catálogo (`workout`).
_Avoid_: exercício (é o do catálogo), atividade

**Seção de tipo**:
Cada divisão da lista de Artefatos: uma por tipo presente, na ordem fixa dos tipos (o tipo que o app não conhece vai para o fim, uma seção cada). O cabeçalho é o nome do tipo em mono com a contagem e não abre nem fecha; seção vazia não é desenhada. Dentro dela fica a ordem da API, o mais recente primeiro. Substitui as gavetas que a lista de Artefatos tinha.
_Avoid_: gaveta (na lista de Artefatos), grupo, categoria

**Salvos**:
Os artefatos que a pessoa guardou para ver depois. Na lista corrida de Artefatos o artefato salvo leva a marca "Salvo"; não há coluna nem seção de Salvos (uma visão só dos salvos fica para o menu da aba). Salvar e tirar é deslizar a linha para a direita, e a linha fica onde está, só troca a marca; não é uma edição (não muda revisão nem “atualizado”) e não vale para o artefato global. Excluir um artefato só existe no detalhe, nunca na lista. ADR 0048.
_Avoid_: favoritos, marcados, fixados (que é prender), arquivados

**Cápsula de tipo**:
O quadrado de 20 com o desenho do tipo que abre cada linha de artefato, com fundo e borda na cor do tipo (o matiz do tipo na luminosidade e no croma de `kind`). O tipo que o app não conhece sai numa cápsula neutra, sem cor inventada; o leitor de tela anuncia o nome do tipo.
_Avoid_: ícone do tipo (sozinho), selo, badge, chip

**Relação**:
Ligação com sentido entre tarefas e artefatos. Vai de quem produz para o que foi produzido: a tarefa de origem cria o artefato ou gera a tarefa de destino. Entre tarefa e artefato, parte sempre da tarefa, que cria, altera, usa ou apaga o artefato.
_Avoid_: vínculo, link, pai e filho

**Alimento**:
Artefato com calorias e receita. Não se distingue alimento de refeição. O que foi comido numa tarefa é um alimento próprio daquela tarefa, copiado do original com a quantidade, para que editar o original não mude o passado. A cópia é marcada como derivada e não aparece na lista de alimentos. Toda refeição pedida à IA nasce como uma tarefa de refeição e um alimento criados juntos e já ligados: o que foi comido nunca vira nota, e o alimento sem tarefa não existe.
_Avoid_: refeição pronta, item do catálogo, nota de refeição

**Artefato global**:
Artefato sem dono, que todos leem e ninguém edita pelo app. Só existe para alimentos e exercícios.
_Avoid_: catálogo, item de sistema

**Pedido**:
O que a pessoa pediu ao agente (no chat, por voz ou pela edição por IA do detalhe), visto pela API de pedidos (`/api/requests`, `RequestDto`): a **Conversa** ou a **Execução de agente** de um turno, lida com o status, os passos, as entidades e a resposta de sempre. Não é uma tarefa. Na tela, o tipo aparece escrito como `request`.
_Avoid_: prompt, comando, tarefa do agente

**Conteúdo guardado**:
O que o botão da extensão ou o botão "Adicionar vídeo" guardou, em vez de um pedido de conversa. É uma **Execução relatada** do `agents.db` (ADR 0043): `save-content` para a página de texto (que termina `succeeded` na hora) e `transcription` para o vídeo do YouTube, que espera o serviço local (`awaiting_transcription`, uma fase). O documento que ela cria no `app.db` aponta para ela. A API de pedidos os mostra como `save_content` e `save_content_with_transcription`, só pelo id (não estão na lista de pedidos). Nunca aparece na agenda (ADR 0021) nem tem situação.
_Avoid_: pedido de página, favorito, clipe

**Lease de transcrição**:
A reserva por tempo limitado (5 minutos) que o serviço local faz de um pedido de transcrição. Ele a renova enquanto trabalha, mandando a etapa e a porcentagem; se vence (o computador desligou), o pedido volta para a fila. A entrega, com o resultado ou com a falha, a encerra: o resultado fecha a execução `transcription` e enfileira a execução `transcription-format` (formatação com o Haiku) e a falha o leva a `failed`, com um código fechado (`too_large`, `private`, `unavailable`, `no_audio`, `failed`) que o documento mostra por extenso.
_Avoid_: trava, lock, reserva do job

**Serviço local de transcrição**:
App (`apps/transcriber`) que roda no computador de casa como serviço do usuário no systemd e sobe no login. Busca os pedidos de transcrição na API, um por vez, com a chave de dispositivo; baixa o áudio, usa a legenda feita por alguém ou transcreve com o Whisper, separa os falantes, recolhe os momentos mais assistidos e os 50 comentários mais recentes, e entrega. Não abre porta nenhuma e nunca guarda a chave da Anthropic: quem chama o Haiku é o worker, na execução `transcription-format`. No código e nas rotas ele aparece como `transcription-worker` (`/api/transcription-worker/*`, permissão `transcription:work`).
_Avoid_: transcritor, daemon

**Leitura diária**:
Tarefa de pessoa, uma por dia, em que as páginas, os vídeos e o resumo do WhatsApp guardados no dia se juntam, cada um como um artefato do seu tipo. Nasce a fazer, às 18h do dia, quando ainda não existe, e toda gravação nela a devolve para a fazer, mesmo que já estivesse concluída. O conteúdo só entra por uma porta (`DailyReadingGate`), que reconhece a mesma página pelo endereço canônico da linha da fonte e mantém um resumo do WhatsApp por dia. O dia é o do pedido, no fuso das tarefas.
_Avoid_: leitura do dia, inbox, clipping

**Tarefa agendada**:
Um agente (`agents`) com um nome, uma instrução para a IA (a descrição), um projeto e um agendamento (uma única vez, uma repetição ou uma expressão cron, sempre num fuso). O id dela é o id do agente. Não roda ela mesma: nos horários marcados o worker faz nascer dela uma **Execução agendada** (uma só para os horários perdidos com o servidor desligado, e nunca duas abertas ao mesmo tempo). A execução que falha ou é interrompida sem ter feito nada é tentada de novo, até 4 tentativas ao todo, com 5 minutos entre elas. Mínimo de 15 minutos entre execuções e no máximo 20 ativas por pessoa. Gerencia-se em Execuções › Tarefas agendadas (`/execucoes/agendadas`); nunca está na agenda, na lista de tarefas nem na lista de pedidos. O estado dela (aguardando ativação, aguardando, em execução, terminada) vem do agendamento e da última execução; a de uma única vez termina sucedida ou falha (ADR 0036 e 0043). A que um agente cria ou edita (chave de acesso, token de execução ou o chat) fica **Aguardando ativação**: não roda, não tem próxima execução e não conta nas 20 ativas (há um teto próprio de 20 nesse estado) até a pessoa a ativar pela sessão; "Executar agora" a roda uma vez sem a ativar (ADR 0081).
_Avoid_: cron (como nome do conceito), automação, rotina do agente, tarefa pausada (o estado se chama aguardando ativação)

**Execução agendada**:
A **Execução de agente** `scheduled-run`: uma vez em que a **Tarefa agendada** rodou, ou cada nova tentativa dessa vez. Guarda a tentativa (`Tentativa n`), o que a IA respondeu e o que ela criou ou alterou, e a tela dela leva de volta à tarefa agendada. Aparece no histórico de Execuções pelo `kind`; não tem situação.
_Avoid_: cron, rodada, job (que é o item da fila)

**Passo**:
Uma etapa de uma **Execução de agente**, registrada por um par de **Atualizações** `step.started` e `step.finished` (um id, o agente interno, um rótulo, o status e, se falhou, um código de erro). Não é uma tarefa, não tem lista própria e não é a **Etapa de deploy**.
_Avoid_: etapa, step do processo, processo

**Gaveta de execução**:
Gaveta presa acima da barra de navegação, em Tarefas, Agenda e Artefatos, que mostra o que os agentes estão fazendo agora: as conversas com um turno aberto (as 50 mais recentes de `GET /api/requests`), da mais recente para a mais antiga; cada linha abre a conversa. Tem três alturas (uma linha, três linhas e todas) e não existe quando nada está em andamento.
_Avoid_: gaveta (sozinha), barra de progresso, fila de execução

**Aba de status**:
Cada divisão da lista de Tarefas (Em aberto, Reservadas, Feitas, Canceladas) e da lista de threads (Aguardando revisão, Reservadas, Rotinas, Finalizadas), uma por **Status de tarefa** ou **Situação da thread** (ADR 0047 e ADR 0045, revisões de 2026-12-14). Só uma fica aberta; a aberta escreve o nome, as outras mostram o glifo e a contagem, e a vazia continua na faixa, com zero. Substitui as gavetas empilhadas da lista (as de antes: Para agora, Contínuas, Para depois, Finalizadas).
_Avoid_: gaveta da lista, gaveta (sozinha, que nomeia a gaveta de subtarefas e a de execução), grupo, categoria, seção (que é a divisão da lista de Artefatos), pílula

**Parada**:
O ponto em que a linha de uma tarefa ou thread para ao ser deslizada e que escolhe uma ação: a primeira a 84 px, a segunda (só à direita das tarefas: Cancelar) a 176 px. Soltar numa parada grava a ação dela; soltar antes devolve a linha. Substitui o "segurar para escolher".
_Avoid_: limite, limiar, segurar o gesto, botão do gesto

**Execução de deploy**:
A **Execução relatada** `deploy`, que acompanha uma execução do pipeline local de deploy (o que roda no computador de casa antes de implantar a `origin/main`). O pipeline a cria e a atualiza, com uma chave de dispositivo só de relato, mandando o estado inteiro da execução; o nome é "Deploy braid DD/MM/YYYY HH:MM:SS" (o início da execução em `America/Sao_Paulo`, fixo depois). Usa só os status `running`, `succeeded` (no ar) e `failed`, e a fase `interrupted` quando o pipeline deixou de relatar. Abre-se em Execuções (`/execucoes/<id>`). Não tem situação (não pede revisão). Duas execuções do mesmo commit são duas execuções.
_Avoid_: tarefa de deploy, pedido de deploy, tarefa do pipeline, release

**Sessão do Claude Code**:
Uma conversa do Claude Code desta máquina, identificada pelo id que o próprio Claude Code dá (o nome do arquivo do histórico), com pasta (um repositório ou uma worktree), branch e histórico em disco, na pasta de dados do Claude Code (`$CLAUDE_CONFIG_DIR`, senão `~/.claude`). É o motor de um **Chat local** do programa `claude` (uma por conversa), e o programa com o id dela identificam o chat local na API (ADR 0032): o registro oficial da conversa é o da API, e o desktop não lista sessões, nem as feitas por fora do Candeia (no terminal ou no app do Claude). Do que o Claude Code guarda em disco, o app desktop lê, sem nunca escrever, só a sessão de um chat local pelo id (se o histórico ainda está nesta máquina, para retomá-la, e se um processo `claude` vivo a tem aberta em outro programa, caso em que ela é só acompanhada) e as pastas onde o Claude Code trabalhou há pouco, oferecidas na hora de ligar um projeto a uma pasta. Não existe na API nem no web ou no Android. Não é a **Conversa** (a que mora na API).
_Avoid_: sessão (sozinha), conversa do Claude, chat do Claude, tarefa do Claude

**Chat local**:
A **Conversa** de tipo `local`: a conversa com um **programa desta máquina** (`program`: `claude`, `opencode` ou `codex`), que a API **não executa** (sem job nem worker). O desktop a relata à API como **Execuções relatadas**: um *upsert* pela identidade da conversa (a pessoa, o programa e o id da sessão nele; no `claude`, a **Sessão do Claude Code**), autenticado pela sessão do usuário, que cria a conversa na primeira chamada e acrescenta turnos (`local-chat-turn`) nas seguintes (mensagem, resposta de texto, rastro resumido, status, modelo, esforço e uso, sem segredos conhecidos). Na tela ela se chama pelo programa ("Claude (local)", "OpenCode (local)", "Codex (local)"). O status do turno que o desktop manda fica como veio, na fase; um relato atrasado não reabre turno final e um turno aberto sem sinal de vida por 5 minutos vira `failed` com fase `interrupted` pela varredura do worker. Só o desktop de origem continua a conversa (reabrindo a mesma sessão no programa); o web e o Android a leem e organizam, com o campo de mensagem desligado, e a API não a cancela. As conversas antigas de `local-model` (a conversa pura com o modelo da máquina) só se leem: hoje esse modelo é um **Provedor do computador**. Não é o modo modelo (que continua tendo o provedor Claude, no worker, só para o dono da máquina) nem a rota por passos.
_Avoid_: chat do Claude, chat da VPS, sessão (sozinha), tarefa do Claude

**Ligação com a pasta**:
O vínculo, **neste computador**, entre um **Projeto** e uma pasta. Mora só na configuração local do app desktop, por servidor, usuário e projeto, e o caminho nunca vai à API (é desta máquina; outro computador tem a sua própria pasta, ou nenhuma), que guarda só em quais computadores o projeto tem uma pasta (ADR 0103). Um projeto tem no máximo uma pasta por computador; liga-se, troca-se e desliga-se pelo painel do projeto e pelo novo chat, e liga-se ou troca-se de longe pela **Pasta escolhida de longe**. Só um projeto com ligação abre um **Chat local**; sem ela, o chat usa o assistente ou o modo modelo.
_Avoid_: pasta (como sinônimo de Projeto), workspace, repositório, vínculo com repositório

**Pasta escolhida de longe**:
A pasta de uma **Máquina da pessoa** ligada que a pessoa escolhe no web ou no Android, ao criar um **Projeto** ou nos detalhes dele, navegando pela pasta pessoal desse computador; a **Ligação com a pasta** é feita nele (ADR 0102, ADR 0103). O caminho é sempre relativo à pasta pessoal, pasta oculta não aparece, e a API só repassa: não grava nome de pasta nenhum.
_Avoid_: importar pasta, clonar, adicionar repositório (o **Repositório escolhido** é do GitHub)

**Cartão do Claude**:
O que o Claude Code pede à pessoa no meio de um Turno de uma **Sessão do Claude Code**, desenhado no próprio Turno do app desktop: de **permissão** (a ferramenta e o que ela vai fazer, com "Permitir uma vez", "Permitir sempre nesta sessão" e "Negar"), de **pergunta** de múltipla escolha (botões) ou do **plano** do modo plano (aprovar ou continuar planejando). A resposta volta pelo canal de controle do processo `claude`; "sempre" vale só para a sessão (uma regra, nunca o modo da sessão nem um arquivo do repositório), e o modo que ignora todas as permissões não é oferecido. O **modo de permissão** da sessão (padrão, aceitar edições, plano) é escolhido num chip do compositor e vale para a sessão inteira. Só existe no app desktop.
_Avoid_: diálogo de permissão, popup, confirmação

**Sessão de deploy**:
Um dos grupos do pipeline (Preparação, Verificações, Unit e build, Integração, e2e, Publicação e deploy) dentro de uma **Execução de deploy**; agrupa **etapas de deploy** que rodam juntas. Não é a **Sessão do Claude Code**.
_Avoid_: sessão (sozinha), fase, grupo

**Etapa de deploy**:
O que o pipeline roda dentro de uma sessão de deploy, com estado (na fila, executando, feito, falhou, interrompida, aviso, pulada), tempos e um log. A etapa leve (APK, extensão) que falha vira aviso e não derruba o deploy. Não é o **Passo** (uma etapa de uma execução de agente).
_Avoid_: passo, step, job

**Conversa**:
A troca de mensagens da pessoa com o assistente (a rota por passos, com o **Roteamento**), com um modelo que ela escolheu (o modo modelo: `/modelo`, `/claude`, `/openai`, `/openrouter`) ou, só no desktop, com um programa da máquina (**Chat local**). Mora em `agent_conversations` (`agents.db`) e o id dela é o que os clientes chamam de `requestId` e `sessionId`. Nasce com a primeira mensagem, sem título (o worker dá um curto e descritivo depois do primeiro turno, se a pessoa não deu outro) e cada mensagem seguinte é um **Turno** dela. O status é o do último turno. A rota (por passos ou modelo) é a do primeiro turno e vale para a conversa inteira; uma mensagem de outra rota abre outra conversa. O modelo, o provedor e o esforço são os do último turno que os trouxe: trocar o modelo vale para a conversa e não muda o **Modelo padrão**. Nasce no projeto `diario` e só passa a outro quando a pessoa pede ("coloque esta conversa no projeto Casa"): o agente usa a capability `conversation-actions`. **Pular revisão** não é uma preferência da conversa: é a tradução de leitura da **Situação** da thread para as rotas antigas (`skipReview`, `PUT /api/requests/:id/skip-review`). Fica ligada só quando a thread está em Finalizadas ou Rotinas, e desligada em Aguardando revisão e Reservadas; ligá-la grava Finalizadas e desligá-la grava Aguardando revisão. Uma conversa nova nasce em Aguardando revisão (`skipReview: false`) e **fica lá** a cada turno que termina, até a pessoa mudar a situação de forma explícita (o seletor do detalhe, o deslizar na lista, a rota antiga, ou a ferramenta `send_conversation_to_review`); uma mensagem nova devolve a Reservadas e Finalizadas a Aguardando revisão. A edição por IA do detalhe, a voz e o pedido de uma execução avulsa não são conversa. "Conversa" é também o nome de quem responde quando o **Roteador** não escolhe um **Agente da pessoa**: o **Agente geral** com o app e a internet (`researcher`), nunca com código. Por isso nenhum agente pode ter esse nome.
_Avoid_: tarefa de chat, sessão, chat (como entidade). A **Thread** é o fio de que a conversa é um dos tipos

**Tela gerada**:
O que o agente desenha dentro de uma resposta da **Conversa** (ADR 0073): um bloco cercado `openui-lang` no texto, com componentes do vocabulário de `packages/generative-ui`, que o web e o Android desenham com os próprios componentes. Um botão ou formulário dela só manda uma mensagem na conversa, e nada é gravado por ela. Onde não se desenha fica o texto da resposta: a linha da thread a omite, e o desktop põe no lugar um aviso.
_Avoid_: widget, artefato (que é o registro guardado), página, formulário (que é um dos componentes)

**Turno**:
Uma mensagem da pessoa numa **Conversa** e tudo o que o agente fez com ela até o fim, uma **Execução de agente** de `kind` `chat-turn` (`local-chat-turn` no chat local). O id dele é o `clientMessageId` da mensagem (ou, sem ele, um id gerado), que é a chave de deduplicação da execução. Numa conversa só um turno anda por vez e os que chegam enquanto ele anda esperam, em ordem; conversas diferentes andam juntas. O texto final dos turnos anteriores volta ao modelo como contexto, e cada turno diz quem o respondeu (`answered.by`: o provedor, o modelo e o esforço).
_Avoid_: mensagem (a mensagem é só o texto da pessoa), troca, rodada

**Projeto**:
Onde uma tarefa, uma conversa ou um artefato fica guardado. Toda tarefa e todo artefato com dono pertencem a um projeto (o artefato global não tem); sem escolha, ficam no projeto `diario`, que cada usuário tem desde a primeira necessidade e que não se renomeia nem se apaga. O nome tem de 1 a 60 caracteres, sem os espaços das pontas, e é único por usuário sem distinguir maiúsculas. Na tela o projeto é a sua **Marca do projeto**, seguida do nome. O artefato sem escolha que nasce numa tarefa fica no projeto dela; ligar um artefato que já existe a uma tarefa, ou mudar a tarefa de projeto, não o move. Ao criar tarefa ou artefato, a pessoa escolhe um projeto ou cria um novo, no formulário ou dizendo o nome no chat (um nome que não existe vira projeto novo, ADR 0028). A ocorrência de uma tarefa recorrente fica no projeto da série. Trocar o projeto de uma ocorrência muda só ela (destaca-se da série); a série leva o projeto da tarefa com que nasceu. O projeto tem também uma descrição (até 2000 caracteres, vazia enquanto a pessoa não escreve; o `diario` também pode ter), o lugar do código (ADR 0103: um repositório do GitHub, `dono/nome`, que é só um dado e não libera nada ao agente, e os computadores em que tem uma **Ligação com a pasta**; os dois opcionais) e a tela de detalhes, com a descrição e o código, que se mudam ali, e as tarefas e os artefatos dele, 10 de cada por vez, do mexido mais recentemente para o mais antigo (sem os passos; uma série aparece uma vez só). Chega-se a ela por Configurações > Projetos, que lista e cria os projetos, e pela linha "Projeto" dos detalhes de uma tarefa ou de um artefato; o visitante do link da agenda não a abre.
_Avoid_: pasta, espaço, workspace, repositório, tarefa longa (como sinônimo)

**Máquina da pessoa**:
O computador onde a pessoa roda o app `candeia`, com os programas de agente instalados nele (Claude, OpenCode, Codex) e, à parte, os modelos que ele roda sozinho pelo `llama-server` (ADR 0091: não são um programa do relato; o relato leva também a lista deles, cada um com tamanho, se cabe e o estado: para baixar, baixando ou pronto). O app a **relata** à API (`PUT /api/ai/machines/{id}`): um id que o próprio app sorteia e guarda, um nome sem o nome de usuário do sistema, o sistema, a versão do app e, por programa, o estado (`ready`, `signed_out` ou `missing`) e a versão. O pedido de baixar, parar ou excluir um modelo, feito de longe no web, é um **desejo gravado** que o app lê na resposta do relato e confirma por id (`handledRequestId`); vale 24 horas (ADR 0090). Nada de credencial, e-mail, plano, caminho de arquivo ou usuário do sistema (ADR 0090). A API guarda por pessoa, com no máximo 10, e **ligada ou desligada** se calcula na leitura: sem sinal por 3 minutos, desligada, com "visto há ...". Remover é esquecer: se o app seguir aberto, a máquina volta no próximo sinal. No código é `machine`, nunca `computer`; na tela é "computador" ("Seus computadores", "Computador desligado"). Não é o **Computador** (o ambiente da pessoa na nuvem, ADR 0065) e não é o **Chat local** (a conversa que roda nela).
_Avoid_: dispositivo, host, nó, Computador (é o ambiente na nuvem), computador local (como termo de código)

**Modelo sugerido**:
Um modelo da lista que vem com o sistema (`local-models.json`), com descrição, espaço em disco e RAM recomendada, à vista mesmo sem computador nenhum. Os outros a pessoa procura por palavra na biblioteca do Ollama; o que ela baixa de lá aparece na lista daquele computador até ser excluído (ADR 0100).
_Avoid_: dica, modelo padrão (é outra coisa), catálogo (na tela)

**Provedor do computador**:
Uma **Máquina da pessoa** ligada, como provedor de modelos do agente (ADR 0107): id `machine-<id>`, o nome dela e os modelos baixados nela, sem chave. Escolhe-se na conversa, no modelo padrão e em cada agente, como qualquer outro. O agente, as ferramentas e as skills rodam no servidor; só a chamada ao modelo vai ao computador. Desligado, o pedido falha com `machine_offline`, sem trocar de modelo.
_Avoid_: modelo local (como rota ou modo de conversa), API personalizada (essa tem endereço e chave)

**Geração no computador**:
Uma chamada do agente a um modelo do computador (`machine_generations`, no `agents.db`): o worker grava o pedido, o app `candeia` o pega uma vez só e devolve a resposta em pedaços. Some no fim, no cancelamento e na falha.
_Avoid_: turno (um turno tem várias), job, comando

**Ordem ao computador**:
O recado que o app `candeia` busca por um long poll em SSE (~25 s): gerar (`generate`, a **Geração no computador**) e os pedidos da **Pasta escolhida de longe** (`folders`, `link_folder`; ADR 0102). Volta a cada poll até o app responder ou pegar. Difere do **desejo gravado** de baixar, parar ou excluir um modelo (ADR 0090), que o app lê no relato e vale 24 horas.
_Avoid_: evento, comando, job

**Candeia sem janela**:
O app `candeia` rodando com a janela fechada, para o web e o Android alcançarem as pastas e os modelos do computador (ADR 0101). Ele inicia assim com o computador (`--background`) e fica assim quando a pessoa fecha a janela; Ctrl+Q o encerra. Liga-se e desliga-se num botão só, no rodapé da barra lateral. O Candeia é o único programa que a pessoa instala no computador. No código é `Background`.
_Avoid_: serviço, daemon, agente local, bandeja

**Marca do projeto**:
O glifo (um desenho em traço, sem caixa nem borda) mais a cor de um **Projeto**. O **catálogo** é o conjunto de glifos, categorias e cores oferecidos; o backend é o dono dele e ele muda só por migration (ADR 0034). A **marca em uso** é a que o projeto tem agora, escolhida pela pessoa ou automática: a automática vem do nome, e o `diario` nasce na onda, em cor neutra. O servidor a resolve ao criar o projeto, e de novo quando a pessoa volta ao automático, e a grava; web, Android e desktop só desenham o que ele manda. Não é a **Marca** do produto.
_Avoid_: ícone do projeto, avatar, iniciais, logo

**Situação**:
O que a pessoa decidiu do resultado de uma **Conversa** ou de uma **Execução de agente**. Desde a ADR 0045 quem decide é a **Situação da thread** (Aguardando revisão, Reservadas, Rotinas, Finalizadas), pelo glifo da esquerda da linha e pelo cabeçalho do detalhe da thread. Este termo é só a tradução dela para as rotas antigas (`PUT /api/requests/:id/skip-review`, `PUT /api/agent-runs/:id/situation`) e para o seletor do detalhe da execução, que mostra três opções com o vocabulário da ADR 0042: **Para revisar** (`to_review`) = Aguardando revisão, **Reservadas** (`bookmarked`, antes "Guardada") = Reservadas e **Revisadas** (`reviewed`) = Finalizadas; a thread em Rotinas também se lê como Revisadas, e a de uma tarefa agendada em pé recusa a troca (409). Escolher a que já está não grava nada. Quem tem situação é a execução que o worker largou: a terminada e a **Aguardando resposta** (ADR 0046; a rota aceita `awaiting_user`, e a que está na fila ou rodando recusa a mudança); a **Execução de deploy**, a **Execução agendada** e a **Tarefa agendada** não têm. Regra antiga (ADR 0042), substituída pela ADR 0045: a execução nascia Para revisar quando terminava e a conversa com **Pular revisão** ligada nascia Revisada, ou Guardada com Guardada ligada, até o turno que falha. Hoje (emenda de 2026-12-13) toda thread nasce em Aguardando revisão, sem sair de lá sozinha; quem a muda é a pessoa, ou a ferramenta `send_conversation_to_review` do agente, que a devolve a Aguardando revisão. Não é o status: o status diz como a execução terminou e a situação diz o que a pessoa fez com o resultado.
_Avoid_: modo, estado de revisão, leitura, arquivada; Guardada (hoje "Reservadas" no detalhe da execução e "Reservados" na thread); falar de "situação" de uma execução como dado próprio (o dado é da thread)

**Subtarefa**:
Tarefa que é parte de outra, a tarefa principal. Cada tarefa tem no máximo uma principal e pode ter várias subtarefas; a ligação é informativa: não segura nada em espera, não muda status e não revisa nenhuma das duas.
_Avoid_: sequência, filha, etapa, passo, bloqueio, dependência

**Tarefa principal**:
A tarefa de que uma subtarefa é parte.
_Avoid_: tarefa pai, tarefa mãe, antecessora, projeto (como nome da relação)

### Acesso

**Provedores**:
A página de Configurações onde a pessoa liga tudo o que pede credencial dela: os provedores de modelos (chave ou assinatura), os programas locais (Claude, OpenCode, Codex), as **APIs personalizadas**, os **Modelos no computador** e as ferramentas dos agentes (Exa, Firecrawl, GitHub, ai-memory). É o único lugar que salva e troca uma **Chave de provedor**, e também a remove (ADR 0094). A **Chave do Composio** não fica aqui. O **Modelo padrão** e os agentes ficam em **Agentes**.
_Avoid_: Modelos e agentes, integrações, Conexões (são as contas ligadas pelo Composio)

**Chave de acesso**:
A credencial que a pessoa cria, com um nome e uma validade opcional, para o agente dela (Claude Code, Codex ou outro) usar o app no lugar dela, com o prefixo `bak_` (ADR 0060). Não tem tela: cria-se e revoga-se pela API (`docs/runbook/mcp.md`, ADR 0094). A chave inteira só aparece na criação; o banco guarda o hash e os 4 últimos caracteres. Vale o papel da pessoa, conferido a cada pedido, e só nas rotas da API que as ferramentas do **MCP do app** chamam: não apaga, não cria conversa nem execução, não chega à conta, ao **Vault** nem à gestão de chaves, que exigem sessão. Criar e revogar exigem sessão. Não é a **Chave de dispositivo** (de um serviço, emitida por comando) nem a **Chave de provedor** (de um provedor de modelos, guardada no Vault).
_Avoid_: token de API, chave de API, token pessoal

**Chave de dispositivo**:
Credencial de vida longa e revogável que um serviço fora da VPS (o serviço local de transcrição) usa no lugar de uma sessão. Emitida para um usuário, tem uma única permissão (trabalhar em transcrições) e só vale nas três operações desse serviço; nenhuma outra rota a aceita. Emitida e revogada por comando, sem tela. O banco guarda só o hash.
_Avoid_: token de serviço, API key, sessão do serviço

**Vault**:
Onde a pessoa guarda as próprias chaves de serviços de fora: as **Chaves de provedor** e a **Chave do Composio** (ADR 0066). A chave é cifrada ao chegar, com a chave pública de um par, e só o worker a abre, numa execução ou conferência daquela pessoa. Depois de salva, ela não volta à tela: aparecem o serviço, os 4 últimos caracteres e a situação (conferindo, válida, recusada). A tela **Vault** mostra e remove as chaves; salvar e trocar é em **Provedores** ou, para a **Chave do Composio**, em Conexões (ADR 0094). No código, a cifra é o `packages/vault`.
_Avoid_: cofre (é o 1Password, que guarda os segredos da instalação), tela Chaves, gerenciador de senhas

**Repositório escolhido**:
Um repositório do GitHub em que a pessoa deixou o agente trabalhar sozinho (ADR 0095), pela chave ao lado do repositório nos detalhes do **Projeto**. Ligar o repositório ao projeto não o escolhe (ADR 0103). Nele o agente cria branch `agente/…`, faz commit nela, abre e atualiza o PR dela e cria e comenta issue e PR sem perguntar (a linha "Livre" da regra), e nada além disso. A permissão é daquela pessoa, só a sessão a grava e remover vale para a próxima ação.
_Avoid_: repositório liberado (é ambíguo com a permissão de uma operação só), repositório confiável, projeto (que é o Projeto da agenda)

**Branch do agente**:
A branch cujo nome começa com `agente/`, a única em que o **Repositório escolhido** deixa o agente criar e fazer commit sem perguntar (ADR 0095). Mudança em `.github/` pergunta mesmo nela.
_Avoid_: branch de trabalho, branch temporária

**Pedido de aprovação**:
A escrita num serviço de fora, com a chave da pessoa, que a regra não libera e fica esperando o sim dela num cartão (ADR 0095): guarda a ação e os parâmetros exatos, que o worker executa sem o modelo se ela aprovar. Só a sessão dela decide; uma resposta em texto na conversa não aprova. Deixa de valer em 7 dias ou quando a execução que o fez é cancelada, apagada, barrada pela **Conferência de conteúdo** ou, numa conversa, falha. Não é o **Pedido** (o que a pessoa pede ao agente).
_Avoid_: pedido (sozinho), confirmação, autorização

**Sempre permitir**:
A permissão de **uma operação num repositório**, que a pessoa dá pelo cartão de um pedido de aprovação (ADR 0095): aprova aquele pedido e, dali em diante, o agente faz a mesma operação naquele repositório sem perguntar. A pessoa vê e remove cada uma em Configurações > Projetos. Não é o **Repositório escolhido** (que libera a linha "Livre" inteira): tirar um não apaga o outro.
_Avoid_: liberar o repositório, lista branca, regra personalizada

**Chave de provedor**:
A chave de API que uma pessoa cadastra no **Vault** para o app usar a conta dela num provedor de modelos (OpenRouter, Anthropic, OpenAI… ou uma **API personalizada**) ou num serviço (Exa, Firecrawl, GitHub, ai-memory). Sem ela, aquele serviço não está disponível para a pessoa: a chave da instalação não a substitui, nem para o dono. É uma chave que o app gasta lá fora, e não uma que dá entrada no app: não é a **Chave de acesso** (a que a pessoa cria para um programa de fora usar o app em nome dela) nem a **Chave de dispositivo** (a de um serviço fora da VPS).
_Avoid_: API key, segredo, credencial, token

**Catálogo de provedores**:
Os provedores de modelos que a pessoa pode ligar com a própria chave: os que o pi instalado oferece e que pedem um dado só (spec #434). O worker publica o **retrato** dele no `agents.db` ao subir, e a API só lê. Ligar um provedor é salvar a **Chave de provedor** dele no **Vault**, com o id do provedor como nome; o endereço é o do pi, e a pessoa não informa endereço. O que ela vê é este catálogo mais as **APIs personalizadas** dela.
_Avoid_: lista de modelos (é a de um provedor), integrações

**API personalizada**:
Um provedor de modelos fora do **Catálogo de provedores**, que a pessoa cadastra em **Provedores** (ADR 0098): nome, endereço, formato (o da OpenAI ou o da Anthropic) e os modelos. O worker a atende pelo pi, com a **Chave de provedor** salva no **Vault** sob o id dela. É de uma pessoa só. O endereço não muda depois de criado, porque a chave foi salva para ele. O primeiro modelo confere a chave e é o padrão. No código, `custom provider` (`custom_providers`).
_Avoid_: provedor customizado, integração, servidor próprio, Modelos no computador (são os que rodam na máquina da pessoa)

**Modelo padrão**:
O provedor, o modelo e o esforço que a pessoa escolheu para tudo o que o app faz em nome dela; no chat, ela pode trocar o modelo de uma conversa sem mudar o padrão. A primeira **Chave de provedor** ligada o define quando ainda não há escolha. Sem a chave dele, a execução falha com o erro próprio: o app não troca de provedor sozinho. Vale para o turno de **Conversa**, a tarefa agendada, a frase de voz, a edição por IA, o cálculo de alimento, a formatação de transcrição e o guia das Conexões, sempre com a chave da própria pessoa no **Vault**: nada vem do ambiente da instalação, e o código não tem modelo fixo (ADR 0067). Uma função só, `decideModel`, decide o modelo de cada chamada.
_Avoid_: modelo do ambiente (a instalação não escolhe modelo nem tem chave de provedor), preferência de IA

**Uso grátis**:
Os pedidos que o app paga para quem não tem **Chave de provedor**, num modelo que o app escolhe (`FREE_MODEL`), até um total por pessoa que não renova (`FREE_REQUEST_LIMIT`). Vem depois da escolha da **Conversa** e do **Modelo padrão**: um padrão que não dá para usar falha, não cai nele. É também uma escolha própria do seletor de modelos. Cada mensagem ao agente, disparo de tarefa agendada, transcrição, frase de voz e edição por IA conta um; título, resumo, **Roteamento**, conferência do que vem de fora, nova tentativa e reenvio não contam (a mensagem que é só o link de um vídeo conta como a transcrição, não duas). A transcrição que acaba sem documento devolve a vaga, menos a cancelada pela pessoa depois de o modelo do app formatar o texto (a chamada já foi paga). A falha nossa **devolve a vaga** (o **Registro de uso** fica, marcado); a concluída, a recusa por dado sensível, a parada pela conferência, o teto de passos e o cancelamento depois de o modelo ser chamado não devolvem. O **administrador** não tem limite e usa qualquer modelo do OpenRouter com a chave do app; o papel vem sempre do auth e, na dúvida, a pessoa é comum. Ver a ADR 0068.
_Avoid_: plano grátis, créditos, cota mensal, trial

**Registro de uso**:
A linha que cada pedido ao agente ganha junto com a **Execução de agente** (`agent_usage`): a pessoa, a execução, o tipo, de quem é a credencial (a própria, a do **Uso grátis** ou a do administrador) e o modelo. Todos os pedidos são registrados; o limite só olha os grátis que contam (o registro **coberto** por outro pedido é grátis mas não conta). O worker só usa a chave do app quando o registro diz que o pedido é grátis ou do administrador. Apagar a conversa não apaga o registro.
_Avoid_: contador, faturamento, telemetria

**Chave do Composio**:
A chave do projeto que uma pessoa tem no Composio, guardada no **Vault** e salva, trocada ou removida na tela Conexões. Com ela o app liga as contas dessa pessoa em serviços externos e os agentes dela as usam. Não é uma conexão: a conexão é a conta de um serviço (Gmail, GitHub…) ligada pelo login dele ou pela **Chave do serviço**, e vive no projeto dessa chave.
_Avoid_: API key do Composio, token do Composio, conexão com o Composio

**Chave do serviço**:
A chave de API com que a pessoa liga, em Conexões, a conta de um serviço sem login no Composio (Exa, Firecrawl). Fica guardada só no projeto do Composio dela: não está no **Vault**, o app não a mostra de volta e a pesquisa dos agentes não a usa (essa é a **Chave de provedor**, ADR 0094).
_Avoid_: chave da conexão, credencial do Composio

### Marca

**Candeia**:
Nome público do produto e do agente com quem o usuário fala. Tratado no masculino: o Candeia. Escrito em minúsculas na assinatura, sem linha de apoio.
_Avoid_: Braid, Lede, Hermes, Agente pessoal, Assistente

**Lamparina**:
O símbolo do Candeia: uma candeia de bico, com corpo em tinta e chama em verde-água na ponta, voltada para a frente. É o ícone do app e também o sinal do agente.
_Avoid_: trança, Síntese trançada, onda, logo

**Chama**:
A parte da lamparina que se move para mostrar o estado do agente. É o único ponto verde-água do símbolo.
_Avoid_: onda, glifo do Hermes, círculo do agente

**Homenagem**:
A declaração, feita pela marca, de que o nome vem do sambista Candeia. O agente leva o nome, mas nunca fala como se fosse o artista.
_Avoid_: persona, personagem, inspiração
