---
status: accepted
date: 2026-12-24
---

# Os modelos locais rodam na máquina da pessoa, pelo `llama-server`, e o servidor não os usa

> Substituída em parte pela [ADR 0107](./0107-o-modelo-do-computador-e-um-provedor-do-agente.md): a conversa pura saiu. O modelo do computador é um provedor do agente, com ferramentas e skills, e o contexto
> passou a 32 mil tokens. Valem o `llama-server`, o download, a instalação, a segurança da porta e o ciclo de vida.

Spec #524, tickets #530 e #531. Estende a [ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md) (o chat com um programa da máquina,
relatado pelo desktop), a [ADR 0072](./0072-chave-no-servidor-assinatura-e-agentes-da-maquina.md) (os agentes instalados na máquina) e
a [ADR 0089](./0089-opencode-da-maquina-pelo-acp-e-permissao-que-o-app-nunca-concede.md) (a interface comum de cliente), na mesma
porta do OpenCode. Emendada pela [ADR 0093](./0093-turno-do-modelo-local-pedido-pelo-web-por-ordens-ao-computador.md): o web escolhe o modelo e pede o turno por ordens, o catálogo é o JSON de contratos e o relato leva `machineId`.
Emendada também pela [ADR 0100](./0100-modelos-sugeridos-busca-no-ollama-e-exclusao-de-longe.md): além do catálogo, baixam-se modelos do Ollama, e o web também exclui.
Usa o relato dos computadores da [ADR 0090](./0090-computadores-da-pessoa-relatados-pelo-app.md) sem acrescentar nada
a ele.

## Contexto

A pessoa pode ter, na própria máquina, um modelo de linguagem de código aberto que roda sem rede e sem chave (arquivos `.gguf` de 2,5 a
12 GB). Quem roda esse arquivo é o `llama-server` do llama.cpp, um programa HTTP local. O servidor da Candeia (a VPS) não tem placa
gráfica, a memória é de todos e o arquivo pesa gigabytes: rodar o modelo lá é caro e não é o que a pessoa quer quando escolhe "no meu
computador". Também seria um modelo fixo no TypeScript, que `test/arquitetura/modelo-fixo` proíbe.

## Decisão

1. **Onde roda e por que o servidor não os usa.** O app `candeia` roda o `llama-server` na máquina da pessoa; a API e o worker nunca
   carregam, baixam nem listam esses modelos. A conversa é um **chat local** (ADR 0032): `program: "local-model"`, `model` = o nome do
   catálogo ("Bonsai 2 9B") **em todo turno** (o contrato já exigia isso; nada mudou em contratos, API, domínio, web, Android nem
   migrações), relatada pelo mesmo `PUT /api/requests/local/{sessionId}`. O web e o Android a leem com o nome do modelo, como já
   faziam. **Conversa pura**: sem ferramenta, pasta, arquivo nem imagem; o `reportedAsAgent` da linha em `AgentPrograms` é falso, então
   o relato do computador (`MachineReporter`, ADR 0090) nunca diz `local-model` (o contrato só aceita claude, opencode e codex ali). Os
   modelos que a máquina tem (e os do catálogo que ela ainda não baixou) são o relato da #532, no contrato do ADR 0090, "Os modelos do computador".
   **Emenda (2026-12-28).** Todo pedido começa por uma instrução curta do app (`LocalModelSession::instructions`): o nome do modelo, que
   ele roda no computador da pessoa pelo Candeia, que a conversa também fica guardada na conta dela e o que ele não faz ali. Sem ela, o
   modelo respondia pelo treino (o Bonsai, que vem do Qwen, dizia rodar na nuvem da Alibaba). Ela conta no contexto e nunca é cortada.
2. **Catálogo em C++** (`src/localmodels.*`), um lugar só: id, nome, empresa, repositório e **revisão fixada** no Hugging Face,
   arquivo, tamanho, sha256, licença, build mínimo e contexto. Ordem: Bonsai 2 9B, Gemma 4 E4B, Qwen3.5-9B, gpt-oss-20b. Todo valor foi
   lido em 2026-12-24 na página oficial (a API do repositório com `?blobs=true` e o cartão do modelo); o que não se leu lá ficou fora (o
   Qwen não tem GGUF do 9B na conta oficial: o arquivo é a quantização da Unsloth, dito no catálogo). O contexto (`-c 16384`) é escolha
   do app, não o máximo do modelo, que esgotaria a memória.
   **Emenda (2026-12-27).** O catálogo (hoje `local-models.json`, ADR 0093) passou a 24 entradas, o teto de `MAX_MACHINE_MODELS`: os
   cinco de antes, na mesma ordem, e depois os modelos de conversa em texto mais baixados da biblioteca do Ollama que um computador
   pessoal roda (Gemma, Qwen, DeepSeek-R1, Llama, Mistral, Phi, Granite, GLM). O Ollama serve só de lista: o arquivo continua vindo
   do Hugging Face, numa revisão fixada, e baixável sem conta; quando a empresa não publica um `.gguf` aberto, vale o de quem o
   publicou (`publisher`). Ficaram fora os de embedding, os só de nuvem, os de visão ou áudio, os grandes demais e o que foi treinado
   com contexto menor que o de 16 mil do app. Llama e Gemma 3 têm licença própria (`LicenseRef-*`). Nenhum deles foi rodado aqui.
3. **"Já baixado"** é o arquivo do catálogo, inteiro (tamanho exato) e com a marca `<arquivo>.verified` (uma linha `sha256 tamanho` da
   entrada do catálogo), em `$XDG_DATA_HOME/candeia/models/<id>/` (pasta do app, sem link simbólico). O app nunca calcula o hash de
   gigabytes ao abrir; quem confere o sha256 e grava a marca é o download da #531 (`ModelLibrary`, decisões 12 a 18). Entrada de catálogo nova
   invalida a marca antiga.
4. **O programa.** `llama-server` do `PATH` (o da pessoa vale primeiro, se serve), ou, **se a máquina não tem um que sirva, o pacote
   oficial que o app mesmo instala com o ok da pessoa** (decisão 13); `CANDEIA_LLAMA_SERVER` aponta um só e fecha a lista (testes). Build mínimo **11556** (a versão que o
   cartão do Bonsai 2 pede para o formato Q2_0; os outros cartões não dizem nenhum, então vale esse piso para todos); lida de
   `--version`, que na b13368 escreve `version: 1.2.0-dev (build 13368, commit ...)` no stderr. Argumentos: `-m <arquivo> --host
   127.0.0.1 --port <livre> -c 16384 -np 1 --no-webui --jinja`. `-np 1` porque o padrão divide o contexto entre vagas.
5. **Segurança da porta e do ambiente.** Só em 127.0.0.1; **chave aleatória (32 bytes) por início, no ambiente (`LLAMA_API_KEY`), nunca
   nos argumentos** (a lista de processos não a mostra); sem interface web; o app não usa proxy para falar com ele. O ambiente do
   programa é uma **lista de permitidos** (`PATH`, `HOME`, `USER`, `LANG`, `TZ`, `TMPDIR`, `LC_*`, `XDG_*` menos `XDG_RUNTIME_DIR` e as
   famílias de placa gráfica `CUDA_`, `HIP_`, `GGML_`, `MESA_` e afins): nenhum `LLAMA_ARG_*` (mudaria o endereço, a chave ou a
   interface web) e nenhuma credencial do shell chega a ele.
6. **Ciclo de vida.** Um processo por vez; sessões pegam e devolvem uma concessão (`acquire`/`release`) enquanto um turno roda; outro
   modelo espera a concessão acabar e o primeiro sai. Sem uso por **10 minutos** ele é encerrado, e a próxima mensagem o abre de novo
   sozinha. Abrir não leva mais que 10 minutos. Ao fechar o app ele morre; se o app morrer sem aviso, o kernel o mata
   (`PR_SET_PDEATHSIG`, com a checagem do pai). Conversa aberta e sem mensagem não segura memória: o programa só sobe na primeira
   mensagem.
7. **Histórico guardado na máquina, em pasta privada**: `$XDG_DATA_HOME/candeia/local-chats/<id>.json` (pasta 0700, arquivo 0600, via
   `privatefiles`), gravado antes de o modelo responder (a pergunta não se perde) e de novo ao fim. Em texto puro: é a conversa da
   pessoa na máquina dela, e o que o servidor recebe já é o texto do turno (ADR 0032). Reabrir pela lista retoma com esse histórico;
   sem ele (outra máquina) a conversa só se lê (e o web só a continua na máquina que o tem: ADR 0093).
8. **O que não cabe no contexto.** Usa o tokenizador do próprio servidor: `/apply-template` escreve o prompt e `/tokenize` o conta. O
   orçamento é o contexto menos `max(256, contexto/4)` (a reserva da resposta) menos 64 (margem do molde). Corta-se do início, de
   par em par (pergunta e resposta), por busca binária, e a resposta diz quantas mensagens antigas ficaram fora. **A pergunta atual
   nunca some**: se nem ela sozinha cabe, o turno falha com o erro `context`, a pergunta continua na tela. Abaixo do orçamento só em
   bytes (nenhum token é menor que um byte) o servidor nem é consultado.
9. **Esforço só se o modelo aceitar**: os níveis vêm de `/props` (`chat_template_caps.reasoning_effort_levels`); vazio, o app não
   oferece nem manda o campo.
10. **Falhas com mensagem própria**: `missing` (sem `llama-server`), `version` (build abaixo do piso, com o número), `modelFile`
    (arquivo sumiu ou incompleto), `memory` (sem memória: `std::bad_alloc`, "out of memory", falha de alocação, ou o kernel matou), `process`
    (parou no meio ou nunca ouviu) e `context`. Enquanto carrega, a tela diz "Abrindo o modelo…". Os dois primeiros aparecem antes de
    qualquer mensagem, no campo; os demais no turno, com "Tentar de novo".
11. **Onde a pessoa escolhe o modelo.** No diálogo do novo chat (o mesmo da linha "Programa"): com projeto **sem pasta** a linha tem
    "Assistente" (o servidor, o que sempre foi, e o que vale se nenhum modelo está baixado) e "Modelo neste computador"; com projeto com
    pasta, "Modelo neste computador" entra ao lado do Claude Code e do OpenCode. Escolhido o programa, aparece a linha "Modelo" com os
    baixados (nome e empresa). A escolha fica por projeto (`agent/lastProgram/<projeto>` e `agent/lastModel/<projeto>`). Depois de
    aberto, o botão de modelo do compositor troca para outro baixado, valendo na mensagem seguinte; o esforço usa o botão de esforço.
    O programa só é oferecido com pelo menos um modelo baixado.
12. **Baixar, conferir e apagar (#531).** Um objeto só, `ModelLibrary`, faz tudo isso e é o que a #532 usa: a tela do app e o pedido que
    vem do web passam pelo mesmo `download(id)`, que responde `Accepted`, `AlreadyReady`, `DoesNotFit`, `NoSpace`, `NeedsProgram` ou
    `Unknown` **antes de escrever qualquer byte**. Cada modelo diz tamanho, se cabe (`good` "roda bem", `slow` "fica lento", `no` "não cabe")
    e o estado (`notDownloaded`, `partial`, `queued`, `downloading`, `verifying`, `ready`, `failed`). Um download por vez, os demais
    esperam na ordem do pedido (o disco e a linha são de todos). O que **não cabe** não baixa (a regra é a 14).
13. **O programa que o app instala.** Sem `llama-server` que sirva (nenhum no `PATH`, ou um abaixo do build 11556), o app **pergunta** e,
    com o ok, baixa o pacote **oficial e fixado** do llama.cpp: release **b13368**, `https://github.com/ggml-org/llama.cpp/releases/download/b13368/`,
    `llama-b13368-bin-ubuntu-x64.tar.gz` (24 501 903 bytes, sha256 `20bc773e...ba83`) ou, em computador com placa AMD ou NVIDIA e
    `libvulkan.so.1`, `llama-b13368-bin-ubuntu-vulkan-x64.tar.gz` (29 003 767 bytes, sha256 `cf380817...ddd5`); os dois valores foram lidos
    da API de releases do GitHub em 2026-12-24 e conferidos baixando. Só **x86_64**: os pacotes arm64 existem mas ninguém os rodou, então
    não são oferecidos (a tela diz "não há pacote oficial para este computador"). O sha256 é conferido **antes** de abrir; a extração é
    do próprio app (sem `tar` nem `gzip` do sistema): uma pasta de topo só, só pastas, arquivos e links, nada que saia da pasta
    (`..`, caminho absoluto, link para fora, link duro), tamanhos limitados, e a pasta pronta entra por **um `rename`** com uma marca
    (`<tag> <variante> <sha256>`). O RUNPATH do pacote é `$ORIGIN`, então as bibliotecas ficam na pasta do programa. Versão nova do app
    com outra release fixada instala o novo e **varre o antigo** (as duas variantes da release atual ficam: a placa ou o Vulkan podem mudar, e
    o que funciona não é jogado fora por outro que nem está instalado). **Um pedido que vem de outra máquina nunca instala o programa**: só
    responde `NeedsProgram`, lembra o modelo e a tela pergunta; quem instala é o botão "Baixar o programa", depois do ok.
14. **Quanto cabe.** Precisa = arquivo + contexto × 128 KiB + 512 MiB de buffer. Com placa (memória livre lida em
    `/sys/class/drm/*/device/mem_info_vram_*` ou do `llama-server --list-devices`): cabe e "roda bem" se precisa + 256 MiB ≤ livre. Senão,
    na memória do computador: precisa + 1 GiB ≤ disponível dá "fica lento" (e "roda bem" só se não há placa e o arquivo tem até 3 GiB,
    onde o processador dá conta); do contrário "não cabe". Sem nenhuma medida, "fica lento", nunca "não cabe". É uma regra de
    **aviso**, não de segurança, e vive em `modelfit.h` com os números.
15. **O download.** Só `https`, só do repositório e da revisão do catálogo; um redirecionamento só vale se for `https`; sem cabeçalho de
    identificação além de `Candeia`, sem cookie nem credencial, sem cache. O parcial é `<arquivo>.part` na pasta do modelo, aberto sem
    seguir link simbólico, e **retoma** com `Range` (um 200 recomeça do zero, um 416 ou `Content-Range` errado recomeça uma vez). Nunca
    grava além do tamanho do catálogo. Espaço livre é visto **antes** (descontando o parcial, mais uma reserva de 256 MiB) e **durante**
    (disco que enche tem mensagem própria e guarda o parcial). A conferência do sha256 roda **fora da tela principal** e, só se bater,
    o arquivo é renomeado e a marca gravada; hash ou tamanho errado apaga tudo e avisa. Parar apaga o parcial; queda de rede, não (retoma).
16. **Apagar.** Pede confirmação ("Apagar o X e liberar N GB?"), apaga a marca primeiro, depois o arquivo e o parcial, e a pasta. Com um
    turno respondendo com o modelo, **recusa** (`InUse`): a escolha foi recusar, não esperar nem cortar a resposta. Se o modelo só está
    carregado e ninguém o usa, o `llama-server` é encerrado antes do arquivo sair.
17. **Onde fica a tela.** Uma sobreposição "Modelos neste computador", aberta por um botão no rodapé da barra da esquerda (qualquer pessoa,
    com ou sem modelo) e por "Baixar um modelo" no diálogo do novo chat quando nenhum modelo está pronto. Pronto o modelo, ele aparece
    no diálogo do novo chat **sem reiniciar** (`ModelLibrary::readyChanged` → `ClaudeOpener::refreshModels`), e "Conversar" abre esse diálogo.
18. **Testes.** Catálogo trocável **só em teste** (`LocalModels::CatalogOverride` e `LocalModel::urlBase`, que o catálogo nunca preenche;
    o download continua recusando `http` que não seja o da própria máquina, e só o teste liga essa exceção na política), servidor de
    arquivos falso em 127.0.0.1 (`tests/fileserverfake.h`), pacote falso pequeno e `llama-server` falso. Nenhum teste da bateria baixa da internet.

## Limites conhecidos

O que foi provado, e com quê (b13368, release oficial só de CPU, em pasta descartável, com o modelo público `ggml-org/test-model-stories260K`,
1,1 MB; nenhum modelo do catálogo foi baixado):

- **Programa real, por sonda à mão** (curl e um pai em Python): o formato do `--version`, chave por ambiente (401 sem ela), escuta só em
  127.0.0.1, `/health` público (503 enquanto carrega), `/props`, `/tokenize`, `/apply-template`, o fluxo com uso no fim, o erro 400
  `exceed_context_size_error`, o cancelamento ao fechar a conexão, `std::bad_alloc` com contexto absurdo (saída 1), modelo ausente
  (saída 1) e a morte do filho com `PR_SET_PDEATHSIG`.
- **O `LlamaHost` do app contra o programa real, à mão** (`tests/llamareal_tests.cpp`, pulado na bateria): versão lida e aceita; o
  contexto de 512 lido de volta do `/props`, o que prova que `-np 1` não divide o contexto; 401 sem a chave; nenhuma chave nos argumentos
  do processo (`/proc/<pid>/cmdline`) e `LLAMA_ARG_HOST` fora do ambiente dele (`/proc/<pid>/environ`); `/tokenize`; fluxo com uso;
  a vaga livre (`/slots`) depois de fechar a conexão; parada pelo app; e o programa morrendo quando o app é morto com SIGKILL.
- **Só com o `llama-server` falso** (`tests/fixtures/fake-llama-server`, na bateria): o `LocalModelSession` (a leitura do fluxo, o corte
  do histórico por `/apply-template` e `/tokenize`, o esforço, o parar e retomar, a pasta privada do histórico), a tela inteira e as
  mensagens de cada erro, o ocioso e a troca de modelo do `LlamaHost`.
- **Não provado**: placas gráficas (CUDA, Vulkan, ROCm); outros textos de falta de memória além do `bad_alloc` (os demais padrões são as
  mensagens conhecidas dos backends); os quatro modelos do catálogo rodando; os níveis de esforço (o modelo pequeno devolve a lista
  vazia, então o caminho "só se o modelo aceita" só foi visto no falso); o `LocalModelSession` contra o programa real.

O que a #531 provou, e com quê (2026-12-24):

- **Com a internet de verdade, à mão** (`apps/desktop/tests/downloadreal_tests.cpp`, pulado na bateria; `CANDEIA_REAL_DOWNLOADS=1`, num
  container com rede, em pasta descartável, sem `llama-server` no `PATH`): o `ModelLibrary` com um modelo minúsculo público
  (`ggml-org/test-model-stories260K`, 1,1 MB, nunca um do catálogo) com 300 000 bytes já no disco: respondeu `NeedsProgram` e não baixou nada;
  com o ok baixou da GitHub o pacote oficial b13368 de CPU (sha256 fixado conferido), abriu, e o `LlamaHost` passou a usar o dele
  (`programSource() == "app"`, build 13368); retomou o modelo do Hugging Face por `Range` (o primeiro progresso foi 300 000, não zero), na
  revisão fixada, conferiu o sha256 e gravou a marca; o `llama-server` real carregou esse modelo e respondeu; apagar deixou a pasta sem nada.
  O CDN do Hugging Face responde 206 ao `Range` e o redirecionamento é para `https`.
- **Só com o falso** (a bateria): tudo o mais: queda de conexão, 200 no lugar de 206, 416, `Content-Range` errado, redirecionamento para
  `http`, disco cheio (`RLIMIT_FSIZE`), hash e tamanho errados, parcial e pasta que são link simbólico, a conferência de 160 MiB fora da
  tela, a fila, o espaço antes de começar, o pacote com `..`, link para fora, link duro, tamanho gigante, o pedido que não instala o
  programa, apagar com e sem turno em andamento, e a tela inteira na janela real.
- **Não provado**: o pacote Vulkan pelo código do app (foi baixado, conferido e aberto à mão com o `tar` do sistema, e o `llama-server` dele
  listou a placa com `--list-devices`, sem carregar modelo); qualquer pacote arm64 (não oferecido); os quatro modelos do catálogo baixados (2,5 a 12 GB); um disco que enche de verdade
  durante um download de verdade; uma queda de rede de verdade no meio de um download (a queda foi simulada com um parcial já no
  disco e com o servidor falso); a tela vista por olhos humanos (só medida: cada botão e texto cabe na sua linha, a linha cabe no cartão).

Outros limites:

- Se o pacote Vulkan foi instalado e não roda nesta máquina, o app **não volta sozinho** para o de CPU: a tela diz que o programa não roda
  aqui ("unusable") e a pessoa só sai disso com um `llama-server` próprio no `PATH`. Pedir o pacote de CPU a mais é trabalho de depois.
- Um `download(id)` que o `ModelLibrary` aceita nos instantes antes de olhar o programa pode virar "espera o ok da pessoa" (a #532 vê isso
  em `changed()` e `program().asking`).

- O histórico local não é cifrado e fica em texto puro (só com permissão privada). Apagar a tarefa no app não apaga esse arquivo.
- A conversa de um modelo só continua na máquina onde o histórico está; em outra ela se lê.
- Um modelo trocado no meio da conversa recebe o histórico em texto, sem o raciocínio do anterior.
- O `llama-server` da pessoa (do `PATH`) vale primeiro e o app nunca o altera. **Quando não há um que sirva, o app instala o pacote oficial
  fixado, com o ok da pessoa** (decisão 13): o app nunca baixa o programa por conta própria nem por pedido do web. Atualizar o
  programa pelo app é trocar a release fixada numa versão nova do app; o pacote instalado não se atualiza sozinho.
- **A marca de quem fez o modelo não aparece na linha da conversa** no web nem no Android: o contrato leva só o nome do modelo
  (`local.model`) e o TypeScript não nomeia modelo. Mostrá-la pede um campo novo no relato, na API, no web, no Android e nas fixtures. A empresa
  já está no catálogo (`companyId`, o mesmo id que o seletor do web usa para a marca), e a escolha do modelo no app a mostra; a #532 cuida
  das marcas no seletor, não das linhas das conversas.
- O nome interno `claude*` das abas e do diálogo (dívida de nome da ADR 0089) segue.

## Consequências

- A #531 baixa os arquivos do catálogo, confere o sha256, grava a marca e diz o "cabe na memória" (decisões 12 a 18). O app relata todo o
  catálogo (`ModelLibrary::models()`, traduzido por `src/machinemodels.cpp`) e cumpre os pedidos de baixar e parar que vêm do web, no contrato
  do ADR 0090 ("Os modelos do computador"); um pedido de longe nunca instala o programa. A #532 os mostra no web, com a marca da empresa no
  seletor; a #533 espelha no Android. A marca na linha da conversa não está em nenhum desses tickets.
- O programa novo da lista (Codex, #529) não muda nada aqui: a regra de `reportedAsAgent` e `needsFolder` está na linha.
- Um modelo novo no catálogo pede ler de novo a página oficial; uma release nova do llama.cpp pede ler de novo a lista de arquivos, o
  tamanho e o sha256 dela (o pacote fixado vive em `src/llamainstall.cpp`).
