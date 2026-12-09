# Configuração editável do agente

Textos e parâmetros que definem como os agentes decidem e agem (roteamento, criação, edição e consulta de entidades da agenda, e as skills do Hermes). Editáveis pela aplicação pelo dono, com histórico.

## Language

**Configuração do agente**:
Texto de um agente (de roteamento, de entidade ou de consulta) e das skills que ele usa. Editada agente por agente, não em uma tela única. Vive no banco, com versões.
_Avoid_: prompt solto, config do repositório, tela de textos

**Parâmetro editável**:
Limite ou tempo que um agente usa para executar: passos, custo, timeouts e limiar de certeza do roteador. O modelo de cada rota não é editável.
_Avoid_: configuração técnica, opção

**Padrão de fábrica**:
Versão da configuração que vem do repositório. Serve de ponto de partida e de volta para o original.
_Avoid_: seed, default, versão inicial

**Versão ativa**:
A versão da configuração que está em vigor agora para todos os pedidos.
_Avoid_: versão atual, release

**Reversão**:
Voltar a versão ativa para uma versão anterior do histórico.
_Avoid_: rollback, desfazer

**Sincronização com o Hermes**:
Copiar para o volume do Hermes as skills e os agentes que a aplicação publicou. Roda junto da publicação e lê o volume antes de escrever.
_Avoid_: deploy do Hermes, envio ao Hermes

**Pendência de sincronização**:
Publicação que vale na aplicação mas ainda não chegou ao Hermes. Fica visível e é repetida a cada 5 minutos até sincronizar.
_Avoid_: erro, falha de sincronização

**Alteração do Hermes**:
Mudança que o próprio Hermes faz numa skill ou agente, sem passar pela aplicação. Detectada ao ler o volume e registrada num instantâneo com origem Hermes.
_Avoid_: edição do Hermes, divergência

**Agente de roteamento**:
Agente que decide, a partir de um pedido, para qual agente ele segue.
_Avoid_: roteador, classificador

**Agente de entidade**:
Agente que cria ou edita uma entidade da agenda: tarefa, artefato ou tarefa recorrente.
_Avoid_: especialista, skill

**Agente de consulta**:
Agente que lê entidades da agenda para responder ao usuário, sem criar nem editar.
_Avoid_: leitor, query

**Perfil de agente**:
O conjunto fixo, num arquivo `.md` do servidor, com que uma execução do agente pi nasce: nome, rótulo, ferramentas, skills, modelo e esforço padrão, tetos (idas ao modelo, tempo, custo), quem pode usá-lo (todos ou só o dono das integrações) e as instruções. São cinco: `entidades` (consultar e escrever na agenda), `refeicoes`, `email`, `whatsapp` e `geral` (o destino de tudo o que não cai nos outros e do modo modelo). Quem decide o perfil de um turno é o roteador, ou a tarefa agendada que o escolhe; a conversa é uma só e cada turno cria uma execução nova com as ferramentas do perfil e o **Histórico do agente** inteiro. O turno e o passo dizem o perfil em `agent` (ADR 0038).
_Avoid_: agente fixo, persona, modo

**Histórico do agente**:
O que o agente pi guardou de uma conversa: as mensagens, as chamadas de ferramenta e os resultados, em entradas `session` da tarefa dona dela (a tarefa de chat, ou a tarefa agendada, que o atravessa de uma execução agendada para a seguinte). Cada execução do agente o lê inteiro e acrescenta o que fez; uma execução que morreu no meio o retoma de onde parou (ADR 0038). Não é a **Sessão** (a conversa de pedidos do chat antigo) nem a **Sessão do Claude Code**; o nome técnico `session` fica só no código e nas entradas.
_Avoid_: sessão do pi, sessão do agente

**Catálogo de ferramentas**:
A lista, no servidor, de todas as ferramentas que um agente pi pode ter, cada uma definida uma vez, com o esquema dos argumentos e o que ela faz chamando direto os casos de uso da API em nome de quem pediu (sem HTTP nem MCP). Um perfil escolhe dali, pelo nome, as suas; a ferramenta marcada só do dono some do agente das outras pessoas. Não é o MCP, que continua sendo como o Hermes enxerga a API (ADR 0038).
_Avoid_: lista de ferramentas, tools, plugins

**Livro de chamadas**:
O registro das chamadas de ferramenta de escrita de um passo: cada uma que gravou deixa ali o resultado, na mesma transação da escrita. Se o worker morre depois de gravar e antes de o histórico guardar o resultado, a execução que o retoma repete a chamada com o mesmo id e recebe o resultado de antes, sem gravar de novo (ADR 0038).
_Avoid_: log de chamadas, idempotência (que é a propriedade, não o registro)

**Ponte do WhatsApp**:
A conexão da API com o WhatsApp do dono (a Baileys, ligada por `WHATSAPP_BRIDGE=on`), que **só lê**: guarda o texto das conversas por alguns dias (`WHATSAPP_RETENTION_DAYS`, padrão 7) para o agente de WhatsApp lê-las pela porta `WhatsAppReader`, e nunca envia, responde, marca como lida nem muda presença. Pareia uma vez pelo QR do cartão nas Configurações (só o dono o vê); se o celular a desliga, o dono recebe uma tarefa com lembrete para parear de novo. Não é o Hermes, que tem a conexão dele (ADR 0038).
_Avoid_: bot do WhatsApp, integração do WhatsApp

### Agenda

**Tarefa**:
Algo que uma pessoa ou um agente faz ou vai fazer. É a única entidade de ação. Pode ter o status acompanhado ou servir só de referência na agenda. A tela Tarefas lista as tarefas acompanhadas por status.
_Avoid_: evento, item, atividade

**Tarefa de referência**:
Tarefa sem status, que só marca um horário na agenda. Continua editável e pode passar a ter o status acompanhado a qualquer momento.
_Avoid_: tarefa stateless, agendado, tarefa azul

**Tarefa longa**:
Tarefa de pessoa, sempre com status, que fica fora da agenda e dura mais que um bloco da agenda. Pode ter início real e prazo, mas nenhuma data a coloca na agenda. O trabalho nela aparece na agenda como subtarefas com horário. Não se repete e não vira perdida: com o prazo vencido, fica atrasada. Toda tarefa que duraria mais de 31 dias é uma tarefa longa.
_Avoid_: projeto, épico, registro longo, tarefa sem data

**Agenda**:
A grade de horários. Mostra as tarefas de pessoa e de agente que têm início e não são longas, juntas ou cada executor em separado. Passos e conteúdo guardado não aparecem nela.
_Avoid_: calendário, timeline, linha do tempo

**Fim planejado**:
Quando a tarefa deve terminar: o fim do bloco na agenda ou, numa tarefa longa, o prazo. É diferente da conclusão, que é o momento em que a tarefa de fato terminou.
_Avoid_: fim, data final, término

**Executor**:
Quem realiza a tarefa: uma pessoa ou um agente. Cada um tem o seu próprio conjunto de status, e uma tarefa de agente sempre tem status.
_Avoid_: bot, responsável, dono

**Artefato**:
Objeto que guarda conteúdo e não é um fluxo: não tem status, horário nem executor. É editável. Quem registra que ele foi criado, alterado ou usado é uma tarefa. Quando uma IA escreve o conteúdo no nascimento, ele guarda o provedor e o modelo dela; editar não os muda. Substitui a nota. Na tela ele tem o mesmo nome: **artefato** (a lista “Artefatos”, “Novo artefato”), como no código, nos contratos, na API e no banco (`artifact`). Entre 2026-11 e a volta a este nome a tela dizia “documento”.
_Avoid_: nota (como entidade; fica só como rótulo de tela do artefato de texto), anexo, documento

**Notícias**, **Resumo de e-mail**, **Transcrição**:
Quatro tipos de artefato com o mesmo dado da nota: um texto em markdown. Notícias (`news`) é um apanhado de notícias; Resumo de e-mail (`email_summary`) é o resumo de uma caixa de e-mail; Resumo de WhatsApp (`whatsapp_summary`) é o resumo das conversas do WhatsApp, cada uma com o link para abrir o chat; Transcrição (`youtube_transcript`) é o texto de um vídeo do YouTube. Quem escreve Notícias, Resumo de e-mail e Resumo de WhatsApp é o agente; a Transcrição é o documento do pedido de transcrição, que já nasce com esse tipo, ainda na fila. A pessoa os lê e edita como nota. Junto com a nota, são os **tipos de texto livre**.
_Avoid_: nota de notícias, nota de e-mail (são tipos próprios, não notas com tag)

**Fichas**:
O jeito como o detalhe mostra Notícias, Resumo de e-mail e Transcrição, quando o texto tem títulos: os números no topo e um cartão por item (o remetente, o prazo, as fontes e as ações de cada um), em vez do texto corrido. São uma leitura do markdown, que continua sendo o único dado; o formato está em `docs/summary-cards.md`.
_Avoid_: cards, resumo estruturado (nada novo é guardado)

**Treino do relógio**:
Três tipos de artefato, um por sessão que o relógio registrou: Caminhada ou corrida (`walking_running`, na rua), Esteira (`treadmill`) e Treino livre (`free_training`, só frequência cardíaca). Quem escreve é o Hermes, pelo `save_workout`, junto de uma tarefa de treino no projeto Saúde; no app são só leitura. Não é o **Treino** (`training`), que é o treino montado na tarefa com os exercícios do catálogo (`workout`).
_Avoid_: exercício (é o do catálogo), atividade

**Seção de tipo**:
Cada divisão da lista de Artefatos: uma por tipo presente, na ordem fixa dos tipos (o tipo que o app não conhece vai para o fim, uma seção cada). O cabeçalho é o nome do tipo em mono com a contagem e não abre nem fecha; seção vazia não é desenhada. Dentro dela fica a ordem da API, o mais recente primeiro. Substitui as gavetas que a lista de Artefatos tinha.
_Avoid_: gaveta (na lista de Artefatos), grupo, categoria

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
Tarefa executada por um agente a partir de algo que o usuário pediu no chat ou por voz, ainda sem classificação. Na tela, o tipo aparece escrito como `request`.
_Avoid_: prompt, comando, tarefa do agente

**Conteúdo guardado**:
Tarefa de agente que registra o que o botão da extensão ou o botão "Adicionar vídeo" guardou, em vez de um pedido de conversa. Tem dois tipos: `save_content`, a página de texto guardada (nasce e termina `completed`), e `save_content_with_transcription`, o vídeo do YouTube guardado para transcrever (nasce no status `awaiting_transcription`, à espera do serviço local). Aparece na lista de pedidos e na lista de tarefas, nunca na agenda (ADR 0021), e nunca tem situação (ADR 0023): terminada, cai em Finalizadas; esperando a transcrição ou rodando, aparece na gaveta de execução.
_Avoid_: pedido de página, favorito, clipe

**Lease de transcrição**:
A reserva por tempo limitado (5 minutos) que o serviço local faz de um pedido de transcrição. Ele a renova enquanto trabalha, mandando a etapa e a porcentagem; se vence (o computador desligou), o pedido volta para a fila. A entrega, com o resultado ou com a falha, a encerra: o resultado leva o pedido a `running` (formatação com o Haiku) e a falha o leva a `failed`, com um código fechado (`too_large`, `private`, `unavailable`, `no_audio`, `failed`) que o documento mostra por extenso.
_Avoid_: trava, lock, reserva do job

**Serviço local de transcrição**:
App (`apps/transcriber`) que roda no computador de casa como serviço do usuário no systemd e sobe no login. Busca os pedidos de transcrição na API, um por vez, com a chave de dispositivo; baixa o áudio, usa a legenda feita por alguém ou transcreve com o Whisper, separa os falantes, recolhe os momentos mais assistidos e os 50 comentários mais recentes, e entrega. Não abre porta nenhuma e nunca guarda a chave da Anthropic: quem chama o Haiku é a API. No código e nas rotas ele aparece como `transcription-worker` (`/api/transcription-worker/*`, permissão `transcription:work`).
_Avoid_: transcritor, daemon

**Leitura diária**:
Tarefa de pessoa, uma por dia, em que as páginas, os vídeos e o resumo do WhatsApp guardados no dia se juntam, cada um como um documento de texto. Nasce a fazer, às 18h do dia, quando ainda não existe, e toda gravação nela a devolve para a fazer, mesmo que já estivesse concluída. O conteúdo só entra por uma porta (`DailyReadingGate`), que reconhece a mesma página pelo endereço canônico da linha da fonte e mantém um resumo do WhatsApp por dia. O dia é o do pedido, no fuso das tarefas.
_Avoid_: leitura do dia, inbox, clipping

**Pedido de pesquisa**:
Pedido para o agente descobrir algo que o usuário ainda não sabe: pesquisa de conceitos e de tudo o que for novo.
_Avoid_: busca, consulta

**Pedido de esclarecimento**:
Pedido em que o agente faz perguntas ao usuário até esclarecer todos os pontos de uma decisão.
_Avoid_: entrevista, consulta, dúvida

**Pedido de construção**:
Pedido para o agente produzir um artefato.
_Avoid_: geração, criação

**Pedido de revisão**:
Pedido para o agente revisar algo que já foi produzido.
_Avoid_: checagem, auditoria

**Tarefa agendada**:
Tarefa de agente do tipo `cron` que guarda um nome, uma instrução para a IA (a descrição), um projeto e um agendamento (uma única vez, uma repetição ou uma expressão cron, sempre num fuso). Não é executada ela mesma: nos horários marcados a API faz nascer dela uma **Execução agendada** (uma só para os horários perdidos com o servidor desligado, e nunca duas abertas ao mesmo tempo). A execução que falha ou é interrompida sem ter feito nada é tentada de novo, até 4 tentativas ao todo, com 5 minutos entre elas. Aparece na lista de tarefas, em Contínuas enquanto vale, e no projeto; nunca na agenda nem na lista de pedidos, e não tem situação. O status dela diz onde o agendamento está: aguardando a primeira execução (`preparing`), aguardando a próxima (`queued`) ou em execução (`running`). A de uma única vez termina em `completed` ou `failed` e vai para Finalizadas (ADR 0036).
_Avoid_: cron (como nome do conceito), automação, rotina do agente

**Execução agendada**:
Tarefa de agente do tipo `cron_run`: uma vez em que a **Tarefa agendada** rodou, ou cada nova tentativa dessa vez. É subtarefa dela, com o seu próprio status, o que a IA respondeu e o que ela criou ou alterou. Não aparece em listagem nenhuma (agenda, lista de tarefas, projeto, lista de pedidos), só dentro da tarefa agendada; não tem situação e não entra na gaveta de execução (ADR 0036).
_Avoid_: cron, rodada, job (que é o item da fila)

**Passo**:
Tarefa de agente em que um pedido se desdobra, executada por um agente interno. Liga-se ao pedido pela relação de passo e não aparece na lista de pedidos do usuário nem na agenda.
_Avoid_: etapa, step do processo, processo

**Gaveta de execução**:
Gaveta presa acima da barra de navegação, em Tarefas, Agenda e Artefatos, que mostra o que os agentes estão fazendo agora: as tarefas de agente em andamento (`preparing`, `queued`, `starting`, `running`) que não são passo, tarefa agendada nem execução agendada, da mais recente para a mais antiga. Tem três alturas (uma linha, três linhas e todas) e não existe quando nada está em andamento.
_Avoid_: gaveta (sozinha), barra de progresso, fila de execução

**Gaveta da lista**:
Cada uma das quatro divisões da lista de tarefas, pela ação que a tarefa pede: **Para agora**, **Contínuas**, **Para depois** e **Finalizadas**. O cabeçalho é o divisor em mono com a contagem e abre e fecha a gaveta (Para agora e Contínuas começam abertas); gaveta vazia não é desenhada. Pedido de agente em andamento não está em nenhuma: mora só na gaveta de execução. A tarefa de agente que terminou cai pela situação (Para revisar: Para agora; Guardada: Para depois; Revisada: Finalizadas), a tarefa agendada e a tarefa longa de pessoa em Contínuas; a tarefa agendada de uma única vez que terminou, em Finalizadas. A execução agendada não está em nenhuma.
_Avoid_: gaveta (sozinha, que também nomeia a gaveta de subtarefas e a de execução), grupo, categoria, seção (que é a divisão da lista de Artefatos)

**Sessão**:
O primeiro pedido e todos os pedidos que continuam a mesma conversa, ligados pela relação `follow_up`. Não é uma entidade, e só existe nos pedidos antigos do chat, que ficam como estão (só de leitura): a conversa nova é uma tarefa de chat (ADR 0026).
_Avoid_: conversa (como entidade), thread, chat

**Tarefa de deploy**:
Tarefa de agente do tipo `deploy` que acompanha uma execução do pipeline local de deploy (o que roda no computador de casa antes de implantar a `origin/main`). O pipeline a cria e a atualiza, com uma chave de dispositivo só de relato, mandando o estado inteiro da execução; o nome é "Deploy braid DD/MM/YYYY HH:MM:SS" (o início da execução em `America/Sao_Paulo`, fixo depois). Não aparece na agenda nem na lista de pedidos, não tem situação (não pede revisão) e usa só os status `running`, `completed` (no ar), `failed` e `interrupted`: rodando fica na gaveta de execução, terminada cai em Finalizadas. Duas execuções do mesmo commit são duas tarefas.
_Avoid_: pedido de deploy, tarefa do pipeline, release

**Sessão do Claude Code**:
Uma conversa do Claude Code desta máquina, identificada pelo id que o próprio Claude Code dá (o nome do arquivo do histórico), com pasta (um repositório ou uma worktree), branch e histórico em disco, na pasta de dados do Claude Code (`$CLAUDE_CONFIG_DIR`, senão `~/.claude`). É o motor de um **Chat local** (uma por conversa), e é o id dela que identifica o chat local na API (ADR 0032): o registro oficial da conversa é o da API, e o desktop não lista sessões, nem as feitas por fora do Candeia (no terminal ou no app do Claude). Do que o Claude Code guarda em disco, o app desktop lê, sem nunca escrever, só a sessão de um chat local pelo id (se o histórico ainda está nesta máquina, para retomá-la, e se um processo `claude` vivo a tem aberta em outro programa, caso em que ela é só acompanhada) e as pastas onde o Claude Code trabalhou há pouco, oferecidas na hora de ligar um projeto a uma pasta. Não existe na API nem no web ou no Android. Não é a **Sessão** (a conversa de pedidos do chat antigo) nem a **Tarefa de chat** (a conversa com o assistente, o Hermes ou o modo modelo do Candeia, que mora na API).
_Avoid_: sessão (sozinha), conversa do Claude, chat do Claude, tarefa do Claude

**Chat local**:
Tarefa de chat (ADR 0026) de rota `local`: a conversa com o Claude Code **desta máquina**, que o `claude` roda numa pasta, e que a API **não executa** (sem job, worker nem fila). O desktop a relata à API, no estilo do relato de deploy: um *upsert* pela identidade da conversa (o id da **Sessão do Claude Code**), autenticado pela sessão do usuário, que cria a tarefa na primeira chamada e acrescenta turnos nas seguintes (mensagem, resposta de texto, rastro resumido, status, modelo, esforço e uso, sem segredos conhecidos). A rota é a do primeiro turno e vale para a conversa inteira, como nas outras; o status do turno segue a tabela da ADR 0023 (um relato atrasado não reabre turno final) e um turno aberto sem sinal de vida por 5 minutos vira `interrupted` pela API. Só o desktop de origem continua a conversa (reabrindo a mesma sessão do Claude); o web e o Android a leem e organizam, com o campo de mensagem desligado. Não é o Hermes nem o modo modelo (que continua tendo o provedor Claude, na VPS, só no web e no Android) nem a rota por passos.
_Avoid_: chat do Claude, chat da VPS, sessão (sozinha), tarefa do Claude

**Ligação com a pasta**:
O vínculo, **neste computador**, entre um **Projeto** e uma pasta. Mora só na configuração local do app desktop, por servidor, usuário e projeto, e nunca na API (o caminho é desta máquina; outro computador tem a sua própria pasta, ou nenhuma). Um projeto tem no máximo uma pasta por computador; liga-se, troca-se e desliga-se pelo painel do projeto e pelo novo chat. Só um projeto com ligação abre um **Chat local**; sem ela, o chat usa o assistente, o Hermes ou o modo modelo.
_Avoid_: pasta (como sinônimo de Projeto), workspace, repositório, vínculo com repositório

**Cartão do Claude**:
O que o Claude Code pede à pessoa no meio de um Turno de uma **Sessão do Claude Code**, desenhado no próprio Turno do app desktop: de **permissão** (a ferramenta e o que ela vai fazer, com "Permitir uma vez", "Permitir sempre nesta sessão" e "Negar"), de **pergunta** de múltipla escolha (botões) ou do **plano** do modo plano (aprovar ou continuar planejando). A resposta volta pelo canal de controle do processo `claude`; "sempre" vale só para a sessão (uma regra, nunca o modo da sessão nem um arquivo do repositório), e o modo que ignora todas as permissões não é oferecido. O **modo de permissão** da sessão (padrão, aceitar edições, plano) é escolhido num chip do compositor e vale para a sessão inteira. Só existe no app desktop.
_Avoid_: diálogo de permissão, popup, confirmação

**Sessão de deploy**:
Um dos grupos do pipeline (Preparação, Verificações, Unit e build, Integração, e2e, Publicação e deploy) dentro de uma tarefa de deploy; agrupa **etapas de deploy** que rodam juntas. Não é a **Sessão** (a conversa de pedidos do chat antigo).
_Avoid_: sessão (sozinha), fase, grupo

**Etapa de deploy**:
O que o pipeline roda dentro de uma sessão de deploy, com estado (na fila, executando, feito, falhou, interrompida, aviso, pulada), tempos e um log. A etapa leve (APK, extensão) que falha vira aviso e não derruba o deploy. Não é o **Passo** (tarefa de agente interna de um pedido).
_Avoid_: passo, step, job

**Tarefa de chat**:
Tarefa de agente do tipo `chat` que é uma conversa inteira, com o assistente da agenda, com o Hermes (`/hermes`), com o modo modelo (`/modelo`, `/claude`, `/openai`, `/openrouter`) ou, só no desktop, com o Claude Code da máquina (**Chat local**, rota `local`, ADR 0032): nasce com a primeira mensagem (status `preparing`, título por código da primeira mensagem, sem saudação nem comando, que o modelo troca por um curto e descritivo depois do primeiro turno que deu certo, se a pessoa não deu outro nome) e cada mensagem seguinte da mesma conversa acrescenta a ela um turno. O status dela é o do último turno: uma mensagem nova a põe de volta no começo, e o fim do turno a fecha em `completed`, `failed`, `cancelled` ou `interrupted`. O id dela é o id da conversa (o `sessionId` que o chat manda, e a sessão do Hermes). A rota (assistente, Hermes ou modelo) é a do primeiro turno e vale para a conversa inteira, assim como, no modo modelo, o provedor, o modelo e o esforço dele; uma mensagem de outra rota abre outra conversa. Na lista e na gaveta de execução é uma linha de agente com o código `chat`; numa conversa com o Hermes a linha leva a marca do OpenRouter (por onde o Hermes roda) e o robô do Hermes ao lado dela. A conversa nasce no projeto `diario` e só passa a outro quando a pessoa pede no chat ("coloque esta conversa no projeto Casa"): o agente chama a ferramenta `set_conversation_project` e responde qual projeto ficou, ou que não achou e quais existem. A conversa tem a opção **Pular revisão**, que nasce ligada: cada turno que termina deixa a situação Revisada e a conversa vai para Finalizadas; desligada (a chave nas Informações do detalhe, ou a pessoa pedindo no chat "manda esta conversa para revisão", quando o agente chama a ferramenta `send_conversation_to_review`), o turno que termina deixa Para revisar e a conversa fica em Para agora, e desligar já põe a situação em Para revisar. O `request` continua para o que não é conversa: a edição por IA do detalhe, a voz e o pedido de uma tarefa de agente.
_Avoid_: conversa (como tabela), sessão (a de hoje), thread

**Turno**:
Uma mensagem da pessoa numa tarefa de chat e tudo o que o agente fez com ela até o fim: pensamentos, ferramentas, passos e resposta. O id dele é o `clientMessageId` da mensagem (ou, sem ele, um id gerado) e é o `turnId` que cada entrada do turno e cada passo dele levam em `data`. Um turno só termina uma vez (a entrada `result` com `type: "turn"` guarda o status, a rota, o modelo que valia e o que o despacho escolheu; cada turno diz quem o respondeu, o provedor e, quando se sabe, o modelo, e uma conversa pode ter vários); numa conversa só um turno anda por vez, e os que chegam enquanto ele anda esperam, em ordem, e começam quando ele termina. Conversas diferentes andam juntas.
_Avoid_: mensagem (a mensagem é só o texto da pessoa), troca, rodada

**Entrada**:
Registro acrescentado a uma tarefa e nunca alterado: mensagem, pensamento, trace, resultado ou insumo de um passo. O texto do usuário só aparece em mensagens, pensamentos e insumos.
_Avoid_: log, histórico, trace (como termo geral)

**Projeto**:
Onde uma tarefa, de pessoa ou de agente, ou um artefato fica guardado. Toda tarefa e todo artefato com dono pertencem a um projeto (o artefato global não tem); sem escolha, ficam no projeto `diario`, que cada usuário tem desde a primeira necessidade e que não se renomeia nem se apaga. O nome tem de 1 a 60 caracteres, sem os espaços das pontas, e é único por usuário sem distinguir maiúsculas. Na tela o projeto é a sua **Marca do projeto**, seguida do nome. O artefato sem escolha que nasce numa tarefa fica no projeto dela; ligar um artefato que já existe a uma tarefa, ou mudar a tarefa de projeto, não o move. Ao criar tarefa ou artefato, a pessoa escolhe um projeto ou cria um novo, no formulário ou dizendo o nome no chat (um nome que não existe vira projeto novo, ADR 0028). A ocorrência de uma tarefa recorrente fica no projeto da série. Trocar o projeto de uma ocorrência muda só ela (destaca-se da série); a série leva o projeto da tarefa com que nasceu. O projeto tem também uma descrição (até 2000 caracteres, vazia enquanto a pessoa não escreve; o `diario` também pode ter) e a tela de detalhes, com a descrição, que se escreve ali, e as tarefas e os artefatos dele, 10 de cada por vez, do mexido mais recentemente para o mais antigo (sem os passos; uma série aparece uma vez só). Só se chega a ela pela linha "Projeto" dos detalhes de uma tarefa ou de um artefato; o visitante do link da agenda não a abre.
_Avoid_: pasta, espaço, workspace, repositório, tarefa longa (como sinônimo)

**Marca do projeto**:
O glifo (um desenho em traço, sem caixa nem borda) mais a cor de um **Projeto**. O **catálogo** é o conjunto de glifos, categorias e cores oferecidos; o backend é o dono dele e ele muda só por migration (ADR 0034). A **marca em uso** é a que o projeto tem agora, escolhida pela pessoa ou automática: a automática vem do nome, e o `diario` nasce na onda, em cor neutra. O servidor a resolve ao criar o projeto, e de novo quando a pessoa volta ao automático, e a grava; web, Android e desktop só desenham o que ele manda. Não é a **Marca** do produto.
_Avoid_: ícone do projeto, avatar, iniciais, logo

**Situação**:
O que o usuário decidiu de um pedido de agente que terminou: **Para revisar** (`to_review`), **Revisada** (`reviewed`) ou **Guardada** (`bookmarked`). Só tem situação o pedido de agente (nem passo, nem tarefa agendada, nem execução agendada) num status final. O pedido nasce Para revisar quando termina, de qualquer jeito que termine (a conversa de chat, com Revisada ligada, que é o padrão, nasce Revisada; com Guardada ligada, nasce Guardada, até o turno que falha: os dois ícones embaixo da última resposta do chat escolhem, e um exclui o outro); o usuário muda a situação, de qualquer uma para qualquer uma, pelo glifo da esquerda da linha e pelo cabeçalho do detalhe. Não é o status: o status diz como a execução terminou e a situação diz o que o usuário fez com o resultado.
_Avoid_: modo, estado de revisão, leitura, arquivada

**Subtarefa**:
Tarefa que é parte de outra, a tarefa principal. Cada tarefa tem no máximo uma principal e pode ter várias subtarefas; as duas podem ser de pessoa ou de agente. A ligação é informativa: não segura nada em espera, não muda status e não revisa nenhuma das duas. A exceção é a execução agendada, subtarefa da tarefa agendada: quando ela começa e quando termina, o status da principal muda.
_Avoid_: sequência, filha, etapa, passo, bloqueio, dependência

**Tarefa principal**:
A tarefa de que uma subtarefa é parte.
_Avoid_: tarefa pai, tarefa mãe, antecessora, projeto (como nome da relação)

### Acesso

**Chave de dispositivo**:
Credencial de vida longa e revogável que um serviço fora da VPS (o serviço local de transcrição) usa no lugar de uma sessão. Emitida para um usuário, tem uma única permissão (trabalhar em transcrições) e só vale nas três operações desse serviço; nenhuma outra rota a aceita. Emitida e revogada por comando, sem tela. O banco guarda só o hash.
_Avoid_: token de serviço, API key, sessão do serviço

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
