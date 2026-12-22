# Troca para um segredo por serviço: o roteiro do dono

Sai o caminho antigo (um token de produção no servidor que abre um Environment inteiro) e entra o novo: um Environment por
serviço, um Secret por serviço e o 1Password lido só nos seus computadores ([ADR 0059](../adr/0059-um-secret-por-servico-enviado-do-computador-do-dono.md)).

Regras de todo o roteiro:

- siga em ordem, e só avance com a conferência do passo certa;
- um valor só é digitado ou copiado **dentro do aplicativo do 1Password** ou num arquivo seu, pelo editor. Nenhum comando
  recebe um valor, e nenhuma conferência mostra um: só nomes;
- **não apague nem altere variável nos Environments antigos antes do passo 5.** É deles que se volta atrás. Vale também
  para o que o runbook de outra spec mandar apagar no 1Password;
- **prazo:** a publicação do passo 2.1 precisa acontecer antes de **20/01/2027**, quando o 1Password remove a leitura que a
  versão hoje no ar usa (#450). Depois dessa data não há volta para uma release anterior ao #450: ela não lê mais o
  Environment.

| Passo | Onde | Precisa do código no ar |
| --- | --- | --- |
| 1. Criar os Environments e os acessos | aplicativo do 1Password | não |
| 2. Publicar, enviar os segredos e conferir | seu computador e servidor | uma publicação **com** o #460 e **sem** o #461 |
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
| `worker_prod` | `VAULT_PRIVATE_KEY`, `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_VISION_MODEL` (`deepseek/deepseek-v4.1-flash-1214`), `FREE_REQUEST_LIMIT` | a privada é nova ([o par do vault](./onepassword.md#o-par-de-chaves-do-vault), passos 1 e 2, sem o envio ainda); a chave do modelo é a de produção | não |
| `auth_dev` | `AUTH_KEY_ENCRYPTION_KEY`, `ADMIN_PASSWORD` | os do Environment de desenvolvimento antigo | uma, só leitura |
| `worker_dev` | as quatro de `worker_prod` | valores **próprios** de desenvolvimento | uma, só leitura |
| `transcriber_prod` | `TRANSCRIBER_DEVICE_KEY`, `HF_TOKEN` | os de hoje ([README](../../apps/transcriber/README.md)) | uma, só leitura |
| `pipeline_prod` | `DEPLOY_REPORT_DEVICE_KEY` | a de hoje ([runbook](./pipeline-local.md#relato-do-deploy-ao-braid)) | uma, só leitura |

Cada Service Account lê um Environment e mais nada. Anote o id de cada um com **Manage environment > Copy environment ID**.

**Confira**, no aplicativo, que os seis existem, um de cada nome, com aquelas variáveis e nenhuma a mais, com os valores
ocultos. A conferência que vale é a dos passos seguintes: o envio e o carregador dizem, por nome, o que falta ou sobra.

**Voltar atrás:** apague os Environments e as Service Accounts novos. Nada os lê ainda.

## 2. Publicar, enviar os segredos e conferir cada serviço

### O que vai nessa versão

- **Com o #460.** O deploy faz um backup com o script do commit que está publicando, antes de aplicar os manifests: com o
  #460, esse pacote já sai sem segredos.
- **Sem o #461.**
- **O #470 vai junto com o #419**, como você decidiu na #431. A ordem de aplicação dentro da versão está no runbook dele.
- **O #487 pede escolha sua.** Cada pessoa precisa salvar as próprias chaves no Vault antes dele, e o Vault chega nesta
  versão. Se o #487 for junto, ninguém consegue salvar antes: o que usa a chave da pessoa fica parado até ela salvar, depois
  do passo 2.4. Para não parar, publique o #487 numa versão posterior a este passo.

### Antes de publicar

Juntar o #419 na `main` já publica ([pipeline local](./pipeline-local.md)): faça estas conferências antes do merge.

- No Environment de produção **antigo**, confira que existem `AUTH_ISSUER`, `AUTH_AUDIENCE`, `AUTH_PUBLIC_URL`,
  `AUTH_WEB_APP_URL`, `API_SERVICE_URL`, `NODE_ENV`, `BACKEND_URL` e `AUTH_SERVICE_URL`. A versão nova não os lê de lá, mas
  uma versão anterior à separação dos segredos (#451) só sobe com eles. Falta algum, acrescente-o no aplicativo.
- No servidor continuam `/opt/braid/private/onepassword-token` e o `OP_ENVIRONMENT_ID` no `/opt/braid/env.sh`.
- No Environment de produção **antigo**, confira que existem `AGENT_BOX_MASTER_SECRET` e `BOX_CONTROLLER_TOKEN`. São **novos e
  obrigatórios** nesta versão, por causa dos computadores das pessoas ([primeira publicação](./agent-box.md#first-publication)):
  - **os dois com 32 caracteres ou mais**; gere cada um no próprio aplicativo (o gerador de senhas, ou `openssl rand -hex 32`,
    64 caracteres) e **o mestre tem de ser diferente do `AGENT_RUN_TOKEN_SECRET`**. Valor curto derruba a subida, e não só os
    computadores: um `BOX_CONTROLLER_TOKEN` com menos de 32 caracteres impede o **auth** de subir (ninguém entra), e um mestre
    com menos de 32, ou igual ao `AGENT_RUN_TOKEN_SECRET`, impede o container `worker` (e o controlador) de subir;
  - sem os dois (ausentes, não curtos), o controlador dos computadores não sobe (o deploy avisa e segue) e ninguém tem
    computador; o auth guarda os pedidos até ele existir;
  - **confira**, no servidor, com o token de **produção** (só nomes). O par `OP_SERVICE_ACCOUNT_TOKEN`/`OP_ENVIRONMENT_ID` do
    arquivo da sessão do seu computador é o do Environment de desenvolvimento antigo: não prova nada sobre a produção. O
    comando é o de [validar o ambiente de produção](./onepassword.md#ambiente-de-produção-caminho-antigo), com o escopo que
    exige os dois nomes (é o mesmo que o runbook do 1Password manda rodar no servidor, na cópia `/opt/braid/src`, com o Node e as
    dependências instalados):

    ```bash
    cd /opt/braid/src
    OP_SERVICE_ACCOUNT_TOKEN="$(sudo cat /opt/braid/private/onepassword-token)" \
      OP_ENVIRONMENT_ID="$OP_ENVIRONMENT_ID" \
      ONEPASSWORD_SCOPE=box-controller-runtime node scripts/onepassword/check.mjs
    ```

    (é o `pnpm secrets:check` com o escopo `box-controller-runtime`; no seu computador só vale se o seu par for o de produção).
    O esperado é `faltam: nenhuma` e `acesso confirmado`. Essa conferência só vê **se o nome existe e não está vazio**: o
    tamanho (32 ou mais) e a diferença do `AGENT_RUN_TOKEN_SECRET` você confere no aplicativo, com os valores ocultos. Quem
    aplica o tamanho é a subida do auth, do controlador e do worker.
  - Os dois saem do ambiente só no #470 (ponto de merge do #461).
- No Environment de produção **antigo**, confira que `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_VISION_MODEL` e `FREE_REQUEST_LIMIT` existem, com
  valor (os mesmos de `worker_prod`, sem imprimir): até o 2.3 é de lá que o worker os lê, e a roteadora e a conferência de conteúdo dependem
  deles. Depois que a versão estiver no ar, apague as variáveis do modelo local listadas no
  [passo do dono da ADR 0062](../adr/0062-sanitizador-e-modelo-barato-na-nuvem.md#passo-do-dono).
- No seu computador: 1Password CLI **2.42.0 ou mais nova** (`op --version`) com a integração do aplicativo ligada, e
  `BRAID_VPS_ADMIN_HOST` no `.env.local` ([detalhes](./onepassword.md#um-secret-por-serviço-pnpm-secretspush)).
- No servidor, anote o commit no ar, as migrations que a versão traz e a revisão de cada Deployment. É o que a volta usa. O
  commit a publicar você dá pelo SHA completo (a ponta do PR ou, depois do merge, o da `main`); nenhum nome de branch entra,
  porque a branch de integração some depois do merge:

  ```bash
  cat /opt/braid/release.env
  cd /opt/braid/src
  source /opt/braid/release.env
  read -rp "Commit a publicar (SHA completo): " NEXT
  GIT_SSH_COMMAND="ssh -i /opt/braid/private/github-deploy -o IdentitiesOnly=yes" git fetch origin "$NEXT"
  git diff --name-only --diff-filter=A "$SHA" "$NEXT" -- '*/migrations/*.sql'
  for app in api auth web mcp; do echo "== $app"; kubectl -n braid rollout history "deployment/$app" | tail -3; done
  ```

  Se o `fetch` recusar o SHA, use `git fetch origin pull/<número do PR>/head`, que também sobrevive à branch apagada.

### 2.1 Publicar

**Faça:** junte o #419 na `main` (publicar é uma autorização sua). O `onepassword-loader` continua valendo. Faça os passos
2.2 e 2.3 em seguida: até o 2.3, o worker só tem a `FREE_MODEL_API_KEY` se ela estiver no Environment antigo, e sem ela o
conteúdo de fora (web, MCPs externos, navegador, arquivos do computador e Gmail) não chega ao agente.

**Confira:** `kubectl -n braid get pods` sem reinícios, login e uma tarefa nova. A cópia do backup instalada no servidor não
se atualiza sozinha; reinstale-a, faça um backup e guarde esse pacote sem segredos fora do servidor:

```bash
sudo install -m 0750 -o root -g root /opt/braid/src/ops/production/backup.sh /opt/braid/bin/backup.sh
sudo /opt/braid/bin/backup.sh
```

**Voltar atrás.** Se a lista de migrations que você anotou estiver vazia, volte as imagens e os manifests como no
[passo 21](./deploy-k3s.md#21-atualizar-o-código-e-voltar-à-imagem-anterior). Se não estiver (esta release traz
migrations nos três bancos), **`rollout undo` e `braid-deploy <commit anterior>` não voltam sozinhos**: a imagem anterior não
sobe sobre o banco migrado, ela recusa um banco mais novo. O primeiro caminho é corrigir para frente. Só sem correção volte, e
**o que foi gravado desde a publicação se perde** (tarefas, conversas, logins, chaves salvas no Vault):

1. Pare quem grava nos bancos: `kubectl -n braid scale deployment/api deployment/auth --replicas=0`, e espere os pods saírem.
2. Ponha os três bancos (`api.sqlite` e `agents.sqlite` do volume `api-data`, `auth.sqlite` do `auth-data`) como estavam antes, com
   o `ops/production/rollback-data.sh`. O roteiro, com os comandos (abrir o pacote que o deploy fez antes de aplicar, rodar o
   script, apagar o que abriu), está em
   [Migration que falha na subida, "Voltar à release anterior"](./deploy-k3s.md#migration-que-falha-na-subida-api-ou-auth-reiniciando);
   use o commit que você anotou como release de volta. O script só troca com os três conferidos: `integrity_check` e
   `schema_migrations` de cada um contra as migrations desse commit, guardando os bancos atuais em `guardado-<carimbo>/`.
3. Volte cada Deployment à revisão que você anotou, que traz o manifesto junto, e suba:

   ```bash
   for app in api auth web mcp; do
     read -rp "Revisão anterior de $app: " N
     kubectl -n braid rollout undo "deployment/$app" --to-revision="$N"
   done
   kubectl -n braid scale deployment/api deployment/auth --replicas=1
   for app in api auth web mcp; do kubectl -n braid rollout status "deployment/$app" --timeout=300s; done
   ```

4. Se a release anterior não tinha os computadores, desligue os que a versão criou. O auth antigo não os pausa, e eles não
   têm revisão para voltar. Os volumes ficam:

   ```bash
   kubectl -n braid scale deployment/box-controller --replicas=0
   kubectl -n braid-boxes scale deployment --all --replicas=0
   kubectl -n braid-boxes get deployments   # todos 0/0
   ```

   Nunca rode `kubectl delete -f` no `box-controller.yaml`: ele apaga os arquivos das pessoas. Se a release anterior já os
   tinha, faça o que o [passo 21](./deploy-k3s.md#21-atualizar-o-código-e-voltar-à-imagem-anterior) diz para eles.

Prefira este `rollout undo` a um `braid-deploy` do commit antigo: o deploy antigo roda o `backup.sh` antigo, que põe todos os
Secrets do namespace no pacote, `worker-secrets` inclusive. Uma release anterior ao #451 precisa ainda das oito variáveis
acima no Environment antigo, do arquivo do token e do `OP_ENVIRONMENT_ID`. A pasta das skills e dos agentes
(`/data/agent-files`) não é mexida pela volta. A troca dos bancos foi testada com `kubectl` de mentira e ensaiada em contêineres
descartáveis, **não num cluster**.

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

**Voltar atrás**, no servidor (**só enquanto o #461 não estiver no ar**: o serviço volta a ler o Environment antigo; depois dele, apagar o Secret derruba o serviço):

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

**Voltar atrás**, no servidor (também só antes do #461):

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

Trocar esse par mais tarde é outro roteiro, com ordem própria: [trocar o par do vault](./onepassword.md#trocar-o-par-do-vault).

Web e MCP não têm segredo próprio: não há o que enviar.

## 3. Passar o desenvolvimento para `auth_dev` e `worker_dev`

**Faça:** ponha os quatro pares (`AUTH_OP_SERVICE_ACCOUNT_TOKEN`, `AUTH_OP_ENVIRONMENT_ID`,
`WORKER_OP_SERVICE_ACCOUNT_TOKEN`, `WORKER_OP_ENVIRONMENT_ID`) no arquivo da sessão, pelo editor, ao lado do par antigo
([onepassword.md](./onepassword.md#criar-os-dois-environments-e-os-dois-acessos), passos 4 e 5).

**Confira:** num terminal novo, `pnpm secrets:check` mostra `faltam: nenhuma` para `auth_dev` e para `worker_dev`, sem o aviso
de par não definido. Numa worktree nova, o app sobe e o `admin@admin.com` entra.

**Voltar atrás:** tire as quatro variáveis novas do arquivo e abra um terminal novo. O par antigo volta a valer, até o #461 entrar: depois dele nada o aceita, e é o par novo que falta que a mensagem aponta.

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
  computadores, o token do controlador e o `MCP_TOKEN`; o dono da máquina deixa de ser um id: é o usuário da chave de acesso que o `.env.local` guarda, ADR 0070);
- [ ] da spec #432: o #458 no ar (o modelo local sai de vez, com o que ele pedia, ADR 0062);
- [ ] da spec #434: o #487 no ar (nenhuma chave de provedor ou de serviço vem mais do ambiente), com cada pessoa já com as
  próprias chaves salvas no vault e as contas do Composio religadas;
- [ ] da spec #435: o par do vault em produção (passos 2.3 e 2.4) e o #476 no ar (o `COMPOSIO_API_KEY` sai do ambiente),
  com cada pessoa já com a própria chave do Composio no Vault e as contas religadas no projeto dela (as contas do projeto antigo
  não vêm junto; apagá-las, e a chave antiga, é passo do dono);
- [ ] a sua conta tem o papel `admin`: quem edita skills e agentes passa a ser quem o tem (a variável `AGENT_CONFIG_OWNER_USER_ID` sai no #461), e sem o papel as telas de configuração do agente respondem 403;
- [ ] no PR do #461, a sua confirmação de que a troca foi feita.

Enquanto aquelas specs não entrarem, as variáveis delas continuam só no Environment antigo. O #461 é sempre uma **segunda
publicação**, depois da do passo 2: numa versão só, não há como conferir cada serviço antes nem voltar ao caminho antigo.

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

3. O PostgreSQL antigo saiu do deploy e do backup (#461). Se o cluster ainda tiver o `postgres` (StatefulSet, Service e volume) ou o
   Secret `postgres-env`, confira que nada os usa e remova-os: `kubectl -n braid delete secret postgres-env` e o resto, com o
   cuidado de guardar antes um `pg_dump` se quiser o banco. O repositório não os apaga.
4. Tire `OP_ENVIRONMENT_ID` do `/opt/braid/env.sh`, e o par antigo (`OP_SERVICE_ACCOUNT_TOKEN`, `OP_ENVIRONMENT_ID`) do
   arquivo da sessão nos seus computadores, pelo editor.

**Confira:** `kubectl -n braid get secrets` não lista `onepassword-loader`; depois de um reinício do servidor os pods voltam
sozinhos; `pnpm secrets:check` num terminal novo, `pnpm secrets:push` e os dois serviços de casa funcionam.

**Voltar atrás:** crie uma Service Account nova para o Environment antigo, que ainda existe, e, numa versão anterior ao #461,
recrie o Secret `onepassword-loader` como o `onepassword.md` daquele commit descreve (o caminho antigo não está mais neste
runbook).

### 5.2 Apagar

**Faça:** no aplicativo, apague os Environments antigos.

**Confira:** a lista de Environments tem só os seis; rode de novo as conferências de 5.1.

**Voltar atrás:** **não há.** O Environment apagado não volta, e uma versão anterior ao #461 não sobe sem os valores dele.

**Os pacotes de backup antigos** (feitos pelo `backup.sh` anterior ao #460) continuam levando o token antigo, a chave do
repositório, as senhas geradas e a passphrase. Um pacote antigo feito depois de um `pnpm secrets:push` leva também
`auth-secrets` e `worker-secrets` (a `AUTH_KEY_ENCRYPTION_KEY`, a `VAULT_PRIVATE_KEY` e a `FREE_MODEL_API_KEY`, que seguem
em uso); o ConfigMap `api-config` não vai, e não é segredo. Guarde-os como segredo ou apague os que já têm um substituto
ensaiado. [Trocar o par do vault](./onepassword.md#trocar-o-par-do-vault) não os torna inofensivos: a privada que vai num
pacote abre o banco que vai junto.
