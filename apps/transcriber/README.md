# Serviço local de transcrição

Roda no computador de casa, como serviço do usuário no systemd, e transcreve os vídeos do YouTube que a
Leitura diária pediu (spec #39). A VPS só guarda o pedido e chama o Claude Haiku; baixar o vídeo e transcrever
é aqui, onde há placa de vídeo e a internet de casa que o YouTube não bloqueia.

```text
API (VPS ou worktree desta máquina)                computador de casa (este app)
  pedido na fila ◄── POST /api/transcription-worker/next ──── busca, um por vez
                 ◄── POST …/lease (etapa + %) ───────────────  renova o lease enquanto trabalha
                 ◄── POST …/deliver (resultado ou falha) ────  entrega
  Haiku formata → documento na Leitura diária
```

Nenhuma porta é aberta na sua rede: o serviço só faz requisições para a VPS, com a chave de dispositivo
(`Authorization: Bearer bdk_…`), que só vale nessas três rotas e pode ser revogada.

## O que ele faz por pedido

1. Lê os metadados com o `yt-dlp`. Vídeo acima de **4 h** falha com `too_large`, antes de baixar.
2. Baixa só o áudio, com teto de **500 MB** (`too_large` se passar). Fica em cache pelo id do vídeo; um pedido de
   um vídeo que já está no cache não baixa de novo.
3. Texto: usa a **legenda feita por alguém** no idioma do vídeo, quando existe; senão, transcreve com o
   **whisper.cpp** (Vulkan, `large-v3-turbo` comprimido). A legenda automática do YouTube nunca é usada. Se o
   YouTube não informa o idioma do vídeo, o Whisper decide (não dá para saber se a legenda é do que se fala).
4. Separa os falantes pela voz com o **pyannote**, no processador, e casa cada fala com um falante pelo tempo
   (`Falante 1`, `Falante 2`, na ordem em que aparecem). Se a separação falha, tudo vai como `Falante 1` e o
   pedido segue.
5. Do gráfico de mais assistidos, descarta os 5% iniciais, junta trechos vizinhos com nota ≥ 0,6 e fica com até 3
   picos. Vídeo sem o gráfico simplesmente não tem a seção.
6. Lê os 50 comentários de primeiro nível mais recentes. Sem comentários (ou desligados, ou erro), segue sem eles.
7. Entrega à API. A falha sempre leva um código fechado (`too_large`, `private`, `unavailable`, `no_audio`,
   `failed`); a mensagem crua do `yt-dlp` só aparece no log.

Um pedido que o serviço pegou e não entregou (computador desligado, serviço parado, lease perdido) **volta para
a fila** quando o lease de 5 minutos vence. Entrega que falha por rede é repetida (5 s, 20 s, 60 s); sem
sucesso, o pedido volta à fila do mesmo jeito.

Ao subir, o serviço atualiza o `yt-dlp` e limpa o cache; depois limpa uma vez por dia. Áudio com mais de 7 dias
é apagado.

## Destinos

Um serviço só atende a produção e as worktrees desta máquina (ADR 0029). Como é ele quem busca os pedidos, ele
precisa saber onde perguntar: cada **destino** é um gateway (Auth) com a chave de dispositivo emitida no banco dele.
O resultado volta para o destino em que o pedido foi reservado. Quem escolhe o ambiente de um pedido é quem o cria:
na extensão, o endereço das opções dela.

| Destino | Endereço | Chave |
| --- | --- | --- |
| `produção` | `scripts/production-gateway.json` (versionado) | `TRANSCRIBER_DEVICE_KEY` (Environment `transcriber_prod`) |
| cada worktree e a principal | `http://127.0.0.1:<AUTH_PORT do .env.local dela>` (a principal, sem a variável, usa `3002`) | `.agents/runtime/transcriber-key.json` dela, emitida no banco local |

- **Descoberta.** A cada volta o serviço pergunta ao `git worktree list` quais checkouts existem e atende os que têm o
  arquivo da chave. Não há nada a configurar nem a reiniciar quando uma branch aparece ou some.
- **A chave de um checkout** nasce no provisionamento. Numa worktree criada antes disso, e na principal, rode na raiz
  dela `pnpm worktree:transcriber-key`. Ele só enxerga os pedidos de uma conta: `admin@admin.com`, ou o e-mail dado
  (`pnpm worktree:transcriber-key voce@exemplo.com`).
- **Segurança.** O endereço local é sempre o loopback: o que se lê de uma worktree é a porta e a chave dela, e a chave
  de produção nunca vai para outro endereço. Um serviço rodando **de dentro de uma worktree** (`pnpm transcriber:start`
  nela) não envia nada à produção: só aceita um `TRANSCRIBER_API_URL` local.
- **A chave liga a produção.** Sem ela (ou sem resposta do 1Password) o log traz um aviso e as worktrees continuam
  atendidas.
- **Um pedido por vez**, alternando entre os destinos. Um destino fora do ar não atrasa os outros, e a falha dele só
  aparece no log quando muda. O serviço só recua (até 5 min) quando nenhum destino responde e a produção é um deles.

### Escolher onde ele atende

Por padrão o serviço atende **os dois** (`both`). Para ficar só em um, troque o modo (ADR 0030):

```bash
pnpm transcriber:mode              # mostra o modo atual
pnpm transcriber:mode production   # só a produção
pnpm transcriber:mode local        # só as worktrees desta máquina
pnpm transcriber:mode both         # os dois (padrão)
```

A escolha fica em `~/.config/braid-transcriber/mode` (ou em `TRANSCRIBER_MODE_FILE`) e o serviço a relê a cada volta.
Se você definir `TRANSCRIBER_MODE_FILE` só na unidade do systemd, exporte a mesma variável no shell onde roda
`pnpm transcriber:mode`: sem ela o comando grava no caminho padrão e o serviço continua lendo o outro arquivo, sem erro.
A troca vale na próxima busca, sem reiniciar, e vai ao log (`modo: …`). Um pedido já reservado termina onde começou. Pedir
`production` sem a `TRANSCRIBER_DEVICE_KEY` não atende ninguém, e o log diz isso.

## Instalar

Nada disto vem com o repositório. Faça uma vez, no computador de casa.

### 1. yt-dlp e ffmpeg

O `yt-dlp` do gerenciador de pacotes (`/usr/bin/yt-dlp`) não se atualiza sozinho. Use o binário oficial, que
aceita `yt-dlp -U`:

```bash
curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o ~/.local/bin/yt-dlp
chmod +x ~/.local/bin/yt-dlp
```

O `ffmpeg` (`/usr/bin/ffmpeg`) converte o áudio para o whisper.cpp e o pyannote. Se preferir manter o `yt-dlp`
do sistema, troque o comando de atualização (`TRANSCRIBER_YTDLP_UPDATE`).

### 2. whisper.cpp com Vulkan e o modelo comprimido

```bash
# Dependências de compilação (Arch): git cmake vulkan-headers vulkan-icd-loader shaderc, mais o driver
# Vulkan da placa (vulkan-radeon, no caso da AMD).
git clone https://github.com/ggml-org/whisper.cpp ~/src/whisper.cpp
cd ~/src/whisper.cpp
cmake -B build -DGGML_VULKAN=1 -DBUILD_SHARED_LIBS=OFF
cmake --build build -j --config Release
install -m 755 build/bin/whisper-cli ~/.local/bin/whisper-cli

mkdir -p ~/.local/share/braid-transcriber/models
curl -L -o ~/.local/share/braid-transcriber/models/ggml-large-v3-turbo-q5_0.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
```

Teste na mão com um áudio curto antes de ligar o serviço:
`whisper-cli -m ~/.local/share/braid-transcriber/models/ggml-large-v3-turbo-q5_0.bin -f amostra.wav -l pt`
(a saída deve citar o dispositivo Vulkan).

### 3. pyannote (separação de falantes)

```bash
python3 -m venv ~/.local/share/braid-transcriber/venv
~/.local/share/braid-transcriber/venv/bin/pip install "torch==2.11.*" "torchaudio==2.11.*" --index-url https://download.pytorch.org/whl/cpu
~/.local/share/braid-transcriber/venv/bin/pip install pyannote.audio
```

O `torch` e o `torchaudio` vão juntos, na mesma versão e do índice de CPU: o `torchaudio` mais novo é o
2.11 e não carrega com um `torch` mais novo, e o do PyPI vem com CUDA (pede `libcudart`). O
`diarize.py` lê o WAV sozinho e entrega a forma de onda pronta ao pyannote, então o `torchcodec` que o
pyannote instala pode não carregar com o FFmpeg do sistema sem prejuízo.

O modelo é gated: crie uma conta no Hugging Face, aceite os termos de
`pyannote/speaker-diarization-3.1`, `pyannote/segmentation-3.0` e `pyannote/speaker-diarization-community-1`
(o pyannote 4 busca nele uma parte do 3.1), gere um token de leitura e guarde-o no 1Password como
`HF_TOKEN`. Para um teste local, `~/.local/share/braid-transcriber/venv/bin/hf auth login` também serve
(o token fica em `~/.cache/huggingface`). O script `python/diarize.py` roda no processador
(`CUDA_VISIBLE_DEVICES` vazio). Para conferir:
`~/.local/share/braid-transcriber/venv/bin/python apps/transcriber/python/diarize.py amostra.wav` (um WAV
16 kHz mono) deve imprimir uma lista JSON de falas.

### 4. A chave de dispositivo e o acesso ao 1Password

O transcritor tem **a própria chave de dispositivo** e **o próprio acesso de leitura**, ao Environment `transcriber_prod`
e a nada mais. Ele roda sem ninguém para aprovar, por isso esse acesso fica guardado no computador. O pipeline local tem
os dele ([runbook](../../docs/runbook/pipeline-local.md#relato-do-deploy-ao-braid)): revogar um não para o outro.

1. Emita a chave onde o Auth tem acesso ao banco dele (a VPS). A de uma worktree sai de
   `pnpm worktree:transcriber-key` (seção "Destinos").

   ```bash
   kubectl -n braid exec deploy/auth -- node scripts/onepassword/exec.mjs node apps/auth/dist/cli/device-key.cli.js issue --email SEU_EMAIL --label "transcritor" --permission transcription:work
   ```

   A saída traz `key=bdk_…` uma única vez, e um `keyId`, que não é segredo: anote-o para revogar. A chave só vale em
   `/api/transcription-worker/*`.

2. No 1Password, crie o Environment `transcriber_prod` com estas duas variáveis, e só elas:

   | Variável | Valor |
   | --- | --- |
   | `TRANSCRIBER_DEVICE_KEY` | a chave `bdk_…` |
   | `HF_TOKEN` | o token do Hugging Face (pyannote) |

   O endereço do gateway não vai para lá: é o de `scripts/production-gateway.json`.

3. Crie **uma Service Account só para ele**, com acesso de leitura a `transcriber_prod`, e copie o token e o id do
   Environment (**View environment > Manage environment > Copy environment ID**).

4. Guarde os dois no `op.env` do serviço (e não no arquivo que a sessão gráfica carrega, de onde as worktrees os
   leriam). Escreva os valores pelo editor, não num comando:

   ```bash
   mkdir -p ~/.config/braid-transcriber
   umask 077
   nano ~/.config/braid-transcriber/op.env
   ```

   O arquivo tem duas linhas: `TRANSCRIBER_OP_SERVICE_ACCOUNT_TOKEN=` e `TRANSCRIBER_OP_ENVIRONMENT_ID=`, cada uma seguida
   do valor.

O serviço lê o Environment pelo carregador do projeto, no escopo `transcriber-runtime`
(`scripts/onepassword/loader.mjs`), sem escrever a chave em arquivo. Enquanto `TRANSCRIBER_OP_…` não existir, ele aceita
o par antigo (`OP_SERVICE_ACCOUNT_TOKEN`, `OP_ENVIRONMENT_ID`), e o log avisa que ainda usa o Environment antigo.
Quem está trocando o caminho antigo pelo novo segue a ordem do
[roteiro da troca](../../docs/runbook/troca-segredos-por-servico.md) (passo 4).
Quando falta uma variável, o aviso diz o nome dela e o Environment. Sem resposta do 1Password ele tenta três vezes, sobe
sem a chave e atende só as worktrees; depois de corrigir, `systemctl --user restart braid-transcriber`.

**Revogar.** Cada um sozinho, sem parar o pipeline:

- **a chave**, na VPS: `kubectl -n braid exec deploy/auth -- node scripts/onepassword/exec.mjs node apps/auth/dist/cli/device-key.cli.js revoke --id <keyId>`.
  Vale no pedido seguinte;
- **o acesso ao 1Password**: apague (ou troque o token d)a Service Account de `transcriber_prod`. Vale na próxima vez
  que o serviço subir; a chave que ele já leu continua valendo até ser revogada.

### 5. Ligar o serviço

```bash
pnpm install
pnpm --filter @repo/transcriber run build

mkdir -p ~/.config/systemd/user
cp apps/transcriber/ops/braid-transcriber.service ~/.config/systemd/user/

# Confere o acesso antes de ligar; mostra só nomes.
( set -a; . ~/.config/braid-transcriber/op.env; ONEPASSWORD_SCOPE=transcriber-runtime pnpm secrets:check )

systemctl --user daemon-reload
systemctl --user enable --now braid-transcriber
```

`enable` faz o serviço subir sozinho quando você entra na sessão. Se o checkout não está em
`~/Documents/projects/timeline_project`, ajuste `WorkingDirectory` na unidade. Depois de um `git pull`, rode o
build de novo e `systemctl --user restart braid-transcriber`.

## Logs

```bash
journalctl --user -u braid-transcriber -f
```

Uma linha por fato, em português, com o id do pedido: o que foi reservado, cada etapa, o que falhou e por quê
(com o erro do `yt-dlp` ou do whisper.cpp, que não vai à API), o que a API respondeu à entrega, o cache limpo.
A chave de dispositivo nunca é registrada.

## Configuração

Tudo é variável de ambiente, e nenhuma é obrigatória: sem a chave de produção, o serviço atende só as worktrees desta
máquina. Do 1Password (`transcriber_prod`) vêm só `TRANSCRIBER_DEVICE_KEY` e `HF_TOKEN`; o resto é configuração local,
em `Environment=` na unidade.

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `TRANSCRIBER_DEVICE_KEY` | | Chave de dispositivo de produção (`bdk_…`); liga o destino de produção |
| `HF_TOKEN` | | Token do Hugging Face para o pyannote |
| `TRANSCRIBER_API_URL` | o de `scripts/production-gateway.json` | Só para apontar um teste a um gateway local |
| `TRANSCRIBER_MODE_FILE` | `~/.config/braid-transcriber/mode` | Arquivo do modo (`production`, `local` ou `both`) |
| `TRANSCRIBER_MAX_DURATION_HOURS` | `4` | Teto de duração do vídeo |
| `TRANSCRIBER_MAX_AUDIO_MB` | `500` | Teto de tamanho do áudio |
| `TRANSCRIBER_CACHE_DIR` | `~/.cache/braid-transcriber` | Pasta do cache de áudio |
| `TRANSCRIBER_CACHE_DAYS` | `7` | Quanto o áudio fica no cache |
| `TRANSCRIBER_POLL_SECONDS` | `30` | Intervalo entre buscas com a fila vazia |
| `TRANSCRIBER_YTDLP_BIN` | `yt-dlp` | Binário do yt-dlp |
| `TRANSCRIBER_YTDLP_UPDATE` | `yt-dlp -U` | Comando que atualiza o yt-dlp ao subir |
| `TRANSCRIBER_YTDLP_ARGS` | | Argumentos para todo yt-dlp (cookies, proxy) |
| `TRANSCRIBER_FFMPEG_BIN` | `ffmpeg` | Binário do ffmpeg |
| `TRANSCRIBER_WHISPER_BIN` | `whisper-cli` | Binário do whisper.cpp |
| `TRANSCRIBER_WHISPER_MODEL` | `~/.local/share/braid-transcriber/models/ggml-large-v3-turbo-q5_0.bin` | Modelo |
| `TRANSCRIBER_WHISPER_ARGS` | | Argumentos extras do `whisper-cli` (ex.: `-t 8`) |
| `TRANSCRIBER_DIARIZE_PYTHON` | `~/.local/share/braid-transcriber/venv/bin/python` | Python com o pyannote |
| `TRANSCRIBER_DIARIZE_MODEL` | `pyannote/speaker-diarization-3.1` | Modelo do pyannote |

## Desenvolvimento

O serviço fica pronto e testado com executores falsos: `yt-dlp`, whisper.cpp e pyannote ficam atrás das portas de
`src/ports.ts`, e as partes puras (escolha da fonte do texto, recusas, picos, falantes, comentários, cache,
lease) vivem em `src/pipeline/`, `src/cache/` e `src/process-request.ts`.

```bash
pnpm exec vitest run --project transcriber
pnpm --filter @repo/transcriber run typecheck
pnpm --filter @repo/transcriber run build
```

Rodar de verdade, no foreground, com o 1Password: na principal,
`( set -a; . ~/.config/braid-transcriber/op.env; pnpm transcriber:start )`. Ele atende todos os destinos, a produção
inclusive; de dentro de uma worktree, só as worktrees. Para testar uma mudança neste app, pare antes o serviço instalado (`systemctl --user stop
braid-transcriber`) ou dê ao do terminal outra pasta de cache (`TRANSCRIBER_CACHE_DIR`): cada processo apaga
`<cache>/work` ao subir.
