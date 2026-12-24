---
status: accepted
date: 2026-12-24
---

# Os modelos locais rodam na máquina da pessoa, pelo `llama-server`, e o servidor não os usa

Spec #524, ticket #530. Estende a [ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md) (o chat com um programa da máquina,
relatado pelo desktop), a [ADR 0072](./0072-chave-no-servidor-assinatura-e-agentes-da-maquina.md) (os agentes instalados na máquina) e
a [ADR 0089](./0089-opencode-da-maquina-pelo-acp-e-permissao-que-o-app-nunca-concede.md) (a interface comum de cliente), na mesma
porta do OpenCode. Usa o relato dos computadores da [ADR 0090](./0090-computadores-da-pessoa-relatados-pelo-app.md) sem acrescentar nada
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
2. **Catálogo em C++** (`src/localmodels.*`), um lugar só: id, nome, empresa, repositório e **revisão fixada** no Hugging Face,
   arquivo, tamanho, sha256, licença, build mínimo e contexto. Ordem: Bonsai 2 9B, Gemma 4 E4B, Qwen3.5-9B, gpt-oss-20b. Todo valor foi
   lido em 2026-12-24 na página oficial (a API do repositório com `?blobs=true` e o cartão do modelo); o que não se leu lá ficou fora (o
   Qwen não tem GGUF do 9B na conta oficial: o arquivo é a quantização da Unsloth, dito no catálogo). O contexto (`-c 16384`) é escolha
   do app, não o máximo do modelo, que esgotaria a memória.
3. **"Já baixado"** é o arquivo do catálogo, inteiro (tamanho exato) e com a marca `<arquivo>.verified` (uma linha `sha256 tamanho` da
   entrada do catálogo), em `$XDG_DATA_HOME/candeia/models/<id>/` (pasta do app, sem link simbólico). O app nunca calcula o hash de
   gigabytes ao abrir; quem confere o sha256 e grava a marca é o download da #531. Entrada de catálogo nova invalida a marca antiga.
4. **O programa.** `llama-server` do `PATH`, ou o que `CANDEIA_LLAMA_SERVER` aponta (testes). Build mínimo **11556** (a versão que o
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
   sem ele (outra máquina) a conversa só se lê.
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

Outros limites:

- O histórico local não é cifrado e fica em texto puro (só com permissão privada). Apagar a tarefa no app não apaga esse arquivo.
- A conversa de um modelo só continua na máquina onde o histórico está; em outra ela se lê.
- Um modelo trocado no meio da conversa recebe o histórico em texto, sem o raciocínio do anterior.
- O `llama-server` vem da máquina (instalado pela pessoa): o app não instala nem atualiza nada.
- **A marca de quem fez o modelo não aparece na linha da conversa** no web nem no Android: o contrato leva só o nome do modelo
  (`local.model`) e o TypeScript não nomeia modelo. Mostrá-la pede um campo novo no relato, na API, no web, no Android e nas fixtures. A empresa
  já está no catálogo (`companyId`, o mesmo id que o seletor do web usa para a marca), e a escolha do modelo no app a mostra; a #532 cuida
  das marcas no seletor, não das linhas das conversas.
- O nome interno `claude*` das abas e do diálogo (dívida de nome da ADR 0089) segue.

## Consequências

- A #531 baixa os arquivos do catálogo, confere o sha256, grava a marca e acrescenta o "cabe na memória"; o app do computador relata todo o catálogo (os baixados, os que baixam e os para baixar, com a empresa, o tamanho e se cabe) e cumpre os
  pedidos de baixar e parar, no contrato do ADR 0090 ("Os modelos do computador"); a #532 os mostra no web, com a marca da empresa no seletor; a #533
  espelha no Android. A marca na linha da conversa não está em nenhum desses tickets.
- O programa novo da lista (Codex, #529) não muda nada aqui: a regra de `reportedAsAgent` e `needsFolder` está na linha.
- Atualizar o `llama-server` não pede nada ao app; um modelo novo no catálogo pede ler de novo a página oficial.
