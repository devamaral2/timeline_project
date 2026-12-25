# Troca para um segredo por serviço: o roteiro do dono

Sai o caminho antigo (um token de produção no servidor que abre um Environment inteiro) e entra o novo: um Environment por
serviço, um Secret por serviço e o 1Password lido só nos seus computadores ([ADR 0059](../adr/0059-um-secret-por-servico-enviado-do-computador-do-dono.md)).
É **uma publicação só**, a do #419: ela já não tem o caminho antigo, então os Secrets precisam estar no cluster **antes** dela.

Regras de todo o roteiro:

- siga em ordem, e só avance com a conferência do passo certa;
- um valor só é digitado ou copiado **dentro do aplicativo do 1Password** ou num arquivo seu, pelo editor. Nenhum comando
  recebe um valor, e nenhuma conferência mostra um: só nomes;
- **não apague nem altere variável nos Environments antigos antes do passo 6.** É deles que se volta atrás. Vale também
  para o que o runbook de outra spec mandar apagar no 1Password;
- **prazo:** a publicação precisa acontecer antes de **20/01/2027**, quando o 1Password remove a leitura que a versão hoje
  no ar usa (#450). Depois dessa data não há volta para uma release anterior ao #450: ela não lê mais o Environment.

| Passo | Onde | Precisa do #419 no ar |
| --- | --- | --- |
| 1. Criar os Environments e os acessos | aplicativo do 1Password | não |
| 2. Preparar, publicar e conferir | seu computador e servidor | é a publicação |
| 3. Cada pessoa salva as próprias chaves | tela do Vault | sim |
| 4. Desenvolvimento em `auth_dev`, `api_dev` e `worker_dev` | seu computador | na sua cópia principal |
| 5. Transcritor e pipeline com acesso próprio | computador de casa | na sua cópia principal |
| 6. Depois de estável: revogar o acesso antigo e apagar o Environment antigo | 1Password, servidor e computadores | sim |

## 1. Criar e preencher os Environments novos

**Faça**, no aplicativo do 1Password (**Developer > View Environments**), com estes nomes e exatamente estas variáveis
([a lista fechada](./onepassword.md#a-lista-fechada)):

| Environment | Variáveis | De onde vem cada valor | Service Account |
| --- | --- | --- | --- |
| `auth_prod` | `AUTH_KEY_ENCRYPTION_KEY` | **o mesmo valor** do Environment de produção antigo | não: você aprova no aplicativo |
| `api_prod` | `VAULT_PUBLIC_KEY` | a pública do par novo do vault, que `pnpm vault:setup prod` grava junto com a privada em `worker_prod` ([o par do vault](./onepassword.md#o-par-de-chaves-do-vault); sem o envio ainda) | não |
| `worker_prod` | `VAULT_PRIVATE_KEY`, `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_VISION_MODEL` (`deepseek/deepseek-v4.1-flash-1214`), `FREE_REQUEST_LIMIT` | a privada do mesmo par; a chave do modelo é a de produção | não |
| `auth_dev` | `AUTH_KEY_ENCRYPTION_KEY`, `ADMIN_PASSWORD` | os do Environment de desenvolvimento antigo | uma, só leitura |
| `api_dev` | a de `api_prod` | valor **próprio** de desenvolvimento | uma, só leitura |
| `worker_dev` | as cinco de `worker_prod` | valores **próprios** de desenvolvimento | uma, só leitura |
| `transcriber_prod` | `TRANSCRIBER_DEVICE_KEY`, `HF_TOKEN` | os de hoje ([README](../../apps/transcriber/README.md)) | uma, só leitura |
| `pipeline_prod` | `DEPLOY_REPORT_DEVICE_KEY` | a de hoje ([runbook](./pipeline-local.md#relato-do-deploy-ao-braid)) | uma, só leitura |

Cada Service Account lê um Environment e mais nada. Anote o id de cada um com **Manage environment > Copy environment ID**.

**Confira**, no aplicativo, que os oito existem, um de cada nome, com aquelas variáveis e nenhuma a mais, com os valores
ocultos. A conferência que vale é a dos passos seguintes: o envio e o carregador dizem, por nome, o que falta ou sobra.

**Voltar atrás:** apague os Environments e as Service Accounts novos. Nada os lê ainda.

## 2. Preparar, publicar e conferir

### O que vai nessa versão

- Tudo das specs #430 a #436 numa versão só. Não há convivência entre o jeito antigo e o novo.
- O deploy faz um backup com o script do commit que está publicando, antes de aplicar os manifests, e esse pacote já sai sem
  segredos.
- **Há alguns segundos de 401:** a API nova só aceita pedido assinado pelo auth novo, e os dois reiniciam juntos
  ([ADR 0070](../adr/0070-saem-os-segredos-combinados.md)).
- **O que usa a chave de cada pessoa para até ela salvar a dela** (passo 3). O chat ainda tem o uso grátis, com limite. As
  contas do Composio precisam ser religadas.

### Antes de publicar

Juntar o #419 na `main` já publica ([pipeline local](./pipeline-local.md)): faça estas conferências antes do merge.

- No Environment de produção **antigo**, confira que existem `AUTH_ISSUER`, `AUTH_AUDIENCE`, `AUTH_PUBLIC_URL`,
  `AUTH_WEB_APP_URL`, `API_SERVICE_URL`, `NODE_ENV`, `BACKEND_URL` e `AUTH_SERVICE_URL`. A versão nova não os lê de lá, mas
  uma versão anterior à separação dos segredos (#451) só sobe com eles. Falta algum, acrescente-o no aplicativo.
- No servidor continuam `/opt/braid/private/onepassword-token` e o `OP_ENVIRONMENT_ID` no `/opt/braid/env.sh`.
- A sua conta tem o papel `admin`: quem edita skills e agentes passa a ser quem o tem, e sem o papel as telas de
  configuração do agente respondem 403.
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

**Envie os segredos**, numa cópia da branch do #419 (a `main` ainda não tem o comando), e aprove no aplicativo:

```bash
pnpm secrets:push auth
pnpm secrets:push api
pnpm secrets:push worker
```

A release que está no ar não lê nenhum dos dois Secrets, então enviar antes não muda o comportamento dela. O `auth` mostra
`AUTH_KEY_ENCRYPTION_KEY: novo` e `auth pronto`. O `api` grava o ConfigMap e mostra `api pronto`. O `worker` lista as variáveis
e **termina com `worker não ficou pronto`**: o cluster ainda não tem o Deployment `worker` (ele nasce nesta release, ADR 0071).
Os valores já ficaram no cluster, e o passo 2.2 repete o envio. No servidor, confira que os dois existem e que a cifra está ativa:

```bash
kubectl -n braid get secret auth-secrets worker-secrets
sudo k3s secrets-encrypt status   # Encryption Status: Enabled
```

Web e MCP não têm segredo próprio: não há o que enviar.

### 2.1 Publicar

**Faça:** junte o #419 na `main` (publicar é uma autorização sua).

**Confira:** `kubectl -n braid get pods` sem reinícios, login e uma tarefa nova. Se um container ficar em
`CreateContainerConfigError`, falta o Secret dele: rode o `secrets:push` do serviço que o deploy indicar. A cópia do backup
instalada no servidor não se atualiza sozinha; reinstale-a, faça um backup e guarde esse pacote sem segredos fora do
servidor:

```bash
sudo install -m 0750 -o root -g root /opt/braid/src/ops/production/backup.sh /opt/braid/bin/backup.sh
sudo /opt/braid/bin/backup.sh
```

**Voltar atrás.** Se a lista de migrations que você anotou estiver vazia, volte as imagens e os manifests como no
[passo 21](./deploy-k3s.md#21-atualizar-o-código-e-voltar-à-imagem-anterior). Se não estiver (esta release traz
migrations nos três bancos), **`rollout undo` e `braid-deploy <commit anterior>` não voltam sozinhos**: a imagem anterior não
sobe sobre o banco migrado, ela recusa um banco mais novo. O primeiro caminho é corrigir para frente. Só sem correção volte, e
**o que foi gravado desde a publicação se perde** (tarefas, conversas, logins, chaves salvas no Vault):

1. Pare quem grava nos bancos: `kubectl -n braid scale deployment/api deployment/worker deployment/auth --replicas=0`, e espere os pods saírem.
2. Ponha os três bancos (`api.sqlite` e `agents.sqlite` do volume `api-data`, `auth.sqlite` do `auth-data`) como estavam antes, com
   o `ops/production/rollback-data.sh`. O roteiro, com os comandos (abrir o pacote que o deploy fez antes de aplicar, rodar o
   script, apagar o que abriu), está em
   [Migration que falha na subida, "Voltar à release anterior"](./deploy-k3s.md#migration-que-falha-na-subida-api-ou-auth-reiniciando);
   use o commit que você anotou como release de volta. O script só troca com os três conferidos: `integrity_check` e
   `schema_migrations` de cada um contra as migrations desse commit, guardando os bancos atuais em `guardado-<carimbo>/`.
3. Se a release de volta é anterior ao [mapa da rede](../rede-do-cluster.md) (ADR 0086), apague as regras dele antes: as
   conversas daquela release podem não estar no mapa. A próxima publicação as recoloca:

   ```bash
   kubectl -n braid delete networkpolicy -l braid.dev/rede=mapa
   ```

4. Volte cada Deployment à revisão que você anotou, que traz o manifesto junto, e suba:

   ```bash
   for app in api auth web mcp; do
     read -rp "Revisão anterior de $app: " N
     kubectl -n braid rollout undo "deployment/$app" --to-revision="$N"
   done
   kubectl -n braid scale deployment/api deployment/auth --replicas=1
   for app in api auth web mcp; do kubectl -n braid rollout status "deployment/$app" --timeout=300s; done
   # a release anterior à 0071 não tem o Deployment worker: se ele existir, deixe-o parado
   kubectl -n braid get deployment worker --ignore-not-found -o name | xargs -r kubectl -n braid scale --replicas=0
   ```

5. Se a release anterior não tinha os computadores, desligue os que a versão criou. O auth antigo não os pausa, e eles não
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

### 2.2 Conferir cada serviço

**Faça**, no seu computador:

```bash
pnpm secrets:push auth     # igual, e Nada mudou
pnpm secrets:push api      # igual, reinicia o que ficou pendente: api pronto
pnpm secrets:push worker   # igual, reinicia o que ficou pendente: worker pronto
```

**Confira**, no servidor (a resposta é só `presente` ou `ausente`):

```bash
kubectl -n braid exec deploy/auth -- sh -c 'test -n "$AUTH_KEY_ENCRYPTION_KEY" && echo presente || echo ausente'
kubectl -n braid exec deploy/worker -- sh -c 'test -n "$VAULT_PRIVATE_KEY" && echo presente || echo ausente'
kubectl -n braid exec deploy/api -c api -- sh -c 'test -n "$VAULT_PRIVATE_KEY" && echo presente || echo ausente'
kubectl -n braid exec deploy/api -c api -- sh -c 'test -n "$FREE_MODEL" && echo presente || echo ausente'
kubectl -n braid exec deploy/api -c api -- sh -c 'test -n "$VAULT_PUBLIC_KEY" && echo presente || echo ausente'
```

Esperado, nesta ordem: `presente`, `presente`, `ausente`, `ausente`, `presente`. Mande uma mensagem no chat e veja a
resposta. Se o auth não voltar, ou o login falhar, a `AUTH_KEY_ENCRYPTION_KEY` de `auth_prod` não é a mesma do Environment
antigo: corrija no aplicativo e envie de novo.

Trocar o par do vault mais tarde é outro roteiro, com ordem própria: [trocar o par do vault](./onepassword.md#trocar-o-par-do-vault).

## 3. Cada pessoa salva as próprias chaves

**Faça:** cada pessoa salva na tela do Vault as chaves dos provedores e serviços que usa, e religa as contas do Composio no
projeto dela. As contas do projeto antigo não vêm junto; apagá-las, e a chave antiga, é passo seu.

**Confira:** cada chave salva passa a conferida (é também o que prova o par do vault inteiro).

**Voltar atrás:** apague a chave na tela do Vault.

## 4. Passar o desenvolvimento para `auth_dev`, `api_dev` e `worker_dev`

**Faça:** ponha os três pares (`AUTH_OP_SERVICE_ACCOUNT_TOKEN`, `AUTH_OP_ENVIRONMENT_ID`,
`API_OP_SERVICE_ACCOUNT_TOKEN`, `API_OP_ENVIRONMENT_ID`, `WORKER_OP_SERVICE_ACCOUNT_TOKEN`, `WORKER_OP_ENVIRONMENT_ID`) no arquivo da sessão, pelo editor
([onepassword.md](./onepassword.md#criar-os-environments-e-os-acessos), passos 4 e 5). Pode deixar pronto antes da
publicação: a versão antiga não os lê. Se quiser o Claude Code local, crie uma chave de acesso ([como](./mcp.md#1-criar-a-chave)) e
ponha-a em `BRAID_OWNER_ACCESS_KEY` no `.env.local`.

**Confira:** num terminal novo, `pnpm secrets:check` mostra `faltam: nenhuma` para `auth_dev`, `api_dev` e `worker_dev`, sem o aviso
de par não definido. Numa worktree nova, o app sobe e o `admin@admin.com` entra.

**Se faltar:** a versão nova só lê o par novo, e a mensagem aponta o que falta.

## 5. Passar o transcritor e o pipeline para os acessos próprios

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

**Voltar atrás:** corrija o `op.env` do serviço e reinicie-o.

## 6. Depois de estável: revogar o acesso antigo e apagar o Environment antigo

Confira login, chat, uma transcrição e um deploy antes de começar. Faça em duas partes, com alguns dias entre elas: enquanto
o passo 6.1 não for feito, ainda dá para voltar à release anterior.

### 6.1 Revogar

**Faça:**

1. No 1Password, apague as Service Accounts dos Environments antigos (a de produção e a de desenvolvimento).
2. No servidor, confira que nada mais pede o Secret antigo (o esperado é `0`) e remova-o, com o arquivo do token:

   ```bash
   kubectl -n braid get deployments -o yaml | grep -c onepassword-loader
   kubectl -n braid delete secret onepassword-loader
   rm /opt/braid/private/onepassword-token
   ```

3. O PostgreSQL antigo saiu do deploy e do backup. Se o cluster ainda tiver o `postgres` (StatefulSet, Service e volume) ou o
   Secret `postgres-env`, confira que nada os usa e remova-os: `kubectl -n braid delete secret postgres-env` e o resto, com o
   cuidado de guardar antes um `pg_dump` se quiser o banco. O repositório não os apaga.
4. Tire `OP_ENVIRONMENT_ID` do `/opt/braid/env.sh`, e o par antigo (`OP_SERVICE_ACCOUNT_TOKEN`, `OP_ENVIRONMENT_ID`) do
   arquivo da sessão nos seus computadores, pelo editor.

**Confira:** `kubectl -n braid get secrets` não lista `onepassword-loader`; depois de um reinício do servidor os pods voltam
sozinhos; `pnpm secrets:check` num terminal novo, `pnpm secrets:push` e os dois serviços de casa funcionam.

**Voltar atrás:** crie uma Service Account nova para o Environment antigo, que ainda existe, e, numa versão anterior ao #419,
recrie o Secret `onepassword-loader` como o `onepassword.md` daquele commit descreve (o caminho antigo não está mais neste
runbook).

### 6.2 Apagar

**Faça:** no aplicativo, apague os Environments antigos.

**Confira:** a lista de Environments tem só os oito; rode de novo as conferências de 6.1.

**Voltar atrás:** **não há.** O Environment apagado não volta, e uma versão anterior ao #419 não sobe sem os valores dele.

**Os pacotes de backup antigos** (feitos pelo `backup.sh` anterior ao #460) continuam levando o token antigo, a chave do
repositório, as senhas geradas e a passphrase. Um pacote antigo feito depois de um `pnpm secrets:push` leva também
`auth-secrets` e `worker-secrets` (a `AUTH_KEY_ENCRYPTION_KEY`, a `VAULT_PRIVATE_KEY` e a `FREE_MODEL_API_KEY`, que seguem
em uso); o ConfigMap `api-config` não vai, e não é segredo. Guarde-os como segredo ou apague os que já têm um substituto
ensaiado. [Trocar o par do vault](./onepassword.md#trocar-o-par-do-vault) não os torna inofensivos: a privada que vai num
pacote abre o banco que vai junto.
