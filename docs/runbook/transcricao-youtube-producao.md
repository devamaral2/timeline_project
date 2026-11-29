# Transcrição do YouTube: extensão em produção ou desenvolvimento, e o transcritor atendendo a produção

Escrito em 2026-11-28, a partir do estado guardado no ai-memory
(`notes/transcriber-producao-status.md`) e conferido contra o código e esta máquina. Revisado no
mesmo dia depois da compilação do whisper.cpp: host do gateway, resposta do teste sem chave,
variáveis `OP_*` no systemd, pacote `spirv-headers` e o estado da seção 0.

Este runbook cobre duas frentes:

1. **Extensão do Chrome**: falar com a produção por padrão e com qualquer outro endereço nos
   testes de desenvolvimento.
2. **Terminar a implementação**: as variáveis que faltam, por que cada uma existe, onde ela
   mora e como criá-la, até um vídeo guardado em produção virar transcrição.

Regra que vale para o documento inteiro: **nenhuma chave ou token é colado em chat, commit,
arquivo versionado ou `.env.local`**. Segredo só entra no 1Password; os dois arquivos locais
citados aqui (`op.env` e `transcriber.env`) ficam fora do Git e com permissão `600`.

Onde aparece `SEUDOMINIO`, use o domínio real da produção.

---

## 0. Onde paramos

### O que mudou desde a nota do ai-memory

A nota dizia que a PR #122 estava aberta. **Ela já entrou na `main`** (`b061b4d1`) e o deploy
de produção desse commit terminou com sucesso (2026-11-28, 22:48 UTC). O deploy também copia as
skills do Hermes (`ops/production/sync-hermes-skills.sh` roda dentro do `deploy-release.sh`),
então o item "rodar o sync das skills" da nota deixou de ser pendência manual.

### Estado conferido agora

| Item | Estado | Como foi conferido |
| --- | --- | --- |
| Código da transcrição (API, auth, extensão, web, Android) na `main` | Pronto | `git log`, PR #122 mergeada |
| Deploy de produção do commit `b061b4d1` | Pronto | `gh run list --workflow deploy-production.yml` |
| pyannote (venv, torch 2.11 de CPU, termos aceitos no Hugging Face) | Pronto | nota do ai-memory; `~/.local/share/braid-transcriber/venv` existe |
| Token do Hugging Face no cache local (`~/.cache/huggingface/token`) | Pronto | arquivo existe |
| Modelo do Whisper `ggml-large-v3-turbo-q5_0.bin` (547 MB) | Baixado | `~/.local/share/braid-transcriber/models/` |
| `whisper-cli` (whisper.cpp com Vulkan) | Pronto, em `~/.local/bin` | o binário compilado transcreveu `samples/jfk.wav` na RX 6600 |
| `cmake`, `vulkan-headers`, `spirv-headers`, `shaderc`, `vulkan-icd-loader`, `vulkan-radeon` | Instalados | `pacman -Q` |
| `yt-dlp` | Binário em `~/.local/bin/yt-dlp` (o do pacman continua instalado) | `ls`, `pacman -Q` |
| `apps/transcriber/dist` no checkout principal | **Não existe** | falta rodar o build |
| `~/.config/braid-transcriber/op.env` | **Não existe** (só é preciso na opção 2 do C5) | pasta ausente |
| `braid-transcriber.service` instalado | **Não** | `systemctl --user list-unit-files` |
| Unidade de teste `braid-transcriber-fichas-b` | Não está mais carregada | `systemctl --user list-units` |
| `OP_SERVICE_ACCOUNT_TOKEN` e `OP_ENVIRONMENT_ID` | No shell **e no gerenciador de usuário do systemd** (vêm de `~/.config/uwsm/env.d/90-secrets`) | presença conferida sem imprimir |
| Linger do usuário | `yes` | `loginctl show-user` (o serviço sobe no boot, sem login) |
| `TRANSCRIBER_API_URL` no Environment local | **Ausente** | presença conferida sem imprimir |
| `TRANSCRIBER_DEVICE_KEY` no Environment local | Presente; **não conferido se foi emitida em produção** | presença conferida sem imprimir |
| `HF_TOKEN` e `ANTHROPIC_API_KEY` no Environment local | Presentes | presença conferida sem imprimir |
| `ANTHROPIC_API_KEY` no Environment de produção | **Não conferido** | só dá para ver na VPS (passo 2.A3) |
| `POST` sem chave em `auth.` e em `api.` | `401` com `x-correlation-id`, sem redirecionamento | `curl` do passo 2.A6 |

### Por que a produção não transcreve hoje

Nenhum transcritor atende a produção: não há serviço instalado. Um pedido feito em produção fica
em "Transcrição na fila"; ele só vira `failed` depois de cinco reservas vencidas, e sem ninguém
reservando ele simplesmente espera.

---

## 1. Extensão: produção por padrão, qualquer outro endereço nos testes

### 1.1 Como a extensão escolhe o destino hoje

- Há **um endereço só**, o `baseUrl`, guardado em `chrome.storage.sync`
  (`apps/extension/src/settings.ts`). Ele é digitado na tela de opções.
- A extensão fala com **a origem do app web** (`https://timeline.SEUDOMINIO`), nunca com
  `api.` ou `auth.`. O motivo está em `apps/web/src/proxy.ts`: é o web que lê o cookie de sessão
  e o transforma em `Authorization: Bearer` antes de repassar `/api/*`. A extensão não guarda
  token nenhum; ela depende do cookie do app naquele navegador.
- A permissão de host é pedida ao salvar o endereço (`optional_host_permissions`), e a porta não
  entra no padrão (`hostPermissionOf`): `https://main.braid.local:8443` vira
  `https://main.braid.local/*`.
- O id do usuário em cache já é guardado junto do endereço (`background.ts`, `taskUrl`), então
  trocar de endereço não mistura contas.

Consequência: trocar de ambiente hoje é apagar um endereço e digitar o outro, e nada na tela
diz para onde o clique vai.

### 1.2 Endereços de cada ambiente

| Ambiente | Endereço a usar na extensão | Observação |
| --- | --- | --- |
| Produção | `https://timeline.SEUDOMINIO` | o mesmo que você abre no navegador |
| Checkout principal (`pnpm dev`) | `https://main.braid.local:8443` | exige a CA do Caddy confiada |
| Uma worktree | `https://<worktree>.braid.local:8443` | o link que o `pnpm worktree:new` informa |
| Sem Caddy | `http://localhost:3000` | serve; o cookie de `localhost` vale para todas as portas, no `pnpm dev`, cada worktree grava os seus com o slug no nome (o checkout principal não tem slug), e as sessões não se misturam |

Pré-requisitos do desenvolvimento, uma vez por máquina (já descritos no `AGENTS.md`):
`sudo bash scripts/worktree/hosts-install.sh` e `pnpm caddy:trust`. Sem a CA confiada, o
`fetch` do service worker falha no certificado e a tela de opções mostra "Não foi possível
falar com esse endereço".

### 1.3 Caminho A: o que já funciona hoje, sem mudar código

Use enquanto a mudança da seção 1.4 não entra.

**A1. Trocar o endereço nas opções.**

1. `chrome://extensions` → cartão "Candeia: Leitura diária" → **Detalhes** → **Opções da extensão**.
2. Escreva o endereço do ambiente (tabela 1.2) e clique em **Salvar**.
3. Aceite o pedido de permissão do Chrome. Ele aparece uma vez por host novo.
4. A tela precisa dizer "Pronto. Sessão aberta como …". Se disser que não há sessão, abra o
   endereço numa aba, entre, e salve de novo.

**A2. Dois navegadores: o do dia a dia na produção, um de desenvolvimento à parte** (implementado
em 2026-11-28; mais seguro para não guardar página de teste em produção).

| | Produção | Desenvolvimento |
| --- | --- | --- |
| Navegador | o Chromium do dia a dia (perfil "Work") | um Chromium com perfil próprio, aberto por `pnpm extension:dev` |
| Extensão carregada de | `apps/extension/dist` do checkout principal | `~/.local/share/braid-extension-dev/extension` (cópia do `dist` da worktree) |
| Nome no navegador | Candeia: Leitura diária | Candeia: Leitura diária **(DEV)** |
| Endereço nas opções | `https://timeline.SEUDOMINIO` (já configurado) | o da worktree, ou qualquer outro |
| Cookies e sessão | os seus, de produção | próprios; nunca veem a produção |

Abrir o navegador de desenvolvimento, de dentro da worktree que você quer testar:

```bash
pnpm extension:dev
```

Ou apontando para qualquer outro endereço (outra worktree, `localhost`, um ambiente de teste):

```bash
pnpm extension:dev https://outra-worktree.braid.local:8443
```

O comando existe nas árvores que têm `scripts/extension/dev-browser.sh`: as branches criadas
depois que essa mudança entrar na `main`, ou atualizadas com ela.

O script (`scripts/extension/dev-browser.sh`) compila a extensão da worktree, copia o resultado
para a pasta fixa, marca a cópia com "(DEV)" e abre o Chromium com `--user-data-dir` e
`--load-extension`. Três consequências:

- **O id da extensão de desenvolvimento não muda entre worktrees**, porque a pasta carregada é
  sempre a mesma. O endereço e a permissão salvos nas opções continuam valendo de um teste para
  o outro; para mudar de alvo, troque o endereço nas opções (um pedido de permissão por host novo).
- **O perfil não entra em conta nenhuma do Chrome**, então o `chrome.storage.sync` dele fica só
  nesta máquina. Trocar o endereço em desenvolvimento não chega ao navegador do dia a dia.
- **Sem o script, a extensão não aparece**: abrir esse perfil por outro caminho não passa o
  `--load-extension`. Abra sempre por `pnpm extension:dev`.

Na primeira vez, na janela de desenvolvimento:

1. A tela de opções abre sozinha. Escreva o endereço, clique em **Salvar** e escolha **Permitir**.
2. Entre no app nessa janela (numa worktree: `admin@admin.com` e a senha `ADMIN_PASSWORD`).
3. A tela de opções precisa dizer "Pronto. Sessão aberta como …".

Depois de mudar o código da extensão: rode `pnpm extension:dev` de novo. Com a janela já
aberta, clique em recarregar no cartão "(DEV)" em `chrome://extensions`.

Dois cuidados:

- O navegador do dia a dia carrega o `apps/extension/dist` do **checkout principal**. Rodar o
  build da extensão ali, fora da `main`, muda o que a produção executa no próximo recarregamento.
  Mexa na extensão em worktree; o checkout principal fica na `main`.
- O Google Chrome de marca não aceita `--load-extension` desde a versão 137. O script usa o
  Chromium; `BRAID_DEV_BROWSER` troca o binário.

Limite do caminho A1: o `chrome.storage.sync` do navegador do dia a dia sincroniza entre os seus
computadores com a mesma conta. Trocar para desenvolvimento num deles troca nos outros; por isso
os testes vão no navegador de desenvolvimento.

### 1.4 Caminho B: a mudança de código (a implementar)

Objetivo: **produção é o padrão fixo; desenvolvimento é um endereço livre**; trocar é um clique,
e o ícone mostra quando o destino não é a produção.

Comportamento:

1. A tela de opções passa a ter dois campos e um seletor:
   - **Produção**: gravado uma vez. Um `baseUrl` antigo é migrado para cá.
   - **Desenvolvimento**: livre, aceita qualquer endereço `http(s)` (worktree, `localhost`, outra máquina).
   - **Usar agora**: Produção (padrão) ou Desenvolvimento.
2. O ambiente ativo fica em `chrome.storage.local`, não no `sync`: a escolha vale só naquele
   navegador. Os dois endereços continuam no `sync`.
3. Com Desenvolvimento ativo, o ícone mostra o emblema `DEV` em todas as abas e o título diz o
   host; os emblemas `✓` e `!` do clique continuam por aba, por cima. O aviso na página também
   cita o host quando não é produção.
4. Menu do botão direito no ícone (`chrome.contextMenus`, contexto `action`): "Usar produção" e
   "Usar desenvolvimento". Trocar não abre as opções.
5. Para hosts `*.braid.local`, a permissão pedida é `https://*.braid.local/*`: uma autorização
   cobre todas as worktrees, em vez de um pedido por worktree.
6. Trocar para um ambiente sem endereço ou sem permissão abre as opções, como hoje.

Arquivos:

| Arquivo | O que muda |
| --- | --- |
| `apps/extension/src/settings.ts` | `Settings` com `productionUrl`, `devUrl` e o ambiente ativo; `activeBaseUrl()`; migração do `baseUrl`; o padrão curinga de `*.braid.local` |
| `apps/extension/src/options/options.html`, `options.ts`, `options.css` | os dois campos, o seletor e a conferência de sessão do ambiente ativo |
| `apps/extension/src/background.ts` | lê `activeBaseUrl()`, emblema `DEV`, menu de contexto |
| `apps/extension/src/messages.ts` | o aviso cita o host fora da produção |
| `apps/extension/manifest.json` | permissão `contextMenus` e uma nova subida de versão (a `0.2.0` entrou com o navegador de desenvolvimento) |
| `apps/extension/src/settings.test.ts` (novo) | migração, normalização e o padrão de permissão |
| `apps/extension/README.md` | a seção "Instalar" e "Permissões" |

Não há variável de ambiente nesta mudança: o endereço de produção não é segredo e continua
sendo digitado uma vez nas opções. Fixá-lo no build obrigaria a pôr o domínio no repositório ou
a criar uma variável nova no contrato do 1Password, sem ganho.

Paridade: a extensão não tem equivalente em `apps/web` nem em `apps/mobile`; a regra de
paridade do `AGENTS.md` não se aplica.

Validação da mudança:

```bash
pnpm exec vitest run --workspace vitest.workspace.ts --project extension
```

```bash
pnpm --filter @repo/extension run typecheck
```

```bash
pnpm --filter @repo/extension run build
```

Depois, em `chrome://extensions`, recarregar a extensão e conferir: clique com Produção ativo
guarda em produção; trocar pelo menu mostra `DEV`; clique guarda na worktree; voltar tira o emblema.

### 1.5 A extensão em desenvolvimento não basta para testar a transcrição

Num vídeo do YouTube a extensão só cria o pedido. Quem transcreve é o serviço local, e **cada
transcritor atende uma API só**, com uma chave de dispositivo emitida no banco daquela API. Para
testar a transcrição numa worktree é preciso um transcritor apontado para ela: seção 3.

---

## 2. Terminar a implementação: as variáveis e a ordem

### 2.1 Mapa das variáveis

Há três lugares diferentes. Trocar um pelo outro é o erro mais provável.

**Lugar 1: Environment de produção no 1Password** (o que os pods da VPS leem pelo Secret
`onepassword-loader`).

| Variável | Escopo do carregador | Por que existe | Valor |
| --- | --- | --- | --- |
| `ANTHROPIC_API_KEY` | `api-runtime` (opcional no escopo) | Depois que o transcritor entrega as falas, a API chama o Claude Haiku 5.5 para nomear os falantes e escrever o resumo (`FormatTranscriptionUseCase`, modelo fixo `claude-haiku-5-5`). Sem a chave, `registerFormatTranscriptionJob` usa o `NO_ANTHROPIC` e **todo pedido termina `failed`** com "a formatação do resultado falhou", mesmo com a transcrição perfeita | chave da Anthropic |

Nenhuma outra variável nova na VPS. O auth não precisa de nada: a chave de dispositivo é uma
linha no banco dele, não uma variável.

**Lugar 2: Environment que o serviço de casa lê** (o do `OP_ENVIRONMENT_ID`; escopo
`transcriber-runtime` em `scripts/onepassword/loader.mjs`).

| Variável | Obrigatória | Por que existe | Valor |
| --- | --- | --- | --- |
| `TRANSCRIBER_API_URL` | Sim | Endereço para onde o serviço faz `POST /api/transcription-worker/next`, `/lease` e `/deliver` | `https://auth.SEUDOMINIO` (ver 2.A6) |
| `TRANSCRIBER_DEVICE_KEY` | Sim | Identifica o serviço como você. Só vale nas três rotas acima (`transcription:work`) e pode ser revogada sem mexer na sua senha | a `bdk_…` do passo 2.A5 |
| `HF_TOKEN` | Não, mas recomendada | O pyannote baixa modelos com termos de uso no Hugging Face. Hoje funciona pelo login local (`~/.cache/huggingface/token`); no 1Password ele deixa de depender desse arquivo | token de leitura do Hugging Face |

Recomendação de qual Environment usar: **o mesmo Environment local que o `pnpm dev` já usa**
(o token e o id já estão no seu shell). As três chaves já são opcionais no escopo padrão
(`DEFAULT_SCOPE_OPTIONAL_KEYS`), então o `pnpm dev` não quebra com nem sem elas. Alternativa
mais isolada: um Environment próprio com uma Service Account só de leitura; custa criar a
conta e só muda o conteúdo do `op.env`.

Sobre o valor de `TRANSCRIBER_API_URL`:

- **Não use `https://timeline.SEUDOMINIO`.** O web apaga o cabeçalho `Authorization` de tudo o
  que passa por `/api/*` (`apps/web/src/proxy.ts`), então a chave de dispositivo nunca chegaria.
- `auth.SEUDOMINIO` é o gateway (o `AUTH_PUBLIC_URL`, como no README do transcritor).
  `api.SEUDOMINIO` chega ao mesmo Service (`auth:3002`), que é quem valida a chave, então também
  serve. O `deploy-k3s.md` manda proteger o `auth.` com o Cloudflare Access, mas o
  `confirmar-roteamento-cloudflare-auth-api.md` diz que essa regra é incompatível com o Auth
  público, e o teste sem chave não encontrou Access na rota do transcritor.
- Em desenvolvimento local o gateway é `http://localhost:3002` no checkout principal. Numa
  worktree, o carregador monta `http://127.0.0.1:<AUTH_PORT>` a partir do `.env.local` dela e
  ignora o endereço do 1Password. **A chave não é trocada**: a do 1Password continua sendo
  entregue, e o Auth da worktree recusa uma chave de produção. Para testar numa worktree, siga a
  seção 3.

**Lugar 3: as duas variáveis do carregador**, `OP_SERVICE_ACCOUNT_TOKEN` (a credencial que deixa
o carregador ler o Environment e entregar `TRANSCRIBER_*` em memória) e `OP_ENVIRONMENT_ID` (qual
Environment ler). Nesta máquina você não precisa criá-las: o `~/.config/uwsm/env.d/90-secrets`
as põe no shell e no gerenciador de usuário do systemd, e os serviços de usuário as herdam
**com a sessão gráfica aberta**. Conferência, só dos nomes:

```bash
systemctl --user show-environment | cut -d= -f1 | grep '^OP_'
```

A unidade versionada ainda exige o arquivo `~/.config/braid-transcriber/op.env`; o passo C5 trata
das duas opções. A chave de dispositivo de produção nunca é escrita em disco.

**Fora do 1Password, na própria unidade** (`Environment=` em
`~/.config/systemd/user/braid-transcriber.service`): os ajustes que o escopo
`transcriber-runtime` não lista, como `TRANSCRIBER_YTDLP_UPDATE`, `TRANSCRIBER_YTDLP_ARGS`,
`TRANSCRIBER_WHISPER_ARGS` e os caminhos dos binários. O carregador só entrega o que o escopo
declara; pôr essas no 1Password não tem efeito.

### 2.2 Fase A: na VPS (você)

Sessão SSH na VPS, com `kubectl` apontado para o cluster. Se a `TRANSCRIBER_DEVICE_KEY` que já
está no 1Password foi emitida aqui, em produção, o A5 está feito.

**A1. Confirmar a versão no ar.**

```bash
kubectl -n braid get deploy api auth web -o 'custom-columns=NOME:.metadata.name,IMAGEM:.spec.template.spec.containers[0].image'
```

Esperado: as três imagens com a tag do commit `b061b4d1…`.

**A2. Confirmar que a CLI da chave está na imagem.**

```bash
kubectl -n braid exec deploy/auth -- ls apps/auth/dist/cli/device-key.cli.js
```

Esperado: o caminho impresso. O `tsc` compila todo o `src`, então ela deve estar lá; este passo
existe porque o comando ainda não foi rodado em produção.

**A3. Conferir a chave da Anthropic sem imprimi-la.**

```bash
kubectl -n braid exec deploy/api -- node scripts/onepassword/exec.mjs node -e 'console.log("ANTHROPIC_API_KEY:", process.env.ANTHROPIC_API_KEY ? "presente" : "AUSENTE")'
```

**A4. Só se saiu `AUSENTE`.** No 1Password, abra o Environment de produção, crie
`ANTHROPIC_API_KEY` e cole a chave. Depois reinicie só a API:

```bash
kubectl -n braid rollout restart deploy/api
```

```bash
kubectl -n braid rollout status deploy/api
```

Repita o A3: tem de sair `presente`. Efeito colateral bom: a mesma chave liga o provedor
Anthropic no modo modelo do chat (ADR 0019).

**A5. Emitir a chave de dispositivo.** Use o e-mail da conta com que você entra na produção: o
transcritor só enxerga os pedidos **dessa conta**.

```bash
read -rp "E-mail da sua conta de produção: " OWNER_EMAIL
kubectl -n braid exec deploy/auth -- node scripts/onepassword/exec.mjs node apps/auth/dist/cli/device-key.cli.js issue --email "$OWNER_EMAIL" --label "pc de casa"
unset OWNER_EMAIL
```

Saída esperada, três linhas:

```text
keyId=01…
userId=…
key=bdk_…
```

- `key=bdk_…` aparece **uma única vez**; o banco guarda só o hash. Copie direto para o
  1Password (fase B) e limpe o terminal (`clear` e feche a sessão).
- `keyId` não é segredo: anote-o, é com ele que se revoga.
- Se errar ou perder a chave, emita outra e revogue a anterior (seção 2.6).

**A6. Conferir o host do `TRANSCRIBER_API_URL`.** Pode rodar de casa. Sem chave, a resposta
certa é uma recusa **do gateway**, não do Cloudflare:

```bash
curl -sS -D - -o /dev/null -X POST https://auth.SEUDOMINIO/api/transcription-worker/next
```

| Resposta | Significado |
| --- | --- |
| `401`, corpo vazio (`content-length: 0`) e cabeçalho `x-correlation-id` | A recusa é do gateway. **Este host serve.** |
| `302` para `cloudflareaccess.com`, ou `403` com HTML | Cloudflare Access no caminho. Teste `api.SEUDOMINIO` e revise a regra do Access |
| `404` | A rota não existe nesta versão: o deploy não é o do A1 |
| `000` ou erro de DNS/TLS | Host errado ou túnel fora do ar |

### 2.3 Fase B: no 1Password (você)

No Environment que o serviço de casa vai ler (seção 2.1, lugar 2):

1. `TRANSCRIBER_API_URL` = o host aprovado no A6, sem barra no fim e sem `/api`.
2. `TRANSCRIBER_DEVICE_KEY` = a `bdk_…` do A5.
3. `HF_TOKEN` = um token de leitura do Hugging Face da conta que aceitou os termos de
   `pyannote/speaker-diarization-3.1`, `pyannote/segmentation-3.0` e
   `pyannote/speaker-diarization-community-1`.

Conferência, na raiz do repositório, sem imprimir valor nenhum:

```bash
ONEPASSWORD_SCOPE=transcriber-runtime pnpm secrets:check
```

Esperado: "acesso confirmado" e a lista com `TRANSCRIBER_API_URL`, `TRANSCRIBER_DEVICE_KEY` e
`HF_TOKEN`. Se faltar uma obrigatória, o comando diz qual.

### 2.4 Fase C: no computador de casa

Os passos marcados **(você)** pedem `sudo` ou tocam em token; os demais o Claude pode rodar.

**C1. (você) Pacotes para compilar o whisper.cpp** (já instalados nesta máquina).

```bash
sudo pacman -S --needed cmake vulkan-headers spirv-headers
```

Sem o `spirv-headers`, a configuração do C2 para em `Could not find a package configuration file
provided by "SPIRV-Headers"`.

**C2. Compilar e instalar o whisper.cpp com Vulkan.** O fonte e o modelo já estão na máquina.

```bash
cmake -S ~/src/whisper.cpp -B ~/src/whisper.cpp/build -DGGML_VULKAN=1 -DBUILD_SHARED_LIBS=OFF
```

```bash
cmake --build ~/src/whisper.cpp/build -j --config Release
```

Espere chegar a `[100%]` antes do `install`; antes disso o `whisper-cli` ainda não existe. O
aviso `-Wnonnull` no `ggml-vulkan.cpp` (um bloco longo de `In file included from…`) não
interrompe a compilação, como também não os avisos de `cmake_minimum_required` e `ccache`.

```bash
install -m 755 ~/src/whisper.cpp/build/bin/whisper-cli ~/.local/bin/whisper-cli
```

Teste com a amostra que vem no repositório do whisper.cpp:

```bash
whisper-cli -m ~/.local/share/braid-transcriber/models/ggml-large-v3-turbo-q5_0.bin -f ~/src/whisper.cpp/samples/jfk.wav -l en
```

Esperado: a linha do dispositivo Vulkan (a Radeon RX 6600) e o texto do discurso. Sem este
passo o serviço só transcreve vídeos com legenda feita por pessoas; os demais terminam `failed`.

**C3. yt-dlp que se atualiza sozinho.** O do sistema não aceita `yt-dlp -U`; o serviço avisa no
log e segue com a versão instalada, que envelhece até o YouTube quebrá-la. Escolha um:

- Recomendado: o binário oficial em `~/.local/bin`, que vem antes de `/usr/bin` no `PATH` da unidade.

```bash
curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o ~/.local/bin/yt-dlp
```

```bash
chmod +x ~/.local/bin/yt-dlp
```

- Ou manter o do pacman e desligar a atualização na unidade (C7):
  `Environment=TRANSCRIBER_YTDLP_UPDATE=true` (o comando `true` não faz nada e não falha). Nesse
  caso o `yt-dlp` passa a depender do `pacman -Syu`.

**C4. Compilar o serviço no checkout principal.** A unidade roda a partir de
`~/Documents/projects/timeline_project`, na `main`.

```bash
git -C ~/Documents/projects/timeline_project pull --ff-only
```

```bash
pnpm install
```

```bash
pnpm --filter @repo/transcriber run build
```

Esperado: `apps/transcriber/dist/main.js` criado.

**C5. (você) Como o serviço recebe as variáveis `OP_*`.** Escolha uma opção.

| Opção | O que fazer | Consequência |
| --- | --- | --- |
| 1. Herdar da sessão (sugerida para uso pessoal) | não criar o `op.env`; no C7, apagar a linha `EnvironmentFile=` da cópia da unidade | o token não é copiado para outro arquivo. Se o serviço subir no boot antes do login, as variáveis provavelmente ainda não existem (**não testado**); a falha se repete a cada 30 s (`Restart=on-failure`) até elas aparecerem |
| 2. Arquivo próprio | criar o `op.env` com os comandos abaixo | não depende do login, mas guarda uma segunda cópia do token |

Em qualquer das duas:

```bash
mkdir -p ~/.config/systemd/user
```

Só na opção 2, no mesmo shell em que o `pnpm dev` funciona; nada é impresso na tela:

```bash
mkdir -p ~/.config/braid-transcriber
```

```bash
(umask 077; printf 'OP_SERVICE_ACCOUNT_TOKEN=%s\nOP_ENVIRONMENT_ID=%s\n' "$OP_SERVICE_ACCOUNT_TOKEN" "$OP_ENVIRONMENT_ID" > ~/.config/braid-transcriber/op.env)
```

```bash
stat -c '%a %s bytes' ~/.config/braid-transcriber/op.env
```

Esperado: `600` e um tamanho maior que zero.

**C6. Ensaio no primeiro plano, antes do systemd.**

```bash
pnpm transcriber:start
```

Esperado no log: "subindo o serviço de transcrição", "yt-dlp atualizado" (ou o aviso do C3) e
"buscando pedidos em https://auth.SEUDOMINIO (um por vez, a cada 30 s …)", sem erro nas buscas
seguintes. Pare com `Ctrl+C`. Um `401` aqui é chave errada, revogada ou de outro ambiente.

**C7. Instalar e ligar a unidade.**

```bash
cp ~/Documents/projects/timeline_project/apps/transcriber/ops/braid-transcriber.service ~/.config/systemd/user/
```

Se escolheu manter o yt-dlp do pacman (C3), acrescente a linha `Environment=` na cópia, na
seção `[Service]`. Se escolheu a opção 1 do C5, apague da cópia a linha que exige o `op.env`:

```bash
sed -i '/^EnvironmentFile=/d' ~/.config/systemd/user/braid-transcriber.service
```

Depois:

```bash
systemctl --user daemon-reload
```

```bash
systemctl --user enable --now braid-transcriber
```

```bash
systemctl --user status braid-transcriber --no-pager
```

Esperado: `active (running)`. Como o linger está ligado, ele sobe no boot, sem você entrar na sessão.

**C8. Desligar a unidade de teste, se ela estiver rodando** (na última conferência não estava).
Ela aponta para a worktree `fichas-b-garantidas`, cuja branch já está na `main`, e disputaria
processador e placa com o serviço novo.

```bash
systemctl --user stop braid-transcriber-fichas-b
```

É uma unidade transitória (`systemd-run`): parar já a remove.

### 2.5 Fase D: teste de ponta a ponta em produção

1. Extensão apontada para `https://timeline.SEUDOMINIO`, com a sessão aberta.
2. Abra um vídeo curto do YouTube (2 a 5 minutos) e clique no ícone.
3. O aviso diz que o vídeo entrou na fila; o ícone mostra `✓`.
4. Acompanhe o serviço:

```bash
journalctl --user -u braid-transcriber -f
```

Sequência esperada, com o id do pedido em cada linha: reservado, metadados, download do áudio,
legenda ou Whisper, separação de falantes, entrega aceita pela API. A fila vazia é consultada a
cada 30 s, então o início pode demorar até meio minuto.

5. No app, a Leitura diária de hoje troca "Transcrição na fila" pelo documento em fichas: linha
   `Fonte:`, `## Resumo` com tempos e `## Transcrição` com os falantes. Entre a entrega e o
   documento há a chamada ao Haiku (segundos a poucos minutos).
6. Teste o Whisper de propósito: um vídeo **sem** legenda feita por pessoas. O log tem de citar
   o `whisper-cli`.
7. Pendência antiga que continua valendo: abrir a transcrição no aparelho Android e conferir o
   player oficial do YouTube.

### 2.6 Diagnóstico

| Sintoma | Causa provável | O que fazer |
| --- | --- | --- |
| Serviço sai com código `78` | `ConfigError`: variável ausente ou malformada | `journalctl` mostra a lista; corrigir no 1Password e `restart` |
| "[1Password] OP_SERVICE_ACCOUNT_TOKEN não está definido" | opção 1 do C5 sem sessão gráfica aberta, ou `op.env` vazio (opção 2) | entrar na sessão, ou refazer o C5 |
| A unidade não inicia e cita o `op.env` | a linha `EnvironmentFile=` ficou na cópia e o arquivo não existe | refazer o C5 e o C7 |
| `401` nas buscas | chave revogada, de outro ambiente, ou `TRANSCRIBER_API_URL` apontando para outra API | conferir o par endereço + chave; emitir outra (A5) |
| `302`/`403` com HTML nas buscas | Cloudflare Access no host | testar `https://api.SEUDOMINIO` (2.A6) e revisar a regra do Access |
| Pedido parado em "na fila" | serviço parado, ou a chave é de outra conta que não a da extensão | `systemctl --user status`; conferir o e-mail do A5 |
| Pedido `failed` logo após a entrega, com "a formatação do resultado falhou" | `ANTHROPIC_API_KEY` ausente ou inválida na API | A3 e A4 |
| Pedido `failed` em vídeo sem legenda | `whisper-cli` ausente ou modelo fora do caminho | C2 |
| Tudo sai como `Falante 1` | pyannote não carregou o modelo (token ou termos) | conferir `HF_TOKEN` e os três termos aceitos |
| Pedido `failed` depois de ~25 min | cinco reservas de 5 min venceram sem entrega (`TRANSCRIPTION_MAX_ATTEMPTS`) | ver no log por que o trabalho não terminou |
| "cancelada" sem ninguém cancelar | não previsto pelo código: `cancelled` só vem de cancelamento | investigar, guardar o id do pedido |

Depois de um `git pull` no checkout principal: `pnpm --filter @repo/transcriber run build` e
`systemctl --user restart braid-transcriber`. O `dist` só muda no build, mas o
`python/diarize.py` e o `scripts/onepassword` são lidos direto da árvore: trocar de branch no
checkout principal muda esses dois na hora.

### 2.7 Reverter

Parar o serviço de casa (os pedidos pendentes voltam a esperar; nada se perde):

```bash
systemctl --user disable --now braid-transcriber
```

Revogar a chave, na VPS, com o `keyId` do A5 (vale no pedido seguinte):

```bash
kubectl -n braid exec deploy/auth -- node scripts/onepassword/exec.mjs node apps/auth/dist/cli/device-key.cli.js revoke --id KEY_ID
```

Depois apague `TRANSCRIBER_DEVICE_KEY` do 1Password ou troque pela nova.

---

## 3. Testar a transcrição em desenvolvimento

Produção e desenvolvimento convivem: o serviço instalado atende a produção e uma **segunda
unidade, transitória,** atende a worktree em teste.

1. Suba a worktree (`pnpm worktree:new <caminho> -b <branch>`) e anote o link
   `https://<worktree>.braid.local:8443` e a porta do Auth dela (`AUTH_PORT` no `.env.local`
   da worktree, ou `pnpm caddy:status`).
2. Emita uma chave **no banco da worktree**, a partir da raiz dela. A CLI precisa das variáveis do
   Auth, por isso passa pelo carregador do 1Password, e vai sem `--` depois de `device-key` (o pnpm
   repassa o `--` à CLI, que o recusa). A saída mostra a chave (`key=bdk_…`) uma única vez:

```bash
node scripts/onepassword/exec.mjs pnpm --filter @repo/auth run device-key issue --email admin@admin.com --label "dev"
```

3. Crie `.agents/runtime/transcriber.env` na worktree (a pasta é ignorada pelo Git), com `chmod 600`:

| Variável | Valor |
| --- | --- |
| `TRANSCRIBER_API_URL` | `http://127.0.0.1:<AUTH_PORT da worktree>` (o gateway do Auth, não a porta da API) |
| `TRANSCRIBER_DEVICE_KEY` | a `bdk_…` do passo 2 |
| `TRANSCRIBER_CACHE_DIR` | uma pasta **diferente** da de produção, por exemplo `~/.cache/braid-transcriber-dev` |
| `TRANSCRIBER_POLL_SECONDS` | `5`, para o teste não esperar meio minuto |
| `TRANSCRIBER_YTDLP_UPDATE` | `true`, para não atualizar o yt-dlp a cada subida |

   A pasta de cache separada é obrigatória: cada serviço apaga `<cache>/work` ao subir, e com a
   mesma pasta um derrubaria o trabalho do outro. A chave aqui é de um banco local descartável;
   é a única exceção à regra de segredo só no 1Password, e ela nunca serve em produção.

4. Suba a unidade transitória a partir da raiz da worktree:

```bash
systemd-run --user --unit=braid-transcriber-dev --working-directory="$PWD" --property=EnvironmentFile="$PWD/.agents/runtime/transcriber.env" "$(command -v pnpm)" --filter @repo/transcriber run serve
```

```bash
journalctl --user -u braid-transcriber-dev -f
```

5. Aponte a extensão para a worktree (seção 1.3 ou, depois da mudança, o seletor da 1.4), entre
   como `admin@admin.com` e guarde um vídeo.
6. A formatação precisa da `ANTHROPIC_API_KEY` no Environment local; sem ela o pedido termina
   `failed` na worktree também.
7. Ao terminar:

```bash
systemctl --user stop braid-transcriber-dev
```

---

## 4. Ordem resumida

1. VPS: A1, A2, A3 (A4 se preciso), A5, A6.
2. 1Password: as três variáveis da fase B e o `secrets:check`.
3. Casa: C1 a C8.
4. Teste em produção: fase D.
5. Extensão: seguir pelo caminho A hoje; implementar a seção 1.4.
6. Fechar: atualizar o passo 4 do `apps/transcriber/README.md` (a CLI em produção é o
   `kubectl exec` do A5) e a nota do ai-memory.

No computador de casa, C1 a C3 já estão feitos; falta do C4 em diante.
