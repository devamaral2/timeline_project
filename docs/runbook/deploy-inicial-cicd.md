# Integrar a aplicação em produção aos Secrets por serviço e ao GitHub Actions

Este roteiro começa com a aplicação **já publicada e funcionando**: VPS, VPN,
k3s, Traefik, Cloudflare Tunnel, domínio e repositório GitHub já
existem. O trabalho aqui é levar as variáveis da aplicação para os Environments
de produção do 1Password (um por serviço, enviados ao cluster do computador do
dono) e configurar o deploy por GitHub Actions. Não recrie bancos, PVCs, namespaces, Tunnel ou
usuários da aplicação. O mobile não é implantado por este workflow.

Os comandos marcados **VPS** usam Bash em `sudo -i`; os marcados
**computador** rodam na sua máquina. Ajuste nomes de namespace, domínio e
caminhos se a instalação atual for diferente. O procedimento versionado espera
`/opt/braid`, namespace `braid`, repositório
`git@github.com:devamaral2/timeline_project.git` e deployments `web`,
`auth`, `api`. Confira isso antes de executar o primeiro deploy.

## 1. Inventariar a instalação atual

**VPS:** registre o estado antes da migração, sem imprimir valores de Secrets:

```bash
sudo -i
set -euo pipefail
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml
kubectl -n braid get deploy,svc,ingress,pvc
kubectl -n braid get secrets
kubectl -n braid get deploy web auth api -o yaml
kubectl -n braid get ingress api -o yaml
if test -d /opt/braid/src/.git; then
  git -C /opt/braid/src remote -v
  git -C /opt/braid/src status --short
fi
test -d /opt/braid/private
test -d /opt/braid/backups
```

Se `/opt/braid/src` ainda não existir, a clonagem está no passo 3. Se os
deployments atuais usam `api-env`, `auth-env`, `.env` ou
`/opt/braid/private/generated.env`, recupere os valores necessários e
compare-os com os bancos **antes** de alterar a aplicação. Guarde os valores
recuperados nos Environments do 1Password descritos em
[1Password](./onepassword.md). Mantenha os Secrets antigos até o novo rollout
estar saudável.

O fluxo de requisições esperado é `browser → Next → Auth → API`. O endereço
público `api.SEUDOMINIO`, se usado pelo mobile, também deve chegar ao
**Auth**. Verifique o backend do Ingress `api` agora. Se ele ainda aponta
para `api:3001`, planeje a troca para `auth:3002` **depois** do rollout do
novo Auth no passo 5. Trocar antes disso pode interromper o mobile. O Service
`api:3001` continua interno para o Auth.

## 2. Preparar os Environments de produção no 1Password

Cada serviço tem o próprio Environment e a própria Service Account de leitura
([1Password](./onepassword.md), [ADR 0059](../adr/0059-um-secret-por-servico-enviado-do-computador-do-dono.md)).
Em produção, o que serve ao cluster são **três** Environments, `auth_prod`,
`api_prod` e `worker_prod`. Eles ficam no **computador do dono**: o `pnpm secrets:push`
lê cada um e cria o Secret do serviço no cluster. A VPS não tem token do
1Password, nem em arquivo nem em Secret, e nenhuma imagem leva o SDK.

| Environment   | Variáveis                                                                | Vai ao cluster como |
| ------------- | ------------------------------------------------------------------------ | ------------------- |
| `auth_prod`   | `AUTH_KEY_ENCRYPTION_KEY`                                                | `auth-secrets`      |
| `api_prod`    | `VAULT_PUBLIC_KEY`                                                       | ConfigMap `api-config` |
| `worker_prod` | `VAULT_PRIVATE_KEY`, `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_VISION_MODEL`, `FREE_REQUEST_LIMIT` | `worker-secrets`    |

Cada variável é de um Environment só ([ADR 0071](../adr/0071-api-e-worker-em-dois-pods.md)): a API lê a oferta do uso grátis do `agents.db`, onde o worker a grava.

Endereços, portas, `NODE_ENV` e limites de senha **não** vão para o Environment:
vêm dos manifests versionados (`ops/production/apps.template.yaml`), e o endereço
público do web sai do `DOMAIN` da instalação (`https://web.DOMAIN`).

Não há segredo combinado entre API e Auth: a API só é alcançada pelo Auth (regra
de rede). A `AUTH_KEY_ENCRYPTION_KEY` existente deve ser preservada: trocá-la
pode impedir a leitura das chaves de assinatura atuais. Não copie chave de
provedor de modelo (cada pessoa salva as suas no Vault, #487). Não inclua
`ADMIN_PASSWORD`, que só existe no desenvolvimento.

O Web não lê Secret nenhum, nem em build: os destinos dele são versionados em
`apps/web/Dockerfile`. A API não consulta Auth: Auth valida a sessão, autoriza e
encaminha à API pela `API_SERVICE_URL` do manifesto.

**VPS:** confira se `/opt/braid/env.sh` contém `DOMAIN`. Nada mais dele diz
respeito ao 1Password.

```bash
source /opt/braid/env.sh
test -n "${DOMAIN:-}"
install -d -m 0700 /opt/braid/private
```

Os Secrets `auth-secrets` e `worker-secrets` são criados no passo 5, depois do
primeiro `kubectl apply`, pelo `pnpm secrets:push` no computador do dono.

## 3. Preparar a identidade de deploy na VPS

O workflow existente conecta por SSH e pede à VPS para publicar um SHA de
`main`. A VPS busca o código com uma **Deploy Key de leitura**, separada da
chave que o GitHub Actions usa para conectar. Se `/opt/braid/src` e a Deploy
Key já existem, valide-os e avance; não substitua chaves em uso.

**VPS, somente se a Deploy Key ainda não existir:**

```bash
test ! -e /opt/braid/private/github-deploy
ssh-keygen -t ed25519 -f /opt/braid/private/github-deploy -N '' -C timeline-vps-readonly
chmod 600 /opt/braid/private/github-deploy
cat /opt/braid/private/github-deploy.pub
```

No GitHub, adicione a chave pública em **Settings → Deploy keys**, com
**Allow write access** desmarcado. Confirme o fingerprint SSH de
`github.com` antes de aceitar a primeira conexão.

**VPS, se o clone ainda não existir:**

```bash
export GIT_SSH_COMMAND='ssh -i /opt/braid/private/github-deploy -o IdentitiesOnly=yes -o BatchMode=yes'
test ! -e /opt/braid/src
git clone git@github.com:devamaral2/timeline_project.git /opt/braid/src
git -C /opt/braid/src status --short
```

O deploy exige o clone limpo e o remote `origin` exatamente igual a
`git@github.com:devamaral2/timeline_project.git`. Os scripts
`ops/production/` e os dois workflows precisam estar publicados em
`main` antes do primeiro job de produção.

O backup automático executado **antes** de cada deploy espera os caminhos
abaixo. Confira os existentes. Se faltar um arquivo de versão, recupere a
versão realmente instalada; não preencha com um valor presumido.

```bash
source /opt/braid/env.sh
test -d /opt/braid/backups
test -d /opt/braid/k8s
test -r /opt/braid/k3s-version.txt
test -r /opt/braid/monitoring-version.txt
```

Se ainda não houver `backup-passphrase`, escolha uma passphrase nova,
guarde-a fora da VPS e crie o arquivo com permissão 600:

```bash
test ! -e /opt/braid/private/backup-passphrase
umask 077
read -rsp 'Nova passphrase do backup (já guardada fora da VPS): ' BACKUP_PASSPHRASE; echo
test -n "$BACKUP_PASSPHRASE"
printf '%s' "$BACKUP_PASSPHRASE" > /opt/braid/private/backup-passphrase
unset BACKUP_PASSPHRASE
chmod 600 /opt/braid/private/backup-passphrase
```

Confira `test -r /opt/braid/private/backup-passphrase` antes do deploy. Isso
não altera nenhum banco: a API e o auth guardam tudo em SQLite nos volumes dos
próprios pods ([ADR 0024](../adr/0024-api-em-sqlite-sem-orm.md)).

**VPS:** instale os comandos versionados como root. Execute após confirmar
que o checkout local contém a versão que irá publicar.

```bash
cd /opt/braid/src
test -z "$(git status --porcelain)"
install -d -m 0755 /opt/braid/bin
install -m 0750 -o root -g root ops/production/backup.sh /opt/braid/bin/backup.sh
install -m 0750 -o root -g root ops/production/check-auth-schema.sh /opt/braid/bin/check-auth-schema.sh
install -m 0750 -o root -g root ops/production/braid-deploy-wrapper.sh /opt/braid/bin/braid-deploy
install -m 0755 -o root -g root ops/production/ssh-deploy-entry.sh /opt/braid/bin/ssh-deploy-entry
bash ops/production/check-auth-schema.sh /opt/braid/src
```

Esses arquivos instalados não se atualizam sozinhos com o `git fetch` do
wrapper. Reinstale-os de forma controlada quando uma release mudar os scripts
de `ops/production/`. O template dos apps é lido do checkout no deploy.

## 4. Configurar GitHub Actions e o acesso SSH

**Computador:** gere uma chave dedicada ao Actions e copie apenas a pública
para a VPS. Guarde a privada para o Secret do Environment `production`.

```bash
ssh-keygen -t ed25519 -f "$HOME/.ssh/timeline-actions" -N '' -C timeline-actions
cat "$HOME/.ssh/timeline-actions.pub"
```

**VPS:** crie a conta de deploy se ela ainda não existir. Se já existir,
inspecione `authorized_keys` e `sudoers` antes de alterá-los. O comando
forçado aceita somente `sudo -n /opt/braid/bin/braid-deploy <SHA>`.

```bash
if ! id gha-deploy >/dev/null 2>&1; then
  useradd --system --home-dir /var/lib/gha-deploy --create-home --shell /bin/bash gha-deploy
fi
getent passwd gha-deploy
install -d -m 0700 -o gha-deploy -g gha-deploy /var/lib/gha-deploy/.ssh
test ! -e /var/lib/gha-deploy/.ssh/authorized_keys
read -rp 'Chave pública timeline-actions: ' GHA_PUBLIC_KEY
[[ "$GHA_PUBLIC_KEY" =~ ^ssh-ed25519[[:space:]]+[A-Za-z0-9+/=]+([[:space:]].*)?$ ]]
printf 'restrict,command="/opt/braid/bin/ssh-deploy-entry" %s\n' "$GHA_PUBLIC_KEY" > /var/lib/gha-deploy/.ssh/authorized_keys
chown gha-deploy:gha-deploy /var/lib/gha-deploy/.ssh/authorized_keys
chmod 600 /var/lib/gha-deploy/.ssh/authorized_keys
test ! -e /etc/sudoers.d/braid-github-deploy
printf '%s\n' 'gha-deploy ALL=(root) NOPASSWD: /opt/braid/bin/braid-deploy *' > /etc/sudoers.d/braid-github-deploy
chmod 440 /etc/sudoers.d/braid-github-deploy
visudo -cf /etc/sudoers.d/braid-github-deploy
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

Se a conta existente usa `/usr/sbin/nologin`, ajuste-a com
`usermod --shell /bin/bash gha-deploy` antes do teste SSH.

**Computador:** obtenha a chave pública do servidor pelo SSH e compare seu
fingerprint com a última saída da VPS antes de cadastrá-la no GitHub:

```bash
read -rp 'Host ou IP da VPS: ' PROD_HOST
read -rp 'Porta SSH [22]: ' PROD_PORT
PROD_PORT=${PROD_PORT:-22}
ssh-keyscan -p "$PROD_PORT" -t ed25519 "$PROD_HOST" > "$HOME/.ssh/timeline-production-known-hosts"
ssh-keygen -lf "$HOME/.ssh/timeline-production-known-hosts"
```

O workflow atual roda em `ubuntu-latest` e conecta ao `PROD_HOST` por SSH.
Confirme que **esse runner** consegue chegar ao host/porta escolhidos. Uma VPN
configurada só no computador do operador não dá acesso ao runner. Se o SSH da
VPS for acessível exclusivamente pela VPN, inclua no workflow a conexão à VPN
com o provedor usado na instalação, ou escolha um runner já conectado à rede,
e teste esse caminho antes de ativar o deploy. Não use o IP privado da VPN
em `PROD_HOST` enquanto o workflow não estabelecer essa rota.

No GitHub, vá a **Settings → Environments → New environment** e crie
`production` **antes** de executar o workflow. Se disponível no plano do
repositório, exija **Required reviewers**. Restrinja **Deployment branches**
à branch `main`. Em repositórios privados, confira a disponibilidade dessas
regras no [plano GitHub](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments).


| Tipo no Environment `production` | Nome                   | Valor                                                  |
| -------------------------------- | ---------------------- | ------------------------------------------------------ |
| Variable                         | `PROD_HOST`            | Host ou IP SSH da VPS                                  |
| Variable                         | `PROD_PORT`            | Porta SSH, normalmente `22`                            |
| Variable                         | `PROD_USER`            | `gha-deploy`                                           |
| Secret                           | `PROD_SSH_PRIVATE_KEY` | Conteúdo completo de `timeline-actions`                |
| Secret                           | `PROD_KNOWN_HOSTS`     | Conteúdo completo de `timeline-production-known-hosts` |
|                                  |                        |                                                        |


Em **Settings → Rules → Rulesets**, proteja `main`: PR obrigatório,
force push bloqueado e check `CI / validate` exigido depois de confirmar
o nome exato no primeiro PR. O workflow
[ci.yml](../../.github/workflows/ci.yml) executa lint
(atualmente informativo), typecheck, testes unitários, build e Playwright
E2E; usa arquivos SQLite temporários para a API e o auth e não precisa do 1Password.
O [deploy-production.yml](../../.github/workflows/deploy-production.yml)
(só por disparo manual; o deploy de cada commit da `main` é do
[pipeline local](pipeline-local.md)) repete a validação, espera o Environment `production` e só então acessa
a VPS. O job de deploy não recebe token do 1Password.

**Computador:** teste a chave de deploy. A conexão SSH deve funcionar e o
comando `true` deve ser recusado com `Comando de deploy inválido`:

```bash
ssh -p "$PROD_PORT" -i "$HOME/.ssh/timeline-actions" \
  -o UserKnownHostsFile="$HOME/.ssh/timeline-production-known-hosts" \
  -o StrictHostKeyChecking=yes "gha-deploy@$PROD_HOST" true
```

## 5. Primeiro deploy e verificação

Antes do merge, revise as migrations e confira que os Environments `auth_prod`,
`api_prod` e `worker_prod` têm os valores da tabela do passo 2. O procedimento de deploy
constrói as imagens **na VPS**, faz backup, aplica os manifests, importa as
imagens no k3s e atualiza os Deployments (o `worker` é parado antes das migrations e ligado depois da API). Não configure GHCR nem token do
1Password no runner nem na VPS: as imagens não levam o carregador, e o `api` e o
`worker` só sobem com o Secret do próprio serviço (`CreateContainerConfigError`
enquanto ele não existir).

Faça o merge em `main` com CI verde. Em **Actions → Deploy production**,
confira o SHA e aprove o job `production` quando o Environment pedir
aprovação. Para disparar novamente o SHA atual sem novo commit, use
`workflow_dispatch` na branch `main`. O wrapper exige checkout limpo na
VPS e busca exatamente o SHA do job.

**Computador do dono, depois do primeiro `kubectl apply` do deploy** (no primeiro
deploy os pods `api` e `auth` esperam os Secrets, de propósito):

```bash
pnpm secrets:push auth
pnpm secrets:push api
pnpm secrets:push worker
```

Num cluster novo o primeiro envio pode acusar "não ficou pronto": os Secrets já
foram escritos, e o aviso fica pendente até o pod subir. Rode o mesmo comando de
novo e ele fecha ([restaurar um backup](./restaurar-backup.md), passo 8).

**VPS, após o rollout:**

```bash
source /opt/braid/env.sh
kubectl -n braid rollout status deployment/api --timeout=300s
kubectl -n braid rollout status deployment/auth --timeout=300s
kubectl -n braid rollout status deployment/web --timeout=300s
kubectl -n braid get secrets auth-secrets worker-secrets
source /opt/braid/release.env
git -C /opt/braid/src rev-parse HEAD
printf 'Release publicada: %s\n' "$SHA"
curl -fsS -o /dev/null -w 'web=%{http_code}\n' "https://timeline.$DOMAIN"
curl -sS -o /dev/null -w 'api=%{http_code}\n' "https://api.$DOMAIN/api/tasks"
```

Espere Web 200 e `/api/tasks` 401 sem sessão. Teste login e leitura/gravação
de uma tarefa pelo navegador. O deploy aplica o Ingress público `api` já apontado
para o Service `auth`, porta `3002`, e falha se o host não chegar a ele. Confirme que os pods
novos usam `auth-secrets` e `worker-secrets`. Só depois trate da retirada dos Secrets e
arquivos de ambiente antigos; confira antes se nenhum workload ou rotina de
backup ainda os consome.

## 6. Operar, rotacionar e diagnosticar

Cada merge em `main` executa o CI e cria um deploy sujeito às regras do
Environment. `/opt/braid/release.env` registra o SHA concluído;
`/opt/braid/previous-release.env` guarda a referência anterior. O backup
fica em `/opt/braid/backups/TIMESTAMP/`. Copie o arquivo cifrado e seu
`.sha256` para fora da VPS e ensaie uma restauração
([restaurar um backup](./restaurar-backup.md)). O pacote não leva segredo nenhum;
os bancos só ficam em disco dentro do arquivo cifrado, e nas pastas de backups
anteriores o script apaga as cópias soltas que o pacote da própria pasta já
contém. Ele não apaga backups antigos: defina a retenção. O deploy não reverte
migrations automaticamente; volte uma imagem apenas se o schema for
compatível. O `braid-deploy` recusa commits fora da `main`, desde que a cópia
instalada em `/opt/braid/bin` seja a atual (comandos de instalação acima).

Se uma variável do Environment mudar, troque o valor no 1Password e rode
`pnpm secrets:push auth`, `api` ou `worker`: o comando escreve o
Secret e reinicia o serviço. Não edite o Secret à mão. Endereços não são variáveis do Environment:
mudam no manifesto ou no `apps/web/Dockerfile`, por um deploy.
Se rotacionar o token da Service Account de um serviço, troque-o no arquivo de
acesso do computador do dono ([1Password](./onepassword.md)) e rode
`pnpm secrets:push <serviço>`, que reinicia o que lê o Secret. Não envie o token
ao GitHub.

Se um job falhar, veja o log do Actions e, na VPS:

```bash
kubectl -n braid get pods
kubectl -n braid describe deployment api
kubectl -n braid describe deployment worker
kubectl -n braid describe deployment auth
kubectl -n braid describe deployment web
kubectl -n braid logs deployment/api -c migrate --tail=40
kubectl -n braid logs deployment/api -c api --tail=100
kubectl -n braid logs deployment/worker --tail=100
kubectl -n braid logs deployment/auth --tail=100
kubectl -n braid logs deployment/web --tail=100
```

Se o erro for `CreateContainerConfigError: secret "…" not found`, falta o Secret
do serviço: no computador do dono, rode `pnpm secrets:push <serviço>`. Se for
migration, compare o backup; não recrie o volume. Um re-run antigo
pode implantar um SHA antigo: confirme sempre o commit do job.

Referência: [Environments e aprovações do GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments).