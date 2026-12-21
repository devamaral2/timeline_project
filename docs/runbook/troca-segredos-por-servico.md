# Troca para um segredo por serviço: o roteiro do dono

Sai o caminho antigo (um token de produção no servidor que abre um Environment inteiro) e entra o novo: um Environment por
serviço, um Secret por serviço e o 1Password lido só nos seus computadores ([ADR 0059](../adr/0059-um-secret-por-servico-enviado-do-computador-do-dono.md)).

Regras de todo o roteiro:

- siga em ordem, e só avance com a conferência do passo certa;
- um valor só é digitado ou copiado **dentro do aplicativo do 1Password** ou num arquivo seu, pelo editor. Nenhum comando
  recebe um valor, e nenhuma conferência mostra um: só nomes;
- **não apague nem altere variável nos Environments antigos antes do passo 5.** É deles que se volta atrás.

| Passo | Onde | Precisa do código no ar |
| --- | --- | --- |
| 1. Criar os Environments e os acessos | aplicativo do 1Password | não |
| 2. Publicar, enviar os segredos e conferir | seu computador e servidor | uma publicação **sem** o #461 |
| 3. Desenvolvimento em `auth_dev` e `worker_dev` | seu computador | na sua cópia principal |
| 4. Transcritor e pipeline com acesso próprio | computador de casa | na sua cópia principal |
| **Ponto de merge do #461** | GitHub | — |
| 5. Revogar o acesso antigo e apagar o Environment antigo | 1Password, servidor e computadores | a publicação com o #461 |

## 1. Criar e preencher os Environments novos

**Faça**, no aplicativo do 1Password (**Developer > View Environments**), com estes nomes e exatamente estas variáveis
([a lista fechada](./onepassword.md#a-lista-fechada)):

| Environment | Variáveis | De onde vem cada valor | Service Account |
| --- | --- | --- | --- |
| `auth_prod` | `AUTH_KEY_ENCRYPTION_KEY` | **o mesmo valor** do Environment de produção antigo | não: você aprova no aplicativo |
| `worker_prod` | `VAULT_PRIVATE_KEY`, `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_REQUEST_LIMIT` | a privada é nova ([o par do vault](./onepassword.md#o-par-de-chaves-do-vault), passos 1 e 2, sem o envio ainda); a chave do modelo é a de produção | não |
| `auth_dev` | `AUTH_KEY_ENCRYPTION_KEY`, `ADMIN_PASSWORD` | os do Environment de desenvolvimento antigo | uma, só leitura |
| `worker_dev` | as quatro de `worker_prod` | valores **próprios** de desenvolvimento | uma, só leitura |
| `transcriber_prod` | `TRANSCRIBER_DEVICE_KEY`, `HF_TOKEN` | os de hoje ([README](../../apps/transcriber/README.md)) | uma, só leitura |
| `pipeline_prod` | `DEPLOY_REPORT_DEVICE_KEY` | a de hoje ([runbook](./pipeline-local.md#relato-do-deploy-ao-braid)) | uma, só leitura |

Cada Service Account lê um Environment e mais nada. Anote o id de cada um com **Manage environment > Copy environment ID**.

**Confira**, no aplicativo, que os seis existem, um de cada nome, com aquelas variáveis e nenhuma a mais, com os valores
ocultos. A conferência que vale é a dos passos seguintes: o envio e o carregador dizem, por nome, o que falta ou sobra.

**Voltar atrás:** apague os Environments e as Service Accounts novos. Nada os lê ainda.

## 2. Publicar, enviar os segredos e conferir cada serviço

**Antes de publicar:**

- No Environment de produção **antigo**, confira que existem `AUTH_ISSUER`, `AUTH_AUDIENCE`, `AUTH_PUBLIC_URL`,
  `AUTH_WEB_APP_URL`, `API_SERVICE_URL`, `NODE_ENV`, `BACKEND_URL` e `AUTH_SERVICE_URL`. A versão nova não os lê de lá, mas
  uma versão anterior à separação dos segredos (#451) só sobe com eles. Falta algum, acrescente-o no aplicativo.
- No servidor continuam `/opt/braid/private/onepassword-token` e o `OP_ENVIRONMENT_ID` no `/opt/braid/env.sh`.
- No seu computador: 1Password CLI **2.42.0 ou mais nova** (`op --version`) com a integração do aplicativo ligada, e
  `BRAID_VPS_ADMIN_HOST` no `.env.local` ([detalhes](./onepassword.md#um-secret-por-serviço-pnpm-secretspush)).

### 2.1 Publicar

**Faça:** publique a versão que tem os manifests com os Secrets por serviço, **sem o #461** (publicar é uma autorização
sua). O `onepassword-loader` continua valendo.

**Confira:** `kubectl -n braid get pods` sem reinícios, login e uma tarefa nova. A cópia do backup instalada no servidor não
se atualiza sozinha; reinstale-a, faça um backup e guarde esse primeiro pacote sem segredos fora do servidor:

```bash
sudo install -m 0750 -o root -g root /opt/braid/src/ops/production/backup.sh /opt/braid/bin/backup.sh
sudo /opt/braid/bin/backup.sh
```

**Voltar atrás:** publique o commit anterior ([passo 21](./deploy-k3s.md#21-atualizar-o-código-e-voltar-à-imagem-anterior)).
Se ele for anterior ao #451, precisa das oito variáveis acima no Environment antigo, do arquivo do token e do
`OP_ENVIRONMENT_ID`.

### 2.2 Auth

**Faça**, no seu computador, e aprove no aplicativo:

```bash
pnpm secrets:push auth
```

**Confira:**

- a saída mostra `AUTH_KEY_ENCRYPTION_KEY: novo` e `auth pronto`; rodando de novo, `igual` e `Nada mudou`;
- no servidor, `sudo k3s secrets-encrypt status` diz `Encryption Status: Enabled`;
- no servidor, o nome está no container (a resposta é só `presente`):

  ```bash
  kubectl -n braid exec deploy/auth -- sh -c 'test -n "$AUTH_KEY_ENCRYPTION_KEY" && echo presente || echo ausente'
  ```

- o login funciona. Se o auth não voltar, ou o login falhar, o valor não é o mesmo: volte atrás.

**Voltar atrás**, no servidor (o serviço volta a ler o Environment antigo):

```bash
kubectl -n braid delete secret auth-secrets && kubectl -n braid rollout restart deployment/auth
```

### 2.3 Worker e API

**Faça:**

```bash
pnpm secrets:push worker
```

**Confira:** a saída lista as quatro variáveis e a cópia da API, só com nomes, e `worker pronto` e `api pronto`. No servidor,
a chave do vault está no worker e **não** está na API:

```bash
kubectl -n braid exec deploy/api -c worker -- sh -c 'test -n "$VAULT_PRIVATE_KEY" && echo presente || echo ausente'
kubectl -n braid exec deploy/api -c api -- sh -c 'test -n "$VAULT_PRIVATE_KEY" && echo presente || echo ausente'
kubectl -n braid exec deploy/api -c api -- sh -c 'test -n "$FREE_MODEL" && echo presente || echo ausente'
```

Esperado, nesta ordem: `presente`, `ausente`, `presente`. Mande uma mensagem no chat e veja a resposta.

**Voltar atrás**, no servidor:

```bash
kubectl -n braid delete secret worker-secrets && kubectl -n braid exec deploy/api -c worker -- sh -c 'kill 1'
kubectl -n braid delete configmap api-config && kubectl -n braid exec deploy/api -c api -- sh -c 'kill 1'
```

### 2.4 A chave pública do vault

**Faça** o passo 3 de [o par de chaves do vault](./onepassword.md#o-par-de-chaves-do-vault): a pública em
`VAULT_PUBLIC_KEY` no manifesto, num PR, e publique.

**Confira**, no servidor, que os pods ficam prontos e que a API recebeu a pública (a resposta é só `presente`):

```bash
kubectl -n braid rollout status deployment/api --timeout=300s
kubectl -n braid exec deploy/api -c api -- sh -c 'test -n "$VAULT_PUBLIC_KEY" && echo presente || echo ausente'
```

Quando a tela do Vault existir (#473), salve nela uma chave e veja-a passar a conferida: é o que prova o par inteiro.

**Voltar atrás:** volte `VAULT_PUBLIC_KEY` a vazia e publique: o vault diz que não está pronto e nada é gravado.

Web e MCP não têm segredo próprio: não há o que enviar.

## 3. Passar o desenvolvimento para `auth_dev` e `worker_dev`

**Faça:** ponha os quatro pares (`AUTH_OP_SERVICE_ACCOUNT_TOKEN`, `AUTH_OP_ENVIRONMENT_ID`,
`WORKER_OP_SERVICE_ACCOUNT_TOKEN`, `WORKER_OP_ENVIRONMENT_ID`) no arquivo da sessão, pelo editor, ao lado do par antigo
([onepassword.md](./onepassword.md#criar-os-dois-environments-e-os-dois-acessos), passos 4 e 5).

**Confira:** num terminal novo, `pnpm secrets:check` mostra `faltam: nenhuma` para `auth_dev` e para `worker_dev`, sem o aviso
de par não definido. Numa worktree nova, o app sobe e o `admin@admin.com` entra.

**Voltar atrás:** tire as quatro variáveis novas do arquivo e abra um terminal novo. O par antigo volta a valer.

## 4. Passar o transcritor e o pipeline para os acessos próprios

**Faça**, no computador de casa, o que está em [README do transcritor, passo 4](../../apps/transcriber/README.md) e em
[relato do deploy](./pipeline-local.md#relato-do-deploy-ao-braid): cada um com o seu `op.env` em `chmod 600`
(`~/.config/braid-transcriber/op.env` e `~/.config/braid-pipeline/op.env`), escrito pelo editor. A chave de dispositivo de
cada um pode ser a de hoje, copiada no aplicativo; se emitir uma nova, revogue a antiga só depois de conferir.

**Confira**, na cópia principal (só nomes):

```bash
( set -a; . ~/.config/braid-transcriber/op.env; ONEPASSWORD_SCOPE=transcriber-runtime pnpm secrets:check )
( set -a; . ~/.config/braid-pipeline/op.env; ONEPASSWORD_SCOPE=pipeline-runtime pnpm secrets:check )
systemctl --user restart braid-transcriber
journalctl --user -u braid-transcriber --since "5 minutes ago"
```

O log não pode dizer `usando o Environment antigo`. Peça uma transcrição em produção e veja o próximo deploy aparecer em
Execuções.

**Voltar atrás:** apague o `op.env` do serviço e reinicie-o. Enquanto o #461 não entrar, ele volta a usar o par antigo da
sessão.

## Ponto de merge do #461

O último ticket desta spec (#461) remove o caminho antigo: os Secrets passam a ser obrigatórios. **Publicado antes de os
passos 1 a 4 estarem conferidos, ele derruba a produção.** Merge só com tudo isto:

- [ ] passos 1 a 4 feitos e conferidos, em produção e no computador de casa;
- [ ] da spec #431: o #470 no ar (saem `AUTH_INTERNAL_SERVICE_KEY`, o segredo do token de execução, o mestre dos
  computadores, o token do controlador e os do MCP);
- [ ] da spec #432: o #458 no ar (saem o Bonsai e o que ele pedia);
- [ ] da spec #434: o #487 no ar (nenhuma chave de provedor ou de serviço vem mais do ambiente). Antes de publicá-lo, cada
  pessoa salva as próprias chaves no vault e religa as contas do Composio;
- [ ] da spec #435: o par do vault em produção (passos 2.3 e 2.4) e o `COMPOSIO_API_KEY` fora do ambiente;
- [ ] no PR do #461, a sua confirmação de que a troca foi feita.

Enquanto aquelas specs não entrarem, as variáveis delas continuam só no Environment antigo. São, portanto, **duas
publicações**: uma sem o #461 (passo 2) e outra com ele. Numa versão só, não há como conferir cada serviço antes nem voltar
ao caminho antigo.

## 5. Depois do #461: revogar o acesso antigo e apagar o Environment antigo

Publique o #461 e confira login, chat, uma transcrição e um deploy antes de começar. Faça em duas partes, com alguns dias
entre elas.

### 5.1 Revogar

**Faça:**

1. No 1Password, apague as Service Accounts dos Environments antigos (a de produção e a de desenvolvimento).
2. No servidor, confira que nada mais pede o Secret antigo (o esperado é `0`) e remova-o, com o arquivo do token:

   ```bash
   kubectl -n braid get deployments -o yaml | grep -c onepassword-loader
   kubectl -n braid delete secret onepassword-loader
   rm /opt/braid/private/onepassword-token
   ```

3. Tire `OP_ENVIRONMENT_ID` do `/opt/braid/env.sh`, e o par antigo (`OP_SERVICE_ACCOUNT_TOKEN`, `OP_ENVIRONMENT_ID`) do
   arquivo da sessão nos seus computadores, pelo editor.

**Confira:** `kubectl -n braid get secrets` não lista `onepassword-loader`; depois de um reinício do servidor os pods voltam
sozinhos; `pnpm secrets:check` num terminal novo, `pnpm secrets:push` e os dois serviços de casa funcionam.

**Voltar atrás:** crie uma Service Account nova para o Environment antigo, que ainda existe, e, numa versão anterior ao #461,
recrie o Secret ([caminho antigo](./onepassword.md#ambiente-de-produção-caminho-antigo)).

### 5.2 Apagar

**Faça:** no aplicativo, apague os Environments antigos.

**Confira:** a lista de Environments tem só os seis; rode de novo as conferências de 5.1.

**Voltar atrás:** **não há.** O Environment apagado não volta, e uma versão anterior ao #461 não sobe sem os valores dele.

**Os pacotes de backup antigos** continuam levando o token antigo, a chave do repositório, as senhas geradas e uma cópia da
`AUTH_KEY_ENCRYPTION_KEY`, que segue em uso. Guarde-os como segredo ou apague os que já têm um substituto ensaiado.
