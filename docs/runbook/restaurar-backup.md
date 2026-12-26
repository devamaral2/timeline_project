# Restaurar um backup: do cluster vazio ao app no ar

O pacote do `ops/production/backup.sh` leva os bancos, a pasta das skills e dos agentes (`agent-files.tar`), a memória do ai-memory (`ai-memory.tar.gz` e `ai-memory-raw.tar`), os manifests e a configuração. **Não leva segredo nenhum**: nem Secret
do cluster, nem `/opt/braid/private`. Este roteiro monta o cluster de novo, põe os bancos no lugar e repõe cada segredo.

Os blocos marcados **servidor** rodam no servidor novo, com o seu usuário; os marcados **seu computador**, numa cópia do
repositório. Onde aparecer `SEUDOMINIO`, `usuario@vps-nova` ou `<CARIMBO>`, use o seu valor.

A montagem de um cluster inteiro a partir de um pacote não foi ensaiada de ponta a ponta. O passo que grava os bancos nos
volumes (`restore-data.sh`) foi provado num k3s descartável (1.34).

## O que ter em mãos

- o `bundle.tar.gz.enc`, o `.sha256` e o **`.hmac`** dele (a assinatura: [ADR 0085](../adr/0085-backup-autenticado-conferido-completo-e-diario.md)), copiados para fora do servidor antigo ([passo 20](./deploy-k3s.md)). A rotina diária já os leva para o destino que o dono configurou;
- a **passphrase do backup**, do seu gerenciador de senhas. Sem ela o pacote não abre nem se confere: a mesma passphrase cifra e assina;
- o 1Password no seu computador, com `auth_prod`, `api_prod` e `worker_prod` ([a troca](./troca-segredos-por-servico.md) feita): nenhum
  valor sai do servidor antigo, e o servidor novo não lê o 1Password;
- acesso ao GitHub e à conta da Cloudflare.

## O que não volta

- os arquivos dos computadores das pessoas (os volumes de `braid-boxes`): cada computador é recriado vazio;
- o Secret `ai-memory-env` e o `auth-tokens/` do ai-memory, que são credenciais: o volume dele (`ai-memory-data`) entra no pacote (`ai-memory.tar.gz` e `ai-memory-raw.tar`) e volta pelo `restore-data.sh`, mas o Secret é reposto à mão ([runbook do ai-memory](./ai-memory-vps.md)).
- os volumes do Prometheus e do Grafana.

## Os segredos, e de onde cada um volta

| Segredo | Como volta | Passo |
| --- | --- | --- |
| Passphrase do backup | do seu gerenciador de senhas | 2 |
| Chave do repositório (deploy key) | uma nova, registrada no GitHub; apague a antiga | 4 |
| Chave SSH do deploy (GitHub Actions e pipeline) | a privada continua no GitHub e no seu computador; o servidor recebe só a pública | 4 e 10 |
| Senha do Grafana | uma nova | 5 |
| Token do túnel (`cloudflared-token`) | do painel da Cloudflare | 5 |
| `auth-secrets`, `worker-secrets` e o ConfigMap `api-config` | `pnpm secrets:push`, no seu computador | 8 |
| `ai-memory-env` | o token guardado no gerenciador de senhas, ou um novo com os clientes atualizados ([A4](./ai-memory-vps.md)) | 9 |
| Secrets dos computadores (`braid-boxes`) | o controlador os recria do segredo mestre | 10 |
| Chaves de assinatura do auth, chaves de dispositivo e de acesso | dentro do `auth.sqlite` | 7 |
| Chaves que as pessoas salvaram no vault | dentro do `api.sqlite`; cada uma só abre com a privada da versão do par em que foi cifrada ([par trocado depois do backup](#backup-de-antes-de-uma-troca-do-par-do-vault)) | 7 e 8 |

As senhas do PostgreSQL antigo (`postgres-env`, `generated.env`) não voltam: nada mais usa PostgreSQL.

## 1. Preparar o servidor

**Servidor.** Faça os passos [1](./deploy-k3s.md#1-confirmar-o-ponto-de-partida),
[4](./deploy-k3s.md#4-preparar-o-ufw-para-um-cluster-sem-entrada-pública-http) e
[5](./deploy-k3s.md#5-instalar-docker-para-construir-as-imagens) do roteiro de deploy. Depois os utilitários e as pastas:

```bash
sudo apt update
sudo apt install -y ca-certificates curl git jq openssl nano dnsutils
umask 077
sudo install -d -m 0755 -o "$(id -un)" -g "$(id -gn)" /opt/braid
mkdir -p /opt/braid/k8s /opt/braid/private /opt/braid/bin /opt/braid/backups/restaurar /opt/braid/restore
chmod 700 /opt/braid/private /opt/braid/backups /opt/braid/restore
chmod 755 /opt/braid/bin
```

## 2. Levar o pacote e abri-lo

**Seu computador**, na cópia do repositório. Os dois scripts abrem o pacote só com bash, openssl e tar, antes de haver código ou Docker
no servidor novo:

```bash
scp bundle.tar.gz.enc bundle.tar.gz.enc.sha256 bundle.tar.gz.enc.hmac usuario@vps-nova:/opt/braid/backups/restaurar/
scp ops/production/restore-open.sh ops/production/backup-lib.sh usuario@vps-nova:/opt/braid/bin/
```

**Servidor.** Grave a passphrase (o terminal pergunta; ela não aparece) e abra o pacote:

```bash
umask 077
read -rsp 'Passphrase do backup: ' P; echo
printf '%s' "$P" > /opt/braid/private/backup-passphrase; unset P

bash /opt/braid/bin/restore-open.sh /opt/braid/backups/restaurar /opt/braid/restore
cd /opt/braid/restore
cp -r env.sh k8s k3s-version.txt monitoring-version.txt /opt/braid/
[ ! -f release.env ] || cp release.env /opt/braid/
ls backups/
```

O `restore-open.sh` confere o `.sha256` e a assinatura (HMAC-SHA256, com uma chave que sai da passphrase) **antes de decifrar**;
um byte mudado, uma assinatura que falta ou outra passphrase param ali, sem decifrar nada, e dizem por quê. Ele só abre numa pasta
vazia.

A pasta que o `ls` mostra é o `<CARIMBO>` do pacote. Um pacote feito antes de o backup deixar de levar segredos traz também
`private/` e YAML de Secrets (depois de um `pnpm secrets:push`, com `auth-secrets` e `worker-secrets` dentro; o
`api-config` não): não os copie; os passos abaixo repõem tudo.

### Uma cópia antiga, sem `.hmac`

O `restore-open.sh` **recusa** um pacote sem assinatura: não há opção para abri-lo mesmo assim, porque ninguém garante de quem
ele é. Uma cópia feita antes da ADR 0085 abre com o script de antes dela, que está no histórico do git. **Seu computador**:

```bash
ANTES="$(git log --diff-filter=A --format=%H -- docs/adr/0085-backup-autenticado-conferido-completo-e-diario.md | tail -1)^"
git show "$ANTES:ops/production/restore-check.sh" > restore-check-antigo.sh
git show "$ANTES:ops/production/backup.sh" > backup-antigo.sh   # só para ler como o pacote foi feito
```

Ele só confere o `.sha256` (que prova que o arquivo é o mesmo que saiu, e não de quem ele é). Para abrir à mão, sabendo disso:

```bash
cd /opt/braid/backups/restaurar
test "$(sha256sum < bundle.tar.gz.enc | cut -d' ' -f1)" = "$(cut -d' ' -f1 bundle.tar.gz.enc.sha256)" && echo confere
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass file:/opt/braid/private/backup-passphrase \
  -in bundle.tar.gz.enc | tar -xzf - -C /opt/braid/restore
```

Depois da restauração, faça um backup novo: ele já nasce assinado.

Ajuste o `/opt/braid/env.sh` ao servidor novo (`PUB_IFACE` e `PUBLIC_IP`; o `DOMAIN` fica):

```bash
nano /opt/braid/env.sh
source /opt/braid/env.sh
```

## 3. Instalar o k3s

**Servidor.** Faça o [passo 6](./deploy-k3s.md#6-instalar-k3s-e-deixar-o-traefik-somente-na-rede-interna), que usa o
`PUBLIC_IP` e o `PUB_IFACE` do `env.sh` e já liga a cifra de Secrets.

## 4. O código, na versão do backup

**Servidor.** Faça o [passo 7](./deploy-k3s.md#7-baixar-o-código-privado-da-aplicação): deploy key nova (apague a antiga no
GitHub), clone, scripts instalados e o usuário `gha-deploy` com a mesma chave **pública** de antes.

Com o clone ainda na `main`, guarde os scripts da restauração (e a `backup-lib.sh`, que o `restore-data.sh` lê **da pasta onde ele
está**, `/opt/braid/bin`, não do clone) e só então volte o código ao commit do pacote, que é o que os bancos conhecem:

```bash
cp /opt/braid/src/ops/production/restore-check.sh /opt/braid/src/ops/production/restore-data.sh /opt/braid/src/ops/production/backup-lib.sh /opt/braid/bin/
source /opt/braid/release.env
git -C /opt/braid/src checkout --detach "$SHA"
```

Sem `release.env` no pacote, fique na `main` e grave `export SHA=<commit>` nesse arquivo.

O `restore-data.sh` aplica a rede do app (ADR 0086) com o `network-policies.sh` do clone, no commit em que ele está. Para um
pacote de uma release anterior à ADR 0086, copie o `restore-data.sh` daquele commit (`git -C /opt/braid/src show "$SHA:ops/production/restore-data.sh"`).

Um commit anterior ao #461 ainda sobe com o carregador do 1Password e com os Environments antigos, que este roteiro não
recria (e, depois de **20/01/2027**, um anterior ao #450 nem lê mais o 1Password). Se o pacote for de um deles, não volte o
código: fique na `main`, grave o commit dela no `release.env` e siga; as migrations trazem os bancos adiante.

```bash
printf 'export SHA=%q\n' "$(git -C /opt/braid/src rev-parse HEAD)" > /opt/braid/release.env
```

## 5. Namespaces e os segredos que não vêm do seu computador

**Servidor:**

```bash
source /opt/braid/env.sh
umask 077
for ns in braid observability edge; do kubectl create namespace "$ns"; done

# Grafana: senha nova, gravada num arquivo seu; copie-a para o gerenciador de senhas.
openssl rand -hex 24 | tr -d '\n' > /opt/braid/private/grafana-password
kubectl -n observability create secret generic grafana-admin \
  --from-literal=admin-user=admin --from-file=admin-password=/opt/braid/private/grafana-password

# Túnel: o token do túnel que já existe (painel da Cloudflare, passo 17 do roteiro de deploy).
read -rsp 'Token do Tunnel: ' T; echo
printf '%s' "$T" > /opt/braid/private/tunnel-token; unset T
kubectl -n edge create secret generic cloudflared-token --from-file=token=/opt/braid/private/tunnel-token
rm /opt/braid/private/tunnel-token
```

Nenhum Secret do 1Password entra aqui: os pods não o leem. Os da aplicação (`auth-secrets` e `worker-secrets`) vêm do seu
computador, no passo 8.

## 6. Construir as imagens

**Servidor:**

```bash
cd /opt/braid/src
source /opt/braid/release.env
for svc in api auth mcp web agent-box box-controller; do
  docker build -f "apps/$svc/Dockerfile" -t "braid-$svc:$SHA" . || break
done
docker save $(for svc in api auth mcp web agent-box box-controller; do echo "braid-$svc:$SHA"; done) -o /opt/braid/images.tar
sudo k3s ctr images import /opt/braid/images.tar && rm /opt/braid/images.tar
sudo k3s ctr images list -q | grep -cF "$SHA"
```

O último comando deve contar 6 (um commit antigo pode não ter todas as pastas em `apps/`).

## 7. Pôr os bancos nos volumes, antes de o app subir

**Servidor.** Não aplique os manifests antes deste passo: os pods criariam bancos vazios. O `restore-data.sh`
aplica a rede do app antes de criar os volumes: os pods auxiliares dele ficam sem rede.

```bash
RESTORE_CHECK_IMAGE="braid-api:$SHA" bash /opt/braid/bin/restore-check.sh /opt/braid/backups/restaurar
bash /opt/braid/bin/restore-data.sh "/opt/braid/restore/backups/<CARIMBO>"
```

O primeiro abre o pacote numa pasta temporária (recusando-o antes de decifrar se a assinatura não confere), confere a integridade e a
contagem de linhas dos três bancos contra as da origem, lista a pasta das skills e dos agentes (`agent-files.tar: N arquivo(s)`) e a
memória do ai-memory (`ai-memory.tar.gz: N arquivo(s)` e o banco dela; pacotes de antes de cada um só avisam). O segundo cria os
volumes (inclusive o `ai-memory-data`, com o namespace `ai-memory`, se o pacote tiver a memória), grava os arquivos e confere que
chegaram idênticos, e devolve a pasta `agent-files` ao volume da API. Ele recusa um cluster onde o app já existe, nunca substitui
um banco e só grava a pasta onde não há nenhuma: um `agent-files.tar` com entrada fora da pasta ou com atalho (link) é recusado.

A memória do ai-memory volta pelo `ai-memory restore` do próprio programa, num pod auxiliar com a imagem fixada no `ai-memory.yaml` (o
cluster a baixa na primeira vez) e **sem rede**: antes dele o script aplica a política `auxiliares-sem-rede` ao namespace. O programa
não copia o que o git do wiki executaria e deixa o `config.toml` do pacote ao lado (`config.toml.from-backup`), sem adotá-lo: confira-o
antes de usar. O `raw/` volta depois, e o volume só é gravado se estiver vazio.

## 8. Subir o app e enviar os segredos

**Servidor:**

```bash
source /opt/braid/env.sh
source /opt/braid/release.env
sed -e "s/REPLACE_SHA/$SHA/g" -e "s/REPLACE_DOMAIN/$DOMAIN/g" /opt/braid/src/ops/production/apps.template.yaml > /opt/braid/k8s/apps.yaml
sed "s/REPLACE_DOMAIN/$DOMAIN/g" /opt/braid/src/ops/production/ingress.template.yaml > /opt/braid/k8s/ingresses.yaml
kubectl apply -f /opt/braid/k8s/apps.yaml -f /opt/braid/k8s/ingresses.yaml
sudo k3s secrets-encrypt status
```

A última linha deve dizer `Encryption Status: Enabled`.

**Se o par do vault foi trocado depois deste backup** (ou estava sendo trocado), faça antes
[o que segue](#backup-de-antes-de-uma-troca-do-par-do-vault).

**Seu computador.** Aponte o `BRAID_VPS_ADMIN_HOST` (no `.env.local`) para o `Host` do servidor novo no `~/.ssh/config`, com
o seu usuário, que precisa estar no grupo `k3s-admin`. Então:

```bash
pnpm secrets:push
```

O comando pede a aprovação no aplicativo do 1Password, mostra só nomes e reinicia o que recebeu
([detalhes](./onepassword.md#um-secret-por-serviço-pnpm-secretspush)). Os valores têm de ser **os mesmos de antes**:
`AUTH_KEY_ENCRYPTION_KEY` abre as chaves de assinatura do `auth.sqlite`, e `VAULT_PRIVATE_KEY` abre o que as pessoas salvaram
no vault.

Os Secrets são obrigatórios: até este envio, os pods do auth e do worker esperam por eles
(`CreateContainerConfigError: secret "…" not found`) e sobem sozinhos quando o Secret aparece. Por isso o primeiro envio pode
dizer `auth não ficou pronto`, `worker não ficou pronto` ou `api não ficou pronto`, e os valores **já estão no cluster**: veja
`kubectl -n braid get pods` no servidor e rode `pnpm secrets:push` de novo, que reinicia o que ficou marcado como pendente e
fecha com tudo pronto.

**Servidor:**

```bash
# O manifesto deixa o worker em zero réplicas (ADR 0071); com o Secret dele no cluster, ele sobe depois da API:
kubectl -n braid rollout status deployment/api --timeout=300s && kubectl -n braid scale deployment/worker --replicas=1
for app in worker auth web; do kubectl -n braid rollout status "deployment/$app" --timeout=300s || break; done
```

### Backup de antes de uma troca do par do vault

O banco restaurado tem linhas cifradas com a versão antiga (digamos `v1`), e hoje o `worker_prod` só tem a nova (`v2`). Antes
do `pnpm secrets:push` acima, ponha na `VAULT_PRIVATE_KEY` do `worker_prod`, no aplicativo, a atual na frente e a antiga
arquivada atrás: `v2:…,v1:…`. O worker abre as duas e recifra as linhas para a `v2`
([a troca do par](./onepassword.md#trocar-o-par-do-vault)).

- A API cifra com a `VAULT_PUBLIC_KEY` do `api_prod` que o `pnpm secrets:push` enviar. Enquanto ela for a `v1`, o worker segue
  recifrando. Só tire a `v1` depois de enviar a `v2` e de o log dizer que ela pode sair
  (passos 4 a 6 da troca). Um commit anterior à recifragem (#477) abre as duas versões, mas só recifra quando a `main` voltar.
- **Sem a privada antiga**, aquelas chaves não voltam. O app funciona, o log do worker diz
  `N linha(s) usam a versao 1 do par, que este worker nao tem`, a execução que precisar de uma delas falha dizendo a versão, e
  cada pessoa salva as próprias chaves de novo.

## 9. Túnel, métricas e ai-memory

**Servidor:**

```bash
kubectl apply -f /opt/braid/k8s/cloudflared.yaml
kubectl -n edge rollout status deployment/cloudflared --timeout=300s
```

As rotas e o Access ficam na Cloudflare e não mudam. Para as métricas, faça o
[passo 14](./deploy-k3s.md#14-instalar-prometheus-e-grafana) com o `monitoring-values.yaml` e o `monitoring-version.txt` que
o pacote trouxe. O ai-memory, se você o usa, sobe pelo [runbook dele](./ai-memory-vps.md) (A4 e A5); se o pacote trouxe `ai-memory.tar.gz`, o `restore-data.sh` já criou o namespace, o PVC e o volume com a memória, e o A5 só sobe o Deployment com o Secret. Para um pacote sem ele, siga o backup próprio do runbook dele.

## 10. Fechar com um deploy e religar o acesso de fora

**Servidor.** O deploy aplica o controlador dos computadores e roda as conferências de rede. Ele começa com um backup, que
agora encontra o app no ar:

```bash
source /opt/braid/release.env
sudo /opt/braid/bin/braid-deploy "$SHA"
```

Um commit anterior a este roteiro faz esse backup com o script antigo, que ainda copiava segredos: publique a `main` logo
depois.

Os computadores das pessoas voltam sozinhos: ao subir, o auth pede ao controlador o computador de cada uma, com o disco
vazio.

**GitHub e seu computador.** O servidor tem endereço e chave de host novos:

- no Environment `production` do GitHub, atualize `PROD_HOST`, `PROD_PORT` e `PROD_KNOWN_HOSTS`
  ([passo 4 do CI/CD](./deploy-inicial-cicd.md));
- no computador do pipeline, aponte o `Host braid-deploy` do `~/.ssh/config` para o servidor novo e rode
  `bash scripts/pipeline/vps-bootstrap.sh`, que autoriza a chave dele.

## Conferir

- login pelo web e pelo app, com a mesma senha;
- as tarefas, as notas e as conversas estão lá;
- uma execução com IA termina (e usa as chaves que a pessoa salvou no vault, se houver);
- `kubectl -n braid get pods` sem reinícios repetidos.

Depois apague o que sobrou da restauração: `rm -rf /opt/braid/restore`.

## Ensaio, sem tocar em nada

Para saber se um backup abre e os bancos estão íntegros, no servidor em uso:

```bash
sudo bash /opt/braid/src/ops/production/restore-check.sh /opt/braid/backups/<CARIMBO>
```

Ele confere o `.sha256` e a assinatura, abre o pacote numa pasta temporária, confere os bancos (integridade e linhas contra as da
origem, inclusive o do ai-memory) com a imagem da API que está no ar, apaga tudo e não toca no cluster. O `backup.sh` já faz esta
conferência no fim e só diz que deu certo depois dela; repita-a de tempos em tempos com uma cópia que já saiu do servidor (a do destino de
fora), que é a que prova que o que saiu é o que se lê.

## O que só o dono preenche

Nada disto está no repositório, e o backup local funciona sem os dois primeiros (o resultado do dia, `/opt/braid/backups/ultimo-resultado.txt`,
diz o que falta):

| Valor | Onde | Para quê |
| --- | --- | --- |
| `BACKUP_OFFSITE_DIR` | `/opt/braid/backup.env` (`chmod 600`; modelo em `ops/production/backup.env.example`) | uma pasta **fora da VPS** (rclone mount, sshfs, disco externo), montada e já existente, onde a rotina copia os três arquivos do pacote e os confere byte a byte |
| `BACKUP_ALERT_WEBHOOK` | o mesmo arquivo | endereço que aceita `POST` JSON `{"text": "..."}` (Slack, Mattermost, ntfy...), chamado quando o backup ou a cópia de fora falha |
| A passphrase do backup | `/opt/braid/private/backup-passphrase` e **uma cópia no seu gerenciador de senhas** | cifra e assina; sem ela nada abre. Não vai dentro do pacote |
| A unidade do systemd | `sudo systemctl enable --now braid-backup.timer`, depois de copiar `backup.sh`, `backup-daily.sh` e `backup-lib.sh` para `/opt/braid/bin` ([passo 20](./deploy-k3s.md)) | liga a rotina diária (03:30 UTC) |
