# Deploy na VPS: k3s, Traefik e Cloudflare, desde a preparação inicial

> **Atualização (ADR 0024, 0025 e #461):** a API e o auth não usam PostgreSQL; cada um guarda tudo num arquivo SQLite no
> volume do próprio pod, e este roteiro não sobe banco nenhum. Nenhum pod lê o 1Password: cada serviço recebe o próprio Secret,
> enviado do computador do dono por `pnpm secrets:push` ([ADR 0059](../adr/0059-um-secret-por-servico-enviado-do-computador-do-dono.md)).

Este roteiro parte **somente** do que você informou ter feito: inspeção da VPS,
usuário com sudo e SSH por chave exclusivo, UFW, swap, fail2ban, atualizações
automáticas conforme o roteiro colado e timezone. Não exige VPN nem usa
arquivos de `vpn/docs/`. Não execute os comandos da versão anterior junto destes.

A escolha deste roteiro é **Cloudflare Tunnel sem VPN**. O navegador acessa
HTTPS na porta **443 da Cloudflare**. O túnel leva a requisição até a porta
**80 interna do Traefik**, que escolhe o aplicativo pelo nome do endereço.
As portas 80/443 da **VPS** ficam fechadas. Portanto, “tudo pelo Traefik” não
significa abrir uma porta pública para cada aplicação.

```text
Navegador → HTTPS :443 Cloudflare → túnel cifrado → Traefik :80 interno
                                                       ├─ web :3000 → API → SQLite no volume
                                                       ├─ API :3001
                                                       ├─ auth :3002
                                                       └─ Grafana :80
```

SSH continua pela porta 22, como você já configurou. A fila de jobs de IA fica no `agents.db`
(um arquivo SQLite no volume da API), sem serviço próprio. Não publicaremos a administração
do Kubernetes, o dashboard do Traefik ou o Prometheus.

Escolhemos imagens construídas na própria VPS e importadas no k3s. Isso dispensa
registry e credenciais GHCR neste primeiro nó. O Docker constrói as imagens;
o containerd que acompanha o k3s executa os apps. As migrations também
executarão em containers.

**Limite do resultado:** uma VPS só não tem alta disponibilidade. Reiniciar a VPS
interrompe todos os serviços. O mobile é um app instalado no celular, não um
servidor a subir no k3s; este roteiro publica a API que ele poderá consumir.

> **Revisão necessária antes do deploy:** as migrations do auth agora chegam à
> versão 6. A `0004_email_otp_mfa.sql` é histórica; a `0009` remove as tabelas
> MFA inativas. Faça backup e valide as migrations e a readiness no ambiente
> de destino antes de seguir. A API só é alcançada pelo auth
> (regra de rede `rede-api`, no [mapa da rede](../rede-do-cluster.md)); não há chave combinada entre eles.

## Como executar este documento

- **Servidor / Bash:** terminal aberto por SSH na VPS, com o usuário autorizado.
Os comandos abaixo são Bash, não PowerShell.
- **Computador / PowerShell:** somente os blocos explicitamente marcados assim.
- **Navegador:** ações nos painéis indicados, no seu computador.
- Copie cada bloco completo, inclusive `EOF` quando existir. `EOF` encerra a
escrita de um arquivo; não é um comando para adaptar.
- Ao retomar a sessão, `set -eo pipefail` faz Bash parar quando um comando
falha, inclusive em pipelines. A sessão pode encerrar: reconecte e retome
a etapa que falhou depois de entender o erro.
- Execute em ordem. Confira o resultado esperado antes de avançar. Se um comando
falhar, pare nesse passo e use o diagnóstico do final.
- Valores pedidos por `read` são digitados quando o terminal perguntar. Não cole
exemplos de domínio ou credenciais como se fossem valores reais.
- `sudo` executa uma operação administrativa. `export` disponibiliza uma variável
aos comandos seguintes. Ela some ao encerrar o terminal; vamos salvar as que
precisam ser recuperadas.
- `kubectl apply` entrega ao Kubernetes a configuração desejada. O retorno
`created/configured` não significa que o app já iniciou; os comandos de
`rollout status` e `wait` verificam isso depois.

## 1. Confirmar o ponto de partida

**Servidor / Bash, na sua sessão SSH atual:**

```bash
whoami
sudo -v
cat /etc/os-release
uname -m
nproc
free -h
df -h /
ip -brief addr
sudo ufw status verbose
sudo grep '^IPV6=' /etc/default/ufw
swapon --show
sudo fail2ban-client status sshd
timedatectl status
command -v docker || true
command -v k3s || true
sudo ss -lntup
```

Por quê: antes de instalar precisamos confirmar sistema, espaço, memória,
interfaces e serviços já presentes. Este roteiro usa **Ubuntu 24.04 ou 22.04**,
com arquitetura `x86_64` ou `aarch64`. Reserve preferencialmente **8 GB de RAM,
4 vCPU e 80 GB de disco** para apps, banco, métricas e builds. Swap não substitui
RAM suficiente para os pods.

No resultado que você enviou, `eth0` tem `179.199.138.185` e também IPv6.
`docker0` é uma interface do Docker; sua presença sozinha não prova que há
containers executando. `IPV6=yes` é necessário no UFW. Se estiver `no`,
execute `sudo nano /etc/default/ufw`, altere para `IPV6=yes` e execute
`sudo ufw reload`. No nano: Ctrl+O, Enter salva; Ctrl+X sai.

Se `k3s` já existir, ou houver outro serviço usando os recursos que serão
configurados aqui, pare para avaliar essa instalação. Não desinstale nem apague
dados para “começar limpo”. Se o Docker existir, examine:

```bash
if command -v docker >/dev/null; then
  sudo docker ps -a
  sudo docker volume ls
  sudo docker version
fi
```

É esperado que SSH continue funcionando e que o relógio esteja sincronizado.
Não recrie usuário, swap, fail2ban ou configuração SSH. Não altere `AllowUsers`.

## 2. Registrar o domínio e preparar a conta Cloudflare

**Navegador.** Um domínio é o nome que você registra e renova anualmente.
Criar um registro DNS não compra esse nome. Você pagará o registro/renovação;
veja os valores apresentados antes de confirmar a compra.

1. Acesse [Cloudflare](https://dash.cloudflare.com/), crie a conta e confirme o
-mail. Ative autenticação de dois fatores e guarde os códigos de recuperação.
2. Abra **Domain Registration / Register Domains**. Pesquise o nome desejado.
ara seguir um caminho único, escolha um domínio disponível para compra
*nesse próprio painel**; nem toda extensão é oferecida.
3. Confira a grafia, preço de renovação, dados do titular e forma de pagamento.
onclua a compra e eventuais confirmações de e-mail solicitadas.
4. Abra o domínio na conta. Aguarde a zona aparecer como **Active**.
omo o registro foi na Cloudflare, ela administra os nameservers.
5. Em **SSL/TLS → Edge Certificates**, aguarde o certificado Universal SSL ficar
tivo. Ative **Always Use HTTPS**, que redireciona visitas HTTP para HTTPS.

Não crie registros A/AAAA apontando os subdomínios deste roteiro para o IP da VPS.
Os registros serão criados pelas rotas do Tunnel. Não é necessário comprar um
certificado, gerar Origin Certificate ou instalar cert-manager neste desenho.

O domínio raiz não receberá site neste roteiro; usaremos subdomínios:


| Nome                 | Destino                        | Acesso                                   |
| -------------------- | ------------------------------ | ---------------------------------------- |
| `timeline.SEUDOMINIO` | Frontend web                 | Público, login pelo apps/auth             |
| `api.SEUDOMINIO`     | API                            | Público, endpoints exigem sessão do auth |
| `auth.SEUDOMINIO`    | Serviço de identidade separado | Protegido por Access nesta fase          |
| `grafana.SEUDOMINIO` | Painel de métricas             | Access + senha Grafana                   |


`SEUDOMINIO` significa o nome comprado, sem `https://` nem barras.
O serviço auth é o provedor de login do web e da API. Proteja o endpoint público
com TLS e mantenha o acesso administrativo aos demais serviços via Access.

Referência: [registro de domínio na Cloudflare](https://developers.cloudflare.com/registrar/get-started/register-domain/).

## 3. Instalar utilitários e salvar os dados desta instalação

**Servidor / Bash:**

```bash
sudo apt update
sudo apt install -y ca-certificates curl git jq openssl nano dnsutils
umask 077
sudo install -d -m 0755 -o "$(id -un)" -g "$(id -gn)" /opt/braid
mkdir -p /opt/braid/k8s /opt/braid/private /opt/braid/bin /opt/braid/backups
chmod 700 /opt/braid/private /opt/braid/backups
chmod 755 /opt/braid/bin

read -rp "Domínio comprado, sem https://: " DOMAIN
read -rp "Interface pública [eth0]: " PUB_IFACE
PUB_IFACE=${PUB_IFACE:-eth0}
read -rp "IP público IPv4 [179.199.138.185]: " PUBLIC_IP
PUBLIC_IP=${PUBLIC_IP:-179.199.138.185}

[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$ ]] || { echo "Domínio inválido"; exit 1; }
ip link show "$PUB_IFACE"
ip -4 addr show "$PUB_IFACE" | grep -F "$PUBLIC_IP"

printf 'export DOMAIN=%q\nexport PUB_IFACE=%q\nexport PUBLIC_IP=%q\nexport KUBECONFIG=%q\n' \
  "$DOMAIN" "$PUB_IFACE" "$PUBLIC_IP" /etc/rancher/k3s/k3s.yaml \
  > /opt/braid/env.sh
source /opt/braid/env.sh
printf 'Web: https://timeline.%s\n' "$DOMAIN"
```

Confira se o IP foi encontrado na interface e se o endereço web está correto.
`curl` consulta URLs e baixa instaladores; `git` baixa o repositório; `openssl`
gera senhas; `dnsutils` fornece `dig` para conferir DNS. `jq` extrai campos de
JSON: usaremos isso quando for necessário inspecionar a configuração.

Sempre que abrir outra sessão SSH para continuar:

```bash
source /opt/braid/env.sh
set -eo pipefail
umask 077
```

## 4. Preparar o UFW para um cluster sem entrada pública HTTP

Você já liberou 80/443 no roteiro anterior. Com Tunnel, vamos retirar essas
permissões. **Mantenha a sessão SSH aberta** e teste outra sessão depois.

**Servidor / Bash:**

```bash
source /opt/braid/env.sh
sudo ufw status numbered
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw delete allow 80/tcp || echo "Confira abaixo se a permissão HTTP já estava ausente"
sudo ufw delete allow 443/tcp || echo "Confira abaixo se a permissão HTTPS já estava ausente"
sudo ufw allow in on cni0 from 10.42.0.0/16
sudo ufw allow from 10.43.0.0/16
sudo ufw default allow routed
sudo ufw route insert 1 deny in on "$PUB_IFACE"
sudo ufw insert 1 deny in on "$PUB_IFACE" to any port 6443 proto tcp
sudo ufw insert 1 deny in on "$PUB_IFACE" to any port 10250 proto tcp
sudo ufw insert 1 deny in on "$PUB_IFACE" to any port 8472 proto udp
sudo ufw reload
sudo ufw status verbose
```

Se uma remoção disser que a regra não existe, confira `ufw status numbered`:
o objetivo é não haver permissão pública para 80/443, inclusive regras “Nginx”,
“Apache” ou permissões gerais criadas fora do roteiro colado. Remova somente
essas permissões pelo número exibido, com `sudo ufw delete NUMERO`, consultando
a lista de novo após cada remoção. Não remova a regra SSH.

Por quê: `cni0` será a interface dos pods; `10.42.0.0/16` é sua rede.
`10.43.0.0/16` é a rede dos Services. O encaminhamento permite os pods saírem
para a internet. A regra `route deny` na interface pública bloqueia conexões
novas encaminhadas da internet para containers; respostas a conexões iniciadas
de dentro continuam permitidas pelo acompanhamento de conexões.

6443 administra Kubernetes, 10250 é o kubelet e 8472 é a rede VXLAN do k3s.
Um nó único não precisa receber essas conexões da internet. O Tunnel inicia
conexões de saída; não depende de liberar essas portas nem 80/443 na VPS.
O painel da hospedagem, caso tenha firewall adicional, deve permitir SSH e
saídas, incluindo TCP/UDP 7844 para o túnel.

**Computador:** abra uma segunda sessão SSH com o mesmo comando que você já usa.
Só continue depois de confirmar que ela conecta e que `sudo -v` funciona.

Base: [rede e requisitos do k3s](https://docs.k3s.io/installation/requirements).

## 5. Instalar Docker para construir as imagens

Se `sudo docker version` no passo 1 já mostrou cliente e servidor funcionando,
pule a instalação e execute apenas a configuração do grupo abaixo.
Se houver instalação parcial/quebrada, não sobreponha pacotes sem diagnosticá-la.

**Servidor / Bash — somente quando Docker ainda não está instalado:**

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $VERSION_CODENAME
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

O Docker pode mudar a política de encaminhamento e impedir os pods do k3s
de chegarem à rede. Vamos preservar as opções já existentes e acrescentar a
opção oficial `ip-forward-no-drop`. Se o Docker encontrado no passo 1 estiver
executando containers importantes, pare antes deste restart e avalie-os.

**Servidor / Bash — tanto para instalação nova quanto existente:**

```bash
sudo install -d -m 0755 /etc/docker
if sudo test -f /etc/docker/daemon.json; then
  sudo cp /etc/docker/daemon.json /opt/braid/private/docker-daemon.before.json
  sudo cat /etc/docker/daemon.json | jq '. + {"ip-forward-no-drop":true}' > /opt/braid/private/docker-daemon.new.json
else
  printf '%s\n' '{"ip-forward-no-drop":true}' > /opt/braid/private/docker-daemon.new.json
fi
sudo dockerd --validate --config-file=/opt/braid/private/docker-daemon.new.json
sudo install -m 0600 /opt/braid/private/docker-daemon.new.json /etc/docker/daemon.json
sudo systemctl restart docker
sudo ufw reload
```

Se a validação disser “unknown option”, a instalação Docker existente é antiga
para essa opção; atualize-a antes de seguir. Não desative iptables do Docker.
Fonte: [Docker e encaminhamento de pacotes](https://docs.docker.com/engine/network/packet-filtering-firewalls/).

Agora conceda ao operador acesso aos comandos Docker:

```bash
sudo usermod -aG docker "$(id -un)"
```

Saia dessa sessão com `exit` e conecte novamente por SSH. Isso atualiza os grupos
do usuário. Na nova sessão:

```bash
source /opt/braid/env.sh
umask 077
docker version
docker buildx version
docker run --rm hello-world
```

Esperado: mensagem `Hello from Docker!`. O container de teste é removido por
`--rm`. O grupo Docker dá poder administrativo sobre a máquina: somente o
usuário operador deve integrá-lo neste roteiro. Não execute `docker run -p`
nem `docker compose up` para os apps: quem os executará será o k3s.

Referência: [instalação oficial do Docker no Ubuntu](https://docs.docker.com/engine/install/ubuntu/).

## 6. Instalar k3s e deixar o Traefik somente na rede interna

Vamos manter a swap para processos do host, incluindo builds, e configurar o
kubelet para aceitar sua presença. Os pods permanecerão com o comportamento
padrão `NoSwap`. Isso evita desfazer a preparação que você já fez.

**Servidor / Bash:**

```bash
sudo groupadd -f k3s-admin
sudo usermod -aG k3s-admin "$(id -un)"
sudo install -d -m 0755 /etc/rancher/k3s
sudo tee /etc/rancher/k3s/config.yaml >/dev/null <<EOF
write-kubeconfig-mode: "0640"
write-kubeconfig-group: k3s-admin
secrets-encryption: true
node-ip: "$PUBLIC_IP"
flannel-iface: "$PUB_IFACE"
disable:
  - servicelb
kubelet-arg:
  - "fail-swap-on=false"
EOF

sudo install -d -m 0755 /var/lib/rancher/k3s/server/manifests
sudo tee /var/lib/rancher/k3s/server/manifests/traefik-config.yaml >/dev/null <<'EOF'
apiVersion: helm.cattle.io/v1
kind: HelmChartConfig
metadata:
  name: traefik
  namespace: kube-system
spec:
  valuesContent: |-
    service:
      type: ClusterIP
EOF

curl -fsSL https://get.k3s.io -o /opt/braid/install-k3s.sh
sudo env INSTALL_K3S_CHANNEL=stable sh /opt/braid/install-k3s.sh
sudo k3s kubectl wait --for=condition=Ready nodes --all --timeout=300s
for attempt in $(seq 1 60); do
  if sudo k3s kubectl -n kube-system get deployment traefik >/dev/null 2>&1; then
    break
  fi
  sleep 5
done
sudo k3s kubectl -n kube-system rollout status deployment/traefik --timeout=300s
```

Por quê: k3s instala Kubernetes, DNS interno, storage local, métricas e Traefik.
Desativar `servicelb` evita os pods que normalmente publicariam 80/443 no host.
`ClusterIP` dá ao Traefik apenas um endereço interno. O arquivo de configuração
do Traefik é criado antes do primeiro start para essa intenção estar presente
desde a instalação.

O kubeconfig contém credencial de administrador. `0640` deixa apenas root e
`k3s-admin` lerem; não usamos `0644`. `secrets-encryption` cifra Secrets no
armazenamento do cluster, mas um administrador ainda consegue lê-los.

Saia e reconecte mais uma vez para receber o grupo `k3s-admin`. Depois:

```bash
source /opt/braid/env.sh
umask 077
kubectl get nodes -o wide
kubectl -n kube-system get svc traefik
kubectl get svc -A
kubectl -n kube-system get pods
k3s --version | tee /opt/braid/k3s-version.txt
swapon --show
```

Esperado: nó `Ready`, Traefik `ClusterIP` sem EXTERNAL-IP e nenhum pod
`svclb-traefik`. Aguarde todos os componentes ficarem prontos antes de continuar.
Não copie kubeconfig para a internet: todos os comandos administrativos deste
documento rodam na VPS, pela sua sessão SSH.

Referências: [opções do servidor k3s](https://docs.k3s.io/cli/server),
[Traefik e ServiceLB](https://docs.k3s.io/networking/networking-services),
[swap no Kubernetes](https://kubernetes.io/docs/concepts/cluster-administration/swap-memory-management/).

## 7. Baixar o código privado da aplicação

O SSH de entrada da VPS e o acesso de saída ao GitHub são coisas diferentes.
Vamos gerar uma chave **nova e somente de leitura** para o repositório.

**Servidor / Bash:**

```bash
ssh-keygen -t ed25519 -f /opt/braid/private/github-deploy -N "" -C "timeline-vps-readonly"
cat /opt/braid/private/github-deploy.pub
```

**Navegador:** abra `devamaral2/timeline_project` no GitHub, vá em
**Settings → Deploy keys → Add deploy key**. Nomeie `timeline-vps-readonly`,
cole a saída pública e **deixe Allow write access desmarcado**. Salve.

**Servidor / Bash:**

```bash
export GIT_SSH_COMMAND="ssh -i /opt/braid/private/github-deploy -o IdentitiesOnly=yes"
git clone git@github.com:devamaral2/timeline_project.git /opt/braid/src
cd /opt/braid/src
git status --short
git rev-parse HEAD
```

Na primeira conexão, SSH pode pedir confirmação da chave do host GitHub.
Compare a impressão exibida com
[as impressões oficiais do GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints)
antes de responder `yes`. Não desative a verificação de host.

Esperado: clone concluído, `git status --short` sem alterações. É esse commit
publicado no GitHub que será construído; alterações só no seu computador
precisam ser commitadas/enviadas para fazerem parte do deploy.

Instale os scripts versionados que serão usados pelo primeiro deploy e pelo
GitHub Actions:

```bash
sudo install -m 0750 -o root -g root ops/production/check-auth-schema.sh /opt/braid/bin/check-auth-schema.sh
sudo install -m 0750 -o root -g root ops/production/backup.sh /opt/braid/bin/backup.sh
sudo install -m 0640 -o root -g root ops/production/backup-lib.sh /opt/braid/bin/backup-lib.sh
sudo install -m 0750 -o root -g root ops/production/braid-deploy-wrapper.sh /opt/braid/bin/braid-deploy
sudo install -m 0755 -o root -g root ops/production/ssh-deploy-entry.sh /opt/braid/bin/ssh-deploy-entry
sudo install -m 0644 -o root -g root ops/production/apps.template.yaml /opt/braid/k8s/apps.template.yaml
```

Crie a identidade exclusiva do GitHub Actions. Gere o par de chaves no seu
computador, nunca na VPS, e coloque a chave privada em
`production.PROD_SSH_PRIVATE_KEY` no GitHub:

```bash
sudo useradd --system --home-dir /var/lib/gha-deploy --create-home --shell /bin/bash gha-deploy || true
sudo usermod --shell /bin/bash gha-deploy
sudo install -d -m 0700 -o gha-deploy -g gha-deploy /var/lib/gha-deploy/.ssh
read -rp "Chave pública do GitHub Actions: " GHA_PUBLIC_KEY
[[ "$GHA_PUBLIC_KEY" =~ ^ssh-ed25519[[:space:]]+[A-Za-z0-9+/=]+([[:space:]].*)?$ ]] || { echo "Chave SSH inválida"; exit 1; }
printf 'restrict,command="/opt/braid/bin/ssh-deploy-entry" %s\n' "$GHA_PUBLIC_KEY" | sudo tee /var/lib/gha-deploy/.ssh/authorized_keys >/dev/null
sudo chown gha-deploy:gha-deploy /var/lib/gha-deploy/.ssh/authorized_keys
sudo chmod 600 /var/lib/gha-deploy/.ssh/authorized_keys
printf '%s\n' 'gha-deploy ALL=(root) NOPASSWD: /opt/braid/bin/braid-deploy *' | sudo tee /etc/sudoers.d/braid-github-deploy >/dev/null
sudo chmod 440 /etc/sudoers.d/braid-github-deploy
sudo visudo -cf /etc/sudoers.d/braid-github-deploy
```

### Verificação obrigatória do auth antes de continuar

**Servidor / Bash:**

```bash
/opt/braid/bin/check-auth-schema.sh
```

O código e as migrations desta versão devem informar **6 versus 6**.
Não avance ao passo 8 se os números divergirem. Números iguais são uma
condição necessária, não prova suficiente: a correção precisa alinhar também os
campos e fluxos e validar a integração.
Não edite uma migration já aplicada nem suprima arquivos para passar na checagem.

## 8. Configurar autenticação e credenciais externas

O web e a API usam o serviço `apps/auth`. O login do web usa sessão em
cookies httpOnly; a API consulta `GET /auth/me` no serviço de autenticação.
O Firebase do mobile não participa deste deploy web/API.

Nenhum pod lê o 1Password, e nenhuma imagem leva o carregador dele. Cada serviço recebe o próprio Secret, que **você** envia do
seu computador depois que os manifests estiverem aplicados (passo 13), como diz o [runbook de 1Password](./onepassword.md):

| Serviço | Secret | Environment (1Password) | Variáveis |
| --- | --- | --- | --- |
| auth | `auth-secrets` | `auth_prod` | `AUTH_KEY_ENCRYPTION_KEY` |
| worker (pod próprio, ADR 0071) | `worker-secrets` | `worker_prod` | `VAULT_PRIVATE_KEY`, `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_VISION_MODEL`, `FREE_REQUEST_LIMIT` |
| API (sem segredo) | ConfigMap `api-config` | `api_prod` | `VAULT_PUBLIC_KEY` |
| web, MCP | nenhum | — | — |

Os Environments e o primeiro envio estão no [roteiro do dono](./troca-segredos-por-servico.md). `AUTH_KEY_ENCRYPTION_KEY` de uma
instalação nova nasce no seu computador (`openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`) e vai direto para o
aplicativo do 1Password: não passa por arquivo nem por argumento de comando.

Endereços, portas, `NODE_ENV` e limites de senha vêm dos manifests versionados
(`ops/production/apps.template.yaml`), o endereço público do web sai do `DOMAIN`
da instalação (`https://web.DOMAIN`) e o emissor e o público do token são
constantes do auth.

Se a aplicação usar IA, configure também o par de chaves do vault (`VAULT_PUBLIC_KEY` no `api_prod` e `VAULT_PRIVATE_KEY` no
`worker_prod`: cada pessoa usa o modelo e a chave dela) e o modelo do app (`FREE_MODEL_API_KEY`, `FREE_MODEL`,
`FREE_REQUEST_LIMIT`; a lista completa está em [worker.md](./worker.md) e os pré-requisitos de produção em
[agent-runs.md](./agent-runs.md)). Sem elas, os recursos de IA ficam indisponíveis, mas o serviço de autenticação não depende
delas.

## 9. Criar namespaces e as senhas que ficam no servidor

Namespace agrupa recursos. Secret guarda credenciais para que não precisem
ficar dentro de imagens ou manifests de aplicação.

**Servidor / Bash — esta geração é só para o primeiro deploy:**

```bash
kubectl create namespace braid
kubectl create namespace observability
kubectl create namespace edge

test ! -e /opt/braid/private/generated.env || { echo "Senhas já existem; não regenere"; exit 1; }
umask 077
GRAFANA_PASSWORD=$(openssl rand -hex 24)

printf '%s\n' "GRAFANA_PASSWORD=$GRAFANA_PASSWORD" > /opt/braid/private/generated.env
chmod 600 /opt/braid/private/generated.env

read -rsp "Passphrase do backup cifrado: " BACKUP_PASSPHRASE; echo
printf '%s' "$BACKUP_PASSPHRASE" > /opt/braid/private/backup-passphrase
unset BACKUP_PASSPHRASE
chmod 600 /opt/braid/private/backup-passphrase
```

Abra `nano /opt/braid/private/generated.env`, copie o valor para seu
gerenciador de senhas e saia sem alterar. **Não gere outra senha se a conexão
cair.** Para retomar, carregue o arquivo:

```bash
source /opt/braid/env.sh
source /opt/braid/private/generated.env

kubectl -n observability create secret generic grafana-admin \
  --from-literal=admin-user=admin \
  --from-literal=admin-password="$GRAFANA_PASSWORD"
kubectl -n braid get secrets
kubectl -n observability get secrets
```

Os Secrets `auth-secrets` e `worker-secrets` ainda não existem, de propósito: o `pnpm secrets:push` os cria no passo 13.

Não copie `private/` para o Git. Base64 em um Secret não é proteção por si só.
O backup não leva `private/`: a cópia externa da senha é a que você acabou de
guardar no gerenciador de senhas.

## 10. Banco de dados: nada a subir

A API e o auth guardam tudo em arquivos SQLite nos volumes dos próprios pods ([ADR 0024](../adr/0024-api-em-sqlite-sem-orm.md) e
[ADR 0025](../adr/0025-auth-em-sqlite.md)). Não há PostgreSQL, StatefulSet, PVC nem senha de banco a criar, e o `deploy-release.sh`
e o `backup.sh` não os conhecem mais (#461). Se esta VPS veio de uma instalação anterior e ainda tem o `postgres` (StatefulSet,
Service, volume) ou o Secret `postgres-env`, são restos: remova-os quando conferir que nada os usa (passo do dono em
[1Password](./onepassword.md#tirar-o-que-sobrou-do-caminho-antigo-passos-do-dono)).

## 11. Fila de jobs de IA: nada a subir

As execuções de IA ficam no `agents.db`, um arquivo SQLite no volume `api-data`
do pod ([ADR 0024](../adr/0024-api-em-sqlite-sem-orm.md)), criado pelas
migrations que o `initContainer` `migrate` aplica antes de o pod da API subir. O worker é um pod
próprio ([ADR 0071](../adr/0071-api-e-worker-em-dois-pods.md)), ligado só depois da API, e lê esse banco; não há broker, Service, Secret nem variável obrigatória
para a fila. O runbook das execuções é [agent-runs.md](./agent-runs.md).

Se esta VPS já recebeu uma versão anterior deste roteiro, ela ainda tem o
broker que a API deixou de usar: um StatefulSet com o volume dele, um Service,
um Secret, o Ingress e a rota do Tunnel do painel da fila, a aplicação Access
desse painel e duas variáveis no Environment de produção (a URL do broker e o
prefixo das filas). Nada disso é lido pela versão atual. Remova depois de
implantar a API nova e confirmar que ela está pronta; apagar o volume é
irreversível, mas ele só guardava mensagens da fila antiga.

## 12. Construir as imagens e aplicar migrations

**Migration** é um arquivo versionado que cria/altera a estrutura do banco.
Não vamos gerar migrations no servidor: aplicaremos as que vieram no Git.

Os Dockerfiles têm estágios: `builder` contém ferramentas de compilação e
migrations; o estágio final contém o necessário para executar o app.
Vamos reutilizar esses estágios existentes, sem criar outro sistema de migrations.

**Servidor / Bash:**

```bash
cd /opt/braid/src
export SHA=$(git rev-parse HEAD)
printf 'export SHA=%q\n' "$SHA" > /opt/braid/release.env

docker build -f apps/api/Dockerfile -t "braid-api:$SHA" .
docker build -f apps/auth/Dockerfile -t "braid-auth:$SHA" .
docker build -f apps/web/Dockerfile -t "braid-web:$SHA" .
```

Cada comando precisa terminar com código de sucesso. O ponto final indica
que o contexto é a raiz do monorepo. Não execute de dentro de `apps/*`.
O web não precisa de segredo nem de 1Password em build time: o destino do
rewrite (`BACKEND_URL`) é o `ARG` versionado do `apps/web/Dockerfile`.

Não há passo de migração aqui: a API e o auth guardam tudo em arquivos SQLite
nos volumes dos próprios pods e aplicam as migrations pendentes ao subir, depois
de copiar o arquivo ([ADR 0024](../adr/0024-api-em-sqlite-sem-orm.md) e
[ADR 0025](../adr/0025-auth-em-sqlite.md)). Os bancos `braid` e `braid_auth` do
PostgreSQL, se existirem de uma instalação anterior, não são mais lidos e o
deploy não copia nada deles. A cópia pontual dos dados de acesso, se ainda for
preciso, é um comando do dono ([runbook do banco do auth](./auth-database.md)).

Importe as imagens finais no runtime do k3s:

```bash
source /opt/braid/release.env
docker save "braid-api:$SHA" "braid-auth:$SHA" "braid-web:$SHA" \
  -o /opt/braid/images.tar
sudo k3s ctr images import /opt/braid/images.tar
sudo k3s ctr images list | grep -F "$SHA"
```

Esperado: as três imagens aparecem. Docker e k3s têm armazenamentos de imagens
diferentes; construir com Docker sem importar causaria `ErrImageNeverPull`.

## 13. Subir web, API e auth

Um **Deployment** mantém o número desejado de cópias do app. Um **Service** dá
um nome estável para acessá-lo mesmo quando o pod é substituído. **Probes**
verificam se está pronto e se precisa reiniciar.

**Servidor / Bash:**

```bash
cp /opt/braid/src/ops/production/apps.template.yaml /opt/braid/k8s/apps.template.yaml
source /opt/braid/release.env
source /opt/braid/env.sh
sed -e "s/REPLACE_SHA/$SHA/g" -e "s/REPLACE_DOMAIN/$DOMAIN/g" /opt/braid/k8s/apps.template.yaml > /opt/braid/k8s/apps.yaml
kubectl apply -f /opt/braid/k8s/apps.yaml
# A rede do app (ADR 0086), com os endereços deste cluster: sem ela nada está restrito.
bash /opt/braid/src/ops/production/network-policies.sh | kubectl apply -f -
kubectl -n braid get pods
```

O manifesto deixa o `worker` com zero réplicas de propósito (ADR 0071): ele só sobe depois da API, pelo deploy, ou à mão com
`kubectl -n braid scale deployment/worker --replicas=1` depois de `worker-secrets` existir e de a API estar pronta (`rollout status deployment/api`). Os pods do auth e do worker **esperam
o Secret deles**: sem `auth-secrets` e `worker-secrets` ficam em `CreateContainerConfigError: secret "…" not found`, e a API, o
`web` e o MCP, que não têm Secret, sobem. Do seu computador, envie
os dois (primeiro o auth) e espere ([detalhes e o que fazer se o envio disser `não ficou pronto`](./onepassword.md#um-secret-por-serviço-pnpm-secretspush)):

```bash
pnpm secrets:push auth
pnpm secrets:push api
pnpm secrets:push worker
kubectl -n braid scale deployment/worker --replicas=1   # no servidor, se o worker ainda estiver parado
```

**Servidor / Bash:**

```bash
for app in api auth web; do
  kubectl -n braid rollout status "deployment/$app" --timeout=300s || exit 1
done
```

Esperado: os três Deployments prontos. A API ainda não tem health HTTP próprio;
a probe TCP só prova que a porta abriu. O teste real de login e acesso ao banco
será feito mais adiante. Auth cria a chave de assinatura no boot, por isso
precisa do banco migrado e das permissões **antes** de iniciar.

## 14. Instalar Prometheus e Grafana

Prometheus coleta métricas; Grafana desenha os painéis. Usaremos o chart
`kube-prometheus-stack`: um pacote Helm com esses componentes e integrações
Kubernetes. Helm instala recursos Kubernetes; não é outro runtime.

**Servidor / Bash:**

```bash
curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 \
  -o /opt/braid/install-helm.sh
bash /opt/braid/install-helm.sh
helm version
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
helm show chart prometheus-community/kube-prometheus-stack > /opt/braid/monitoring-chart.yaml
CHART_VERSION=$(awk '$1 == "version:" {print $2}' /opt/braid/monitoring-chart.yaml)
test -n "$CHART_VERSION"
printf '%s\n' "$CHART_VERSION" > /opt/braid/monitoring-version.txt
```

Isso registra a versão escolhida para não atualizar o chart acidentalmente
numa reaplicação. Agora configure armazenamento e consumo:

```bash
cat > /opt/braid/k8s/monitoring-values.yaml <<EOF
alertmanager:
  enabled: false
kubeEtcd:
  enabled: false
kubeControllerManager:
  enabled: false
kubeScheduler:
  enabled: false
kubeProxy:
  enabled: false
prometheus:
  prometheusSpec:
    retention: 3d
    retentionSize: 8GB
    resources:
      requests: {cpu: 100m, memory: 512Mi}
      limits: {cpu: "1", memory: 1536Mi}
    storageSpec:
      volumeClaimTemplate:
        spec:
          storageClassName: local-path
          accessModes: [ReadWriteOnce]
          resources:
            requests: {storage: 10Gi}
grafana:
  admin:
    existingSecret: grafana-admin
    userKey: admin-user
    passwordKey: admin-password
  persistence:
    enabled: true
    storageClassName: local-path
    size: 2Gi
  resources:
    requests: {cpu: 50m, memory: 128Mi}
    limits: {cpu: 500m, memory: 512Mi}
  grafana.ini:
    server:
      root_url: https://grafana.$DOMAIN
  ingress:
    enabled: true
    ingressClassName: traefik
    annotations:
      traefik.ingress.kubernetes.io/router.entrypoints: web
    hosts:
      - grafana.$DOMAIN
prometheus-node-exporter:
  hostNetwork: false
  service:
    hostPort: null
EOF

helm upgrade --install monitoring prometheus-community/kube-prometheus-stack \
  --namespace observability \
  --version "$(cat /opt/braid/monitoring-version.txt)" \
  -f /opt/braid/k8s/monitoring-values.yaml \
  --wait --timeout 15m
kubectl -n observability get pods,pvc,svc
```

Esperado: pods prontos e volumes `Bound`. Desabilitamos alvos que o k3s não
expõe como uma instalação Kubernetes convencional, evitando painéis cheios
de falhas de coleta esperadas. Alertmanager ficou desligado: **não há envio de
alertas configurado**. Também evitamos publicar node-exporter em uma porta do host.

Não haverá métricas de negócio nem logs dos apps no Grafana automaticamente.
Os painéis iniciais mostram recursos do cluster. Logs continuam em `kubectl logs`.

Referências: [instalação do Helm](https://helm.sh/docs/intro/install/),
[valores do chart](https://github.com/prometheus-community/helm-charts/blob/main/charts/kube-prometheus-stack/values.yaml).

## 15. Criar as rotas do Traefik

**Ingress** liga um hostname a um Service. Todos usarão a mesma porta interna
`web` do Traefik, que recebe o tráfego do túnel. O HTTPS termina na Cloudflare;
não configure redirecionamento HTTP→HTTPS no Traefik neste fluxo.

**Servidor / Bash:**

```bash
source /opt/braid/env.sh
# O host `api` vai para o auth: ele confere quem chama e repassa `/api/*` à API por dentro do cluster.
for mapping in "timeline web 3000" "api auth 3002" "auth auth 3002"; do
  read -r sub service port <<< "$mapping"
  cat > "/opt/braid/k8s/ingress-$sub.yaml" <<EOF
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: $sub
  namespace: braid
  annotations:
    traefik.ingress.kubernetes.io/router.entrypoints: web
spec:
  ingressClassName: traefik
  rules:
    - host: $sub.$DOMAIN
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: $service
                port:
                  number: $port
EOF
  kubectl apply -f "/opt/braid/k8s/ingress-$sub.yaml"
done
kubectl get ingress -A
```

O laço cria três arquivos. O Ingress do Grafana foi criado pelo Helm no passo
anterior. O campo ADDRESS pode ficar vazio com Traefik ClusterIP; isso não é erro.

Depois da primeira instalação, os três Ingress são reaplicados a cada deploy a
partir de `ops/production/ingress.template.yaml` (o deploy troca o domínio), para
que uma cópia manual em `/opt/braid/k8s` não deixe um host apontando para outro
serviço. O host da API aponta para o **auth** de propósito, e a NetworkPolicy
`rede-api` impede qualquer outro pod, inclusive o Traefik, de
abrir conexão com a API. As outras conversas permitidas estão no [mapa da rede](../rede-do-cluster.md). O deploy prova as duas coisas e falha se alguma não valer.

Teste o roteamento **antes** de envolver a Cloudflare:

```bash
TRAEFIK_IP=$(kubectl -n kube-system get svc traefik -o jsonpath='{.spec.clusterIP}')
curl -fsS -o /dev/null -w 'web=%{http_code}\n' -H "Host: timeline.$DOMAIN" "http://$TRAEFIK_IP"
curl -fsS -H "Host: auth.$DOMAIN" "http://$TRAEFIK_IP/health/ready"
curl -fsS -H "Host: auth.$DOMAIN" "http://$TRAEFIK_IP/.well-known/jwks.json" | jq -e '.keys | length > 0'
curl -fsS -H "Host: api.$DOMAIN" "http://$TRAEFIK_IP/health/ready"
curl -sS -o /dev/null -w 'api=%{http_code}\n' -H "Host: api.$DOMAIN" "http://$TRAEFIK_IP/api/tasks"
```

Esperado: web 200, readiness do auth saudável nos dois hosts (`/health/ready` só
existe no auth, então prova que `api.*` chega a ele), `true` para existência de chave
pública e 401 na API sem token. `jq` aqui lê o array `keys` do JSON e verifica
se há pelo menos uma chave. Um 401 prova proteção da rota, não sucesso do banco.

## 16. Proteger os painéis no Cloudflare Access

Faça isto **antes** de publicar as rotas do Tunnel. Access é a tela de
autenticação da Cloudflare anterior ao app; evita deixar o painel administrativo
acessível só com sua senha interna.

**Navegador:**

1. Abra **Zero Trust / Cloudflare One** na conta Cloudflare.
2. Se for o primeiro acesso, crie o nome da equipe e conclua o onboarding.
scolha o plano adequado ao número de administradores; confira os termos
presentados. Isso não instala VPN nem WARP no computador.
3. Em **Settings → Authentication → Login methods** (ou **Integrations →
dentity providers**, conforme a interface), habilite **One-time PIN**.
le envia um código ao seu e-mail.
4. Em **Access → Applications → Add an application**, escolha **Self-hosted**.
5. Crie a aplicação `Grafana` com hostname público `grafana.SEUDOMINIO`,
em caminho restrito. Defina duração de sessão de uma hora.
6. Adicione uma policy `Allow`. Em **Include**, escolha **Emails** e coloque
omente seu e-mail completo. Não escolha `Everyone` nem `Bypass`.
elecione One-time PIN como método de login e salve.
7. Repita para `auth.SEUDOMINIO`, sempre cobrindo todo
 hostname e permitindo só os administradores escolhidos.
8. Confira na lista que existem as duas aplicações e suas policies.

Não coloque Access em `timeline` ou `api` neste roteiro: os clientes usam a
sessão do `apps/auth`. Uma tela de login Access no caminho quebraria requisições
de API e o cliente mobile.

Referências: [aplicação self-hosted no Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/),
[configurar One-time PIN](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).

## 17. Criar o Tunnel e seu conector no k3s

**Navegador:** no painel Cloudflare, abra **Networking → Tunnels**.
Em interfaces anteriores, fica em **Zero Trust → Networks → Connectors →
Cloudflare Tunnels**. Clique **Create a tunnel**, escolha `cloudflared` se
perguntado, e nomeie `timeline-vps`.

Na etapa do conector, selecione Docker e copie **somente o token** mostrado
depois de `--token`. Não execute o comando Docker sugerido pelo painel:
vamos rodar o conector como Deployment no k3s.

**Servidor / Bash:**

```bash
read -rsp "Token do Tunnel: " TUNNEL_TOKEN; echo
kubectl -n edge create secret generic cloudflared-token --from-literal=token="$TUNNEL_TOKEN"
unset TUNNEL_TOKEN

cat > /opt/braid/k8s/cloudflared.yaml <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: cloudflared, namespace: edge}
spec:
  replicas: 1
  selector:
    matchLabels: {app: cloudflared}
  template:
    metadata:
      labels: {app: cloudflared}
    spec:
      automountServiceAccountToken: false
      containers:
        - name: cloudflared
          image: cloudflare/cloudflared:latest
          args:
            - tunnel
            - --no-autoupdate
            - --metrics
            - 0.0.0.0:2000
            - run
          env:
            - name: TUNNEL_TOKEN
              valueFrom:
                secretKeyRef: {name: cloudflared-token, key: token}
          ports:
            - {name: metrics, containerPort: 2000}
          readinessProbe:
            httpGet: {path: /ready, port: metrics}
            periodSeconds: 10
          livenessProbe:
            httpGet: {path: /ready, port: metrics}
            initialDelaySeconds: 30
            periodSeconds: 20
            failureThreshold: 6
          resources:
            requests: {cpu: 50m, memory: 64Mi}
            limits: {cpu: 500m, memory: 256Mi}
EOF
kubectl apply -f /opt/braid/k8s/cloudflared.yaml
kubectl -n edge rollout status deployment/cloudflared --timeout=300s
kubectl -n edge logs deployment/cloudflared --tail=30
```

Esperado: conector `Healthy` no painel e registro de conexões estabelecidas.
O pod não recebe Service público. O token autoriza conectar à sua conta; guarde-o
como segredo. Para usar uma versão reprodutível nas próximas reaplicações,
fixe agora o digest da imagem que acabou de iniciar:

```bash
CLOUDFLARED_IMAGE=$(kubectl -n edge get pods -l app=cloudflared -o jsonpath='{.items[0].status.containerStatuses[0].imageID}')
CLOUDFLARED_IMAGE=${CLOUDFLARED_IMAGE#docker-pullable://}
[[ "$CLOUDFLARED_IMAGE" == *@sha256:* ]] || { echo "Digest não encontrado"; exit 1; }
sed -i "s|cloudflare/cloudflared:latest|$CLOUDFLARED_IMAGE|" /opt/braid/k8s/cloudflared.yaml
kubectl apply -f /opt/braid/k8s/cloudflared.yaml
kubectl -n edge rollout status deployment/cloudflared --timeout=300s
```

Referência: [cloudflared no Kubernetes](https://developers.cloudflare.com/tunnel/deployment-guides/kubernetes/).

## 18. Publicar os quatro endereços pelo Tunnel

**Navegador:** abra `timeline-vps`, **Routes → Add route → Published application**
(ou **Public Hostnames → Add a public hostname** na interface anterior).

Crie **uma rota por linha** desta tabela:


| Subdomain  | Domain      | Type | URL                                        | HTTP Host Header      |
| ---------- | ----------- | ---- | ------------------------------------------ | --------------------- |
| `timeline` | seu domínio | HTTP | `traefik.kube-system.svc.cluster.local:80` | `timeline.SEUDOMINIO` |
| `api`      | seu domínio | HTTP | `traefik.kube-system.svc.cluster.local:80` | `api.SEUDOMINIO`      |
| `auth`     | seu domínio | HTTP | `traefik.kube-system.svc.cluster.local:80` | `auth.SEUDOMINIO`     |
| `grafana`  | seu domínio | HTTP | `traefik.kube-system.svc.cluster.local:80` | `grafana.SEUDOMINIO`  |


Deixe **Path vazio**. Em cada rota, abra **Additional application settings →
HTTP settings → HTTP Host Header** e preencha o hostname completo indicado.
Esse header é como o Traefik escolhe a aplicação. Não coloque `localhost` na
URL: dentro do conector isso apontaria para o próprio pod cloudflared.

Salve cada rota. A Cloudflare cria o registro DNS correspondente ao túnel.
Se houver conflito de hostname, confira em **DNS → Records** e remova somente
o registro anterior daquele subdomínio que você está substituindo.

Não crie rota curinga `*` nem encaminhe diretamente para o Grafana:
a tabela garante que todas as aplicações passam pelo Traefik.

O navegador continua usando **HTTPS**; `HTTP` nessa tabela descreve apenas o
trecho interno do conector até o Traefik, dentro da VPS. Não marque opções
`No TLS Verify`: não são necessárias. A opção Full (strict) da zona não cria
um certificado interno nem transforma esta URL HTTP em HTTPS.

Referências: [rotas do Tunnel](https://developers.cloudflare.com/tunnel/routing/),
[HTTP Host Header](https://developers.cloudflare.com/tunnel/advanced/origin-parameters/).

## 19. Validar o resultado completo

**Servidor / Bash:**

```bash
source /opt/braid/env.sh
kubectl get pods -A
kubectl get pvc -A
kubectl get svc -A
kubectl get ingress -A
kubectl top nodes
kubectl top pods -A
dig +short "timeline.$DOMAIN"
curl -fsS -o /dev/null -w '%{http_code}\n' "https://timeline.$DOMAIN"
curl -sS -o /dev/null -w '%{http_code}\n' "https://api.$DOMAIN/api/tasks"
```

Esperado: pods prontos (Jobs de instalação podem aparecer `Completed`), volumes
`Bound`, serviços internos `ClusterIP`, web 200 e API 401 sem token.
O DNS público deve apontar para a borda Cloudflare, não diretamente para a VPS.

**Navegador:**

1. Abra `https://timeline.SEUDOMINIO`, faça login Google e crie uma tarefa de
este. Recarregue a página: ela precisa continuar lá. Isso verifica
avegador → Cloudflare → Traefik → web → API → banco.
2. Em janela anônima, abra `https://grafana.SEUDOMINIO`. Deve pedir o código
o Access **antes** do login Grafana. Use `admin` e a `GRAFANA_PASSWORD`
uardada. Abra **Dashboards → Browse** e um painel Kubernetes.
3. Em `https://auth.SEUDOMINIO/health/ready`, autentique no Access e confirme
 resposta saudável. O auth é uma API; não espere uma página de login em `/`.
4. Sem sessão Access, um pedido a esses dois hosts deve receber o desafio,
edirecionamento para login ou recusa. Nunca o conteúdo administrativo.

**Computador / PowerShell**, fora da VPS: verifique as portas do IPv4 informado.

```powershell
$VpsAddress = "179.199.138.185"
22,80,443,6443,10250,5432,5672,15672,9090,9100 | ForEach-Object {
  [pscustomobject]@{
    Porta = $_
    Acessivel = Test-NetConnection -ComputerName $VpsAddress -Port $_ -InformationLevel Quiet -WarningAction SilentlyContinue
  }
}
```

Esperado: somente 22 acessível a partir do computador autorizado. As demais
devem retornar `False`. Se você restringiu SSH a outro IP, 22 pode falhar fora
desse IP. Testes de portas bloqueadas podem demorar.

Como a VPS também tem IPv6, repita de uma rede com IPv6 funcional:

```powershell
$VpsAddress = "2a02:4780:6e:2251::1"
22,80,443,6443,10250,5432,5672,15672,9090,9100 | ForEach-Object {
  [pscustomobject]@{
    Porta = $_
    Acessivel = Test-NetConnection -ComputerName $VpsAddress -Port $_ -InformationLevel Quiet -WarningAction SilentlyContinue
  }
}
```

Se seu computador não tem conectividade IPv6, esse teste inconclusivo não prova
bloqueio. Confira também regras IPv6 no UFW e no firewall da hospedagem.

Um timeout **ou conexão recusada** nas portas fechadas é aceitável. Uma resposta
HTTP do app pelo IP direto não é: revise os Services e os serviços antigos
do host antes de considerar a publicação protegida por Access.

### O que “tudo funcionando” significa aqui

Web, API, auth, banco, Prometheus, Grafana e Tunnel devem estar prontos.
O app Android usa `https://api.SEUDOMINIO` como `BuildConfig.API_BASE_URL` em seu
próprio build; a geração/instalação nativa não faz parte de subir servidores na
VPS.

Se deixou OpenRouter pendente, os recursos de IA continuam pendentes.
O auth toma o endereço do cliente do
`cf-connecting-ip` quando a conexão vem da rede dos pods (`AUTH_TRUSTED_PROXIES`,
[ADR 0083](../adr/0083-sessao-endereco-real-e-limites.md)); confira depois de publicar
([Endereço real de quem chama](#endereço-real-de-quem-chama-544-adr-0083)).

### Bootstrap e atualização única da senha do administrador do Auth

Depois de publicar os três Deployments, crie o primeiro convite administrativo
uma única vez. O comando só funciona enquanto ainda não existe administrador.

```bash
read -rp "Nome do administrador: " ADMIN_NAME
read -rp "E-mail do administrador: " ADMIN_EMAIL
kubectl -n braid exec deployment/auth -- \
  node apps/auth/dist/cli/bootstrap-admin.cli.js \
  --email "$ADMIN_EMAIL" --name "$ADMIN_NAME"
unset ADMIN_NAME ADMIN_EMAIL
```

Abra o `invite=...` retornado no host `https://timeline.SEUDOMINIO` e aceite o
convite com uma senha inicial. Depois de criar e ativar o administrador, faça
uma única atualização explícita da senha. O comando aplica a política de senha, consulta
o bloqueio de senhas comprometidas, grava auditoria e revoga as sessões atuais.
Não passe a senha como argumento nem a coloque em um Secret do GitHub.

**Servidor / Bash, com o pod do Auth pronto:**

```bash
read -rp "E-mail do administrador ativo: " ADMIN_EMAIL
read -rsp "Nova senha: " ADMIN_PASSWORD; echo
printf '%s\n' "$ADMIN_PASSWORD" | kubectl -n braid exec -i deployment/auth -- \
  node apps/auth/dist/cli/update-password.cli.js \
  --email "$ADMIN_EMAIL"
unset ADMIN_EMAIL ADMIN_PASSWORD
```

Esperado: `password updated` e o número de sessões revogadas. Confirme login
com a nova senha e confirme que a senha anterior não funciona.

## 20. Fazer backup e guardar fora da VPS

Execute agora, **antes de armazenar dados importantes**, e repita diariamente
enquanto estiver usando este deploy, além de antes de cada atualização.
O deploy do GitHub Actions executa este mesmo backup antes de cada release. A
rotina diária (`backup-daily.sh` + `braid-backup.timer`) copia o pacote para
fora da VPS quando `BACKUP_OFFSITE_DIR` está no `/opt/braid/backup.env`, aplica
a retenção (7 diários, 4 semanais, 3 mensais) e avisa quando falha se
`BACKUP_ALERT_WEBHOOK` estiver preenchido (`ops/production/backup.env.example`).
Sem os dois valores o backup local funciona e o resultado diz que estão
ausentes.

O pacote leva os bancos, a pasta das skills e dos agentes (`agent-files.tar`), os manifests e a configuração. **Não
leva segredo nenhum**: nem Secret do cluster, nem a pasta `/opt/braid/private`. Quem restaura os repõe
([restaurar um backup](./restaurar-backup.md)).
A cópia cifrada precisa sair da VPS para sobreviver à perda do servidor.
Os bancos são consistentes individualmente, mas não são uma transação
conjunta entre eles. O pacote é autenticado (`.hmac`); um pacote antigo, sem
`.hmac`, só abre com o script antigo do histórico do git (ver
[restaurar um backup](./restaurar-backup.md)).

**Servidor / Bash:**

```bash
cp /opt/braid/src/ops/production/backup.sh /opt/braid/bin/backup.sh
cp /opt/braid/src/ops/production/backup-lib.sh /opt/braid/bin/backup-lib.sh
cp /opt/braid/src/ops/production/backup-daily.sh /opt/braid/bin/backup-daily.sh
chmod 700 /opt/braid/bin/backup.sh /opt/braid/bin/backup-daily.sh
chmod 600 /opt/braid/bin/backup-lib.sh
/opt/braid/bin/backup.sh

# Rotina diária (systemd do servidor): copie as unidades e ative o timer.
sudo cp /opt/braid/src/ops/production/braid-backup.service /opt/braid/src/ops/production/braid-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now braid-backup.timer
systemctl list-timers braid-backup.timer

# Valores que só o dono preenche, em /opt/braid/backup.env (veja ops/production/backup.env.example):
#   BACKUP_OFFSITE_DIR=/mnt/braid-backup    (pasta montada fora da VPS)
#   BACKUP_ALERT_WEBHOOK=https://...         (webhook de aviso de falha)
sudoedit /opt/braid/backup.env
chmod 600 /opt/braid/backup.env
```

A cópia instalada não se atualiza sozinha: repita o `cp` quando o `backup.sh`, o `backup-lib.sh` ou o `backup-daily.sh` mudarem no repositório (o `backup.sh` carrega o `backup-lib.sh` da pasta dele; sem ele, a rotina diária falha no primeiro `source`).
O script usa a passphrase root-only criada no passo 9. Guarde uma cópia dela no
gerenciador de senhas: sem ela não há recuperação, e ela não vai dentro do pacote.

As cópias em claro dos bancos só existem na pasta enquanto o script roda: no fim sobram o pacote cifrado, o `.hmac` (a
autenticação) e o `.sha256` (o checksum de transporte). O próprio `backup.sh` reabre o pacote e confere integridade e
contagem de linhas antes de dizer que deu certo. Mantenha o acesso da VPS restrito e não disponibilize esse diretório
por Ingress. O checksum serve para comparar a transferência; o `.hmac` recusa um pacote alterado antes de decifrar.

**Computador / PowerShell:** informe o mesmo usuário e a chave privada que
você já usa no SSH. No último campo, cole o caminho que o script acabou de imprimir.

```powershell
$SshUser = Read-Host "Usuário SSH autorizado na VPS"
$SshKey = Read-Host "Caminho completo da sua chave SSH privada neste computador"
$RemoteBackup = Read-Host "Caminho completo impresso pelo backup, começando por /opt/braid/backups/"
$LocalBackup = Join-Path $env:USERPROFILE ("timeline-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
New-Item -ItemType Directory -Path $LocalBackup
scp -i $SshKey "${SshUser}@179.199.138.185:${RemoteBackup}/bundle.tar.gz.enc" $LocalBackup
scp -i $SshKey "${SshUser}@179.199.138.185:${RemoteBackup}/bundle.tar.gz.enc.sha256" $LocalBackup
scp -i $SshKey "${SshUser}@179.199.138.185:${RemoteBackup}/bundle.tar.gz.enc.hmac" $LocalBackup
Get-FileHash (Join-Path $LocalBackup "bundle.tar.gz.enc") -Algorithm SHA256
Get-Content (Join-Path $LocalBackup "bundle.tar.gz.enc.sha256")
```

Os hashes devem coincidir, desconsiderando maiúsculas/minúsculas. Guarde essa
pasta também em seu armazenamento externo habitual. Não apague a última cópia
verificada. Confira `df -h /` e `du -sh /opt/braid/backups` de tempos em tempos: a rotina
diária (`backup-daily.sh`) aplica a retenção de 7 diários, 4 semanais e 3
mensais, guardando sempre o mais novo e o backup de deploy recente.

### Ensaio de restauração sem substituir os bancos em uso

**Servidor / Bash:** use o timestamp exibido pelo backup. Um pacote criado pelo deploy é do root: rode com `sudo`.

```bash
read -rp "Timestamp do backup, ex. 20260907T150000Z: " BACKUP_STAMP
[[ "$BACKUP_STAMP" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || { echo "Timestamp inválido"; exit 1; }
sudo bash /opt/braid/src/ops/production/restore-check.sh "/opt/braid/backups/$BACKUP_STAMP"
```

Esperado: `api.sqlite`, `agents.sqlite` e `auth.sqlite` com `ok` e a contagem de tabelas, e `Ensaio concluido`. O script
confere o `.sha256`, abre o pacote numa pasta temporária, confere os bancos com a imagem da API no ar e apaga tudo; o
cluster e os bancos reais não são tocados.

A recuperação de um servidor perdido, do
cluster vazio ao app no ar, está em [restaurar um backup](./restaurar-backup.md).

Este backup não inclui os volumes de Prometheus/Grafana.
É proteção dos dados da aplicação e de sua configuração. O `agents.db` (os jobs e
as execuções de IA) é o arquivo `agents.sqlite` do volume da API: o `backup.sh` o copia junto do `api.sqlite`, e leva também a
pasta `AGENT_FILES_DIR` (as skills e os agentes, `/data/agent-files`) como `agent-files.tar` dentro do mesmo pacote cifrado. O
`restore-check.sh` lista essa pasta (e avisa num pacote de antes dela), e o `restore-data.sh` a devolve ao volume de um cluster
novo ([restaurar-backup.md](./restaurar-backup.md)).
Exporte dashboards personalizados do Grafana se criar algum.

## 21. Atualizar o código e voltar à imagem anterior

Depois do bootstrap, o caminho normal é o [pipeline local](pipeline-local.md): cada commit novo da `main` passa
nos testes da máquina de casa e chama a VPS com o SHA exato. O workflow
`.github/workflows/deploy-production.yml` ficou como caminho manual (`workflow_dispatch`): executa CI,
aguarda a aprovação do Environment `production` e chama a VPS com o SHA exato
do commit. O workflow não recebe as senhas da aplicação; o wrapper root-owned
usa o Environment do 1Password já configurado na VPS.

Configure no GitHub, em **Settings → Environments → production**:

- Required reviewer para aprovar o deploy;
- deployment branch restriction somente para `main`;
- variables `PROD_HOST`, `PROD_PORT` e `PROD_USER=gha-deploy`;
- secrets `PROD_SSH_PRIVATE_KEY` e `PROD_KNOWN_HOSTS`.

`PROD_KNOWN_HOSTS` deve conter a chave pública verificada do host, não a saída
de um `ssh-keyscan` executado automaticamente pelo workflow.

O workflow serializa os deploys. Se a migration ou o rollout falhar, ele para
sem tentar desfazer o banco. Só faça rollback da imagem se o schema continuar
compatível com a release anterior; se a release trouxe migrations, a volta restaura os bancos
([Voltar à release anterior](#migration-que-falha-na-subida-api-ou-auth-reiniciando)).

### Antes de publicar a saída do modelo local (ADR 0062)

`FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_VISION_MODEL` e `FREE_REQUEST_LIMIT` precisam existir, com valor, em `worker_prod`
(`FREE_MODEL` e `FREE_REQUEST_LIMIT` também em `api_prod`, iguais) e ter sido enviados antes da publicação ([troca para um segredo por serviço](./troca-segredos-por-servico.md#antes-de-publicar)).
Sem a chave o app sobe, mas todo turno vai ao agente geral e o conteúdo de fora não chega ao agente.

Antes de atualizar, execute o backup do passo 20, copie-o para fora e confira
as migrations do commit novo. **Não aplique migrations que removem/renomeiam
campos enquanto o código em uso ainda depende deles.** A versão inspecionada
deste repositório está alinhada em 6 versus 6, mas contém migrations históricas
e uma remoção de estruturas MFA inativas. A checagem de versão é necessária,
mas não substitui a revisão de compatibilidade entre o schema e o código.

**Servidor / Bash — depois de o commit estar compatível e publicado:**

```bash
source /opt/braid/env.sh
cd /opt/braid/src
test -z "$(git status --porcelain)" || { echo "Há alterações locais; pare para preservá-las"; exit 1; }
export GIT_SSH_COMMAND="ssh -i /opt/braid/private/github-deploy -o IdentitiesOnly=yes"
git pull --ff-only
cp /opt/braid/release.env /opt/braid/previous-release.env
export SHA=$(git rev-parse HEAD)
printf 'export SHA=%q\n' "$SHA" > /opt/braid/release.env
```

Repita os comandos de build, migrations e importação do **passo 12**, incluindo
a checagem de compatibilidade do auth.

O `release.env` já aponta para o commit novo, que ainda não está no cluster. Se algum
desses passos falhar antes do `apply`, devolva o registro, para a release que nunca subiu
não virar o alvo de um rollback futuro:

```bash
cp /opt/braid/previous-release.env /opt/braid/release.env
```

Para tentar de novo depois de corrigir o passo que falhou, aponte o registro outra vez para
o commit novo antes de recomeçar. Sem isso, o `source` do bloco seguinte carrega o SHA
antigo e o `apply` publica a release anterior:

```bash
cd /opt/braid/src
export SHA=$(git rev-parse HEAD)
printf 'export SHA=%q\n' "$SHA" > /opt/braid/release.env
```

Só se todos terminarem com sucesso:

```bash
source /opt/braid/release.env
source /opt/braid/env.sh
sed -e "s/REPLACE_SHA/$SHA/g" -e "s/REPLACE_DOMAIN/$DOMAIN/g" /opt/braid/src/ops/production/apps.template.yaml > /opt/braid/k8s/apps.yaml
# O worker sai antes de qualquer migration e volta depois da API (ADR 0071); o manifesto o deixa com zero réplicas.
kubectl -n braid get deployment worker --ignore-not-found -o name | xargs -r kubectl -n braid scale --replicas=0
# Espera o pod do worker sair (um `kubectl wait` sem pod pode falhar, conforme a versão):
until [ -z "$(kubectl -n braid get pods -l app=worker -o name)" ]; do sleep 2; done
kubectl apply -f /opt/braid/k8s/apps.yaml
bash /opt/braid/src/ops/production/network-policies.sh | kubectl apply -f -
kubectl -n braid rollout status deployment/api --timeout=300s || exit 1
kubectl -n braid scale deployment/worker --replicas=1
for app in worker auth web; do
  kubectl -n braid rollout status "deployment/$app" --timeout=300s || exit 1
done
```

O template vem do checkout (`/opt/braid/src`), como no `deploy-release.sh`, e não da cópia
instalada em `/opt/braid/k8s/apps.template.yaml`: essa cópia não se atualiza sozinha e pode
ser de antes do `securityContext` dos containers e da retirada do carregador do 1Password
dos pods (#461).

Repita o teste de login/criação/recarregamento do passo 19. Não execute
`kubectl apply -f /opt/braid/k8s/` indiscriminadamente: a pasta também contém
um template ainda sem SHA e valores Helm, que não são recursos prontos.

Se uma nova imagem falhar **e o banco continuar compatível com a imagem antiga**:

```bash
source /opt/braid/previous-release.env
K3S_IMAGES=$(sudo k3s ctr -n k8s.io images list -q)
for svc in api auth mcp web; do
  grep -qE "(^|/)braid-$svc:$SHA\$" <<<"$K3S_IMAGES" || { echo "Falta braid-$svc:$SHA no k3s; nada foi alterado"; exit 1; }
done
# O worker sai antes de a API e as migrations dela voltarem (ADR 0071): nenhum worker no banco enquanto se migra.
kubectl -n braid scale deployment/worker --replicas=0 || exit 1
until [ -z "$(kubectl -n braid get pods -l app=worker -o name)" ]; do sleep 2; done
# O pod da API tem o passo de migrations e a API; o do worker tem o worker; as imagens são a mesma.
kubectl -n braid set image deployment/api "migrate=braid-api:$SHA" "api=braid-api:$SHA" \
  || { echo "Falhou ao trocar a imagem de api; a release não foi registrada"; exit 1; }
kubectl -n braid set image deployment/worker "worker=braid-api:$SHA" \
  || { echo "Falhou ao trocar a imagem de worker; a release não foi registrada"; exit 1; }
for svc in auth mcp web; do
  kubectl -n braid set image "deployment/$svc" "$svc=braid-$svc:$SHA" \
    || { echo "Falhou ao trocar a imagem de $svc; a release não foi registrada"; exit 1; }
done
kubectl -n braid rollout status deployment/api --timeout=300s || exit 1
# Só com a API pronta (as migrations dela já rodaram) o worker volta.
kubectl -n braid scale deployment/worker --replicas=1
for app in worker auth web; do
  kubectl -n braid rollout status "deployment/$app" --timeout=300s || exit 1
done
# Como no deploy, o MCP não trava a volta: web, auth e API não dependem dele.
kubectl -n braid rollout status deployment/mcp --timeout=300s || echo "O MCP não assentou na imagem anterior"
```

**Voltar para uma release anterior à ADR 0071** (o worker ainda container do pod da API, ADR 0058): não existe o Deployment
`worker`, então o `set image` acima falha nele. Pare e apague o worker (`kubectl -n braid scale deployment/worker --replicas=0`,
depois `kubectl -n braid delete deployment/worker`), volte o Deployment da API à revisão dela com
`kubectl -n braid rollout undo deployment/api --to-revision=<N>` (abaixo), que traz o manifesto antigo, com o worker dentro do pod da API.

**Voltar para uma release anterior à ADR 0086** (o mapa da rede), por `set image`, `rollout undo` ou `braid-deploy`: as
regras de rede ficam no cluster (o `apply` não as apaga) e uma conversa daquela release pode não estar no mapa. Apague-as
antes: `kubectl -n braid delete networkpolicy -l braid.dev/rede=mapa`. O `braid-deploy` daquele commit cria de novo as
regras dele; depois de um `set image` ou `rollout undo`, a próxima publicação recoloca o mapa. A volta entre releases que já
têm o mapa não precisa disso.

O rollback troca só a imagem dos Deployments que já estão no cluster. Ele não renderiza
template nenhum, nem o do checkout nem a cópia instalada em `/opt/braid/k8s/`: os dois podem
estar numa versão anterior ao `securityContext` dos containers e à retirada do carregador
do 1Password dos pods (#461) (o checkout muda de commit a cada `braid-deploy`, mesmo quando o
deploy para antes do `apply`). Assim o que vale é a política que já está em uso.

Confira antes de registrar a release, e pare se algum resultado for diferente:

```bash
# Vazio: o web não tem envFrom.
kubectl -n braid get deploy web -o jsonpath='{.spec.template.spec.containers[0].envFrom}{"\n"}'
# `true` em todos os containers (o pod da API tem as migrations e a API; o worker tem o dele).
kubectl -n braid get deploy api worker auth mcp web \
  -o jsonpath='{range .items[*]}{.metadata.name}{" runAsNonRoot="}{.spec.template.spec.initContainers[*].securityContext.runAsNonRoot}{" "}{.spec.template.spec.containers[*].securityContext.runAsNonRoot}{"\n"}{end}'
```

Registre a release no mesmo terminal (o `$SHA` é o da release anterior). O registro só
acontece se os cinco Deployments estiverem na imagem pedida e se API, worker, auth e web tiverem
pod pronto; um Deployment que ficou em zero réplica passa no `rollout status` sem subir nada.

```bash
for svc in api worker auth mcp web; do
  # Todos os containers do Deployment, o `initContainer` da API incluído. O worker usa a imagem da API.
  IMAGE_NAME=$svc; [ "$svc" = worker ] && IMAGE_NAME=api
  for IMAGE in $(kubectl -n braid get deploy "$svc" -o jsonpath='{.spec.template.spec.initContainers[*].image} {.spec.template.spec.containers[*].image}'); do
    test "$IMAGE" = "braid-$IMAGE_NAME:$SHA" || { echo "$svc usa $IMAGE; a release não foi registrada"; exit 1; }
  done
done
for svc in api worker auth web; do
  READY=$(kubectl -n braid get deploy "$svc" -o jsonpath='{.status.readyReplicas}')
  test "${READY:-0}" -ge 1 || { echo "$svc sem pod pronto; a release não foi registrada"; exit 1; }
done
cp /opt/braid/previous-release.env /opt/braid/release.env
```

O `/opt/braid/k8s/apps.yaml` fica com o SHA da release que falhou até o próximo deploy, que o
reescreve.

Os computadores das pessoas voltam junto: as duas imagens deles (`braid-box-controller` e `braid-agent-box`) também têm a
tag da release anterior no k3s. Nada de arquivo é apagado; quem dorme continua dormindo. Se a release anterior for de antes
de o deploy incluir os computadores, não há essas tags e eles ficam como estão.

```bash
source /opt/braid/previous-release.env
K3S_IMAGES=$(sudo k3s ctr -n k8s.io images list -q)
for img in box-controller agent-box; do
  grep -qE "(^|/)braid-$img:$SHA\$" <<<"$K3S_IMAGES" || { echo "Falta braid-$img:$SHA no k3s; nada foi alterado"; exit 1; }
done
kubectl -n braid set image deployment/box-controller "box-controller=braid-box-controller:$SHA"
kubectl -n braid set env deployment/box-controller "AGENT_BOX_IMAGE=braid-agent-box:$SHA"
kubectl -n braid rollout status deployment/box-controller --timeout=300s
```

Se a falha for do próprio manifesto, e não da imagem (por exemplo
`CreateContainerConfigError` depois de uma mudança no `securityContext`), não use os comandos
acima: trocar a imagem cria outra revisão com a mesma política que falha. Volte o Deployment
à revisão que funcionava, escolhida pelo número. Um `rollout undo` sem número vai para a
revisão imediatamente anterior, que depois de uma troca de imagem é a que falhou.

```bash
kubectl -n braid rollout history deployment/<app>
# Veja a imagem e o securityContext da revisão candidata antes de voltar a ela. Com `-o yaml`
# sai o pod template inteiro; a saída resumida não mostra runAsNonRoot nem as capacidades.
kubectl -n braid rollout history deployment/<app> --revision=<N> -o yaml
kubectl -n braid rollout undo deployment/<app> --to-revision=<N>
kubectl -n braid rollout status deployment/<app> --timeout=300s
```

O Deployment volta com a imagem e a política de segurança daquela revisão. É uma volta
consciente a uma política mais antiga; corrija o template e publique de novo.

O registro guarda um SHA só para os quatro serviços. Faça a volta nos quatro Deployments,
para a revisão da release anterior, mesmo nos que subiram bem. Confira as imagens em uso e
só então registre essa release. Elas devem ser as da release anterior; um serviço que não
mudou nela segue com a tag de uma release mais velha, o que é esperado.

```bash
cat /opt/braid/previous-release.env
kubectl -n braid get deploy api worker auth mcp web \
  -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.spec.template.spec.containers[0].image}{"\n"}{end}'
```

```bash
cp /opt/braid/previous-release.env /opt/braid/release.env
```

Se a falha veio do deploy automático, o `release.env` não chegou a mudar (o
`deploy-release.sh` só o grava no fim) e o `cp` não altera nada.

Rollback de imagem não desfaz migrations. Não aplique arquivos `down.sql`
automaticamente: podem perder dados escritos após o deploy. Conserve imagens
anteriores no nó e não execute limpezas amplas de Docker/containerd enquanto
forem sua possibilidade de retorno. Para vários nós, será necessário distribuir
as imagens, normalmente usando registry.

Troca só de credencial: atualize o Secret e execute
`kubectl -n braid rollout restart deployment/NOME` no app afetado.
Para os Secrets da aplicação, não edite o objeto à mão: troque o valor no 1Password e rode `pnpm secrets:push <serviço>`.
Se alterar `BACKEND_URL`, refaça o build web do passo 12 (veja a seção seguinte).

### Primeira publicação com a identidade do worker (#469, ADR 0069)

Tudo vai na mesma versão do deploy, sem versão intermediária (decisão do dono na #431, mantida na ADR 0070): o que o auth assina
entra e os segredos combinados à mão saem juntos. A identidade do worker não pede valor novo no 1Password: a credencial do
worker é criada pelo próprio Kubernetes a partir da ServiceAccount `braid-worker`, e a do auth é só para ler o JWKS público do
cluster. Os computadores das pessoas também não pedem segredo. O que a release pede são os Secrets por serviço, enviados antes
([Antes de publicar](./troca-segredos-por-servico.md#antes-de-publicar)). Os segredos antigos ficam no Environment antigo até a
release estar estável.

**Esta release não volta com `rollout undo` nem com `braid-deploy <sha anterior>`.** Ela migra `app.db`, `agents.db` e o
`auth.sqlite`, e a imagem anterior recusa um banco que uma release mais nova migrou. Voltar é restaurar os três bancos
(perdendo o que foi gravado depois da publicação) e só então voltar os Deployments: o roteiro está em
[Voltar atrás, no passo 2.1 da troca de segredos](./troca-segredos-por-servico.md#21-publicar).

Ordem do `deploy-release.sh` (e do deploy manual equivalente), com a conferência de cada passo:

1. **Aplicar `apps.template.yaml`**: cria as ServiceAccounts `braid-worker` e `auth`, o volume projetado `auth-credential`
   (audiência `braid-auth`, montado só no contêiner `worker`), o Service `auth-internal` na porta 3700 (a regra que só
   deixa o worker chegar a ela está em `rede-auth`) e as variáveis novas do worker e do auth. Conferir:
   ```bash
   kubectl -n braid get service auth auth-internal
   # auth: 3002 (público); auth-internal: 3700 (só o pod app=worker)
   kubectl -n braid get networkpolicy rede-auth
   kubectl -n braid get pod -l 'app in (api,worker)' -o jsonpath='{range .items[*].spec.containers[*]}{.name}{" "}{range .volumeMounts[*]}{.name}{" "}{end}{"\n"}{end}'
   # api: data; worker: data auth-credential
   ```
   Nenhum Ingress e nenhum Service público aponta a 3700; o Service `auth` continua só na 3002.
2. **Esperar `rollout status` de `api`, `worker`, `auth` e `web`.** O auth precisa estar pronto com a porta interna antes de o worker
   pedir o primeiro token; o worker sobe depois da API, mas só pede token numa execução.
3. **Conferir a rota de emissão no endereço público** (tem de ser 404 nos dois hosts que chegam ao auth):
   ```bash
   for host in auth."$DOMAIN" api."$DOMAIN"; do
     curl -sS -o /dev/null -w "$host %{http_code}\n" -X POST -H "content-type: application/json" --data '{}' \
       "https://$host/internal/run-tokens"
   done
   # esperado: auth.<dominio> 404 e api.<dominio> 404
   ```
4. **Conferir que o worker consegue um token depois de subir.** O `deploy-release.sh` faz o pedido de emissão de dentro do
   pod `worker` (com a credencial montada) para uma pessoa ativa do banco, sem imprimir credencial nem token, e mostra
   `Worker: o auth emitiu o token da execucao com a credencial de servico.` Na falta dele, procura no log do deploy o aviso
   `::warning title=Token do worker::`, cujo motivo é um dos códigos impressos pela conferência (`SEM_CREDENCIAL`,
   `RECUSADO: ...`, `SEM_PESSOA_ATIVA`, `FALHA: ...`). Para conferir só o arquivo montado, sem mostrar o conteúdo:
   ```bash
   kubectl -n braid exec deploy/worker -- sh -c 'test -s "$AUTH_CREDENTIAL_FILE" && echo credencial-montada'
   ```
   Se falhar, confira a ServiceAccount/volume projetado, o log de `deploy/auth` (JWKS/CA) e as variáveis
   `AUTH_WORKER_*`/`AUTH_KUBERNETES_TOKEN_FILE` no manifesto.
5. **Confirmar o caminho novo no uso normal**: uma execução do agente geral com papel `coder` usa o token do auth para o
   computador e para o MCP do app; o runbook do worker mostra os sintomas de cada falha.

**Voltar à release anterior depois desta publicação não é só desfazer o manifesto.** Os segredos antigos continuam no
1Password e nos Secrets, e o `rollout undo` de `api` e `auth` devolve os manifestos (o `set image` só troca a imagem e
manteria as variáveis novas no pod), mas sozinho **não sobe**: a imagem anterior recusa os bancos que esta release migrou
(`The database was migrated by a newer build`). Primeiro os três bancos voltam ao que eram antes da publicação
(`ops/production/rollback-data.sh`), com o `api` e o `auth` parados, e **o que foi gravado depois da publicação se perde**. Siga
o "Voltar atrás" do [passo 2.1 da troca de segredos](./troca-segredos-por-servico.md#21-publicar): ele traz a ordem inteira
(parar, restaurar os bancos, `rollout undo` com as revisões que você anotou, subir, e o que fazer com os computadores).

O Service `auth-internal` e a NetworkPolicy extra podem ficar no cluster: a imagem anterior do auth não escuta essa porta.
Depois de confirmar o worker pronto (`kubectl -n braid logs deploy/worker --tail=20`), registre a release anterior
como nos comandos acima desta seção.

### Saem os segredos antigos e entra o crachá do auth (#470, ADR 0070)

Esta é **uma publicação só**: a que remove o caminho antigo e põe o crachá. Não há versão intermediária nem dois caminhos
convivendo: a API e o MCP só atendem pedido com o crachá que o auth assina em cada pedido repassado (`x-auth-badge`), e a volta
para a release anterior depende dos segredos antigos, que o dono só apaga no fim.

**Antes de publicar:**

1. A release anterior está no ar e estável, e o 1Password tem os valores que ela usa (nada se apaga antes).
2. A API precisa de `AUTH_SERVICE_URL` (o manifesto já o traz) para ler o JWKS que confere o crachá: sem o auth ela sobe e atende
   `401` até conseguir lê-lo.
3. Anote as revisões para a volta: `kubectl -n braid rollout history deployment/api` (e `auth`, `mcp`, `box-controller`).

**O que acontece na troca**, tudo no mesmo `apply` do `deploy-release.sh`:

1. **A API e o auth reiniciam juntos.** A API nova recusa o que não traz o crachá, e o auth antigo não o assina: entre um assentar e
   o outro os pedidos levam **`401` por alguns segundos** (a tela pede de novo ao recarregar). O script não segura o auth; nenhuma
   ordem evita a janela sem manter um caminho antigo. Escolha um horário calmo.
2. **O MCP junto com a regra de rede.** As regras `rede-mcp` e `rede-api` entram com a publicação; o MCP antigo, que chamava a API
   direto, deixa de alcançá-la na hora. A janela é só a das ferramentas do app, até o MCP novo (que só fala com o auth e só aceita o
   crachá dele) assentar.
3. **O controlador e os computadores.** O controlador novo só aceita o pedido assinado. O Secret de cada box perde o
   segredo e o pod deixa de levar a anotação `braid.dev/secret-version`: **todo computador ligado reinicia uma vez** (os volumes ficam).
   Quem estava no meio de uma execução perde a execução em curso.

**Conferir depois** (o script já prova os três primeiros, de dentro dos pods):

- O auth alcança a API e o web e o MCP não: a verificação `expect_api_port auth ABERTA`, `web FECHADA` e `mcp FECHADA`.
- O `/mcp` do host da API responde 401 sem credencial, e `/internal/run-tokens` responde 404 nos dois hosts públicos.
- `Worker: o auth emitiu o token da execucao com a credencial de servico.`
- `kubectl -n braid get networkpolicy` não lista mais as políticas antigas (`api-from-auth-and-mcp-only`,
  `mcp-from-api-and-auth-only`, `mcp-from-api-only`, `mcp-from-hermes-only`); o script as apaga.
- Uma execução `coder` e a tela de um computador funcionam. Com o token antigo de um box (`v1.…`) a resposta é 401.
- Nenhum segredo antigo voltou: `kubectl -n braid-boxes get secret` não traz `AGENT_BOX_TOKEN_SECRET` nem `AGENT_BOX_MASTER_SECRET` nos
  Secrets dos boxes depois de o controlador reconciliar (o auth reabre todos os pedidos quando sobe); confira só os nomes das
  chaves, nunca os valores.

**Voltar à release anterior** (`rollout undo` de `auth`, `api`, `mcp` e `box-controller`) **só funciona enquanto os
segredos antigos existirem** no 1Password e nos Secrets: `AUTH_INTERNAL_SERVICE_KEY`, `MCP_TOKEN`, `AGENT_RUN_TOKEN_SECRET`,
`AGENT_BOX_MASTER_SECRET` e `BOX_CONTROLLER_TOKEN`. Esta release não os usa e o manifesto dela não os monta; eles só ficam guardados,
e o dono só os apaga depois de a release estar estável. A volta tem a mesma janela curta de `401` da ida (a API e o auth de uma
release não entendem os da outra), e, como o manifesto desta release mudou o Secret e o pod de cada box, também reinicia os
computadores ligados.

**O que o dono apaga no 1Password no fim**, só depois de a release nova estar estável (pelo menos um dia sem precisar voltar atrás):

- `AUTH_INTERNAL_SERVICE_KEY`, `MCP_TOKEN` (e `MCP_URL`), `AGENT_RUN_TOKEN_SECRET` (e `AGENT_RUN_TOKEN_TTL_MS`),
  `AGENT_BOX_MASTER_SECRET`, `BOX_CONTROLLER_TOKEN` e `BRAID_MCP_TOKEN` (e `BRAID_MCP_URL`), de todos os Environments em que
  existirem (o de produção e os de desenvolvimento).
- As entradas dos escopos `mcp-runtime` e `box-controller-runtime`, que deixaram de existir, e o Secret `AGENT_BOX_MASTER_SECRET`
  que o controlador tenha gravado antes.
- O dono da máquina não é uma variável do Environment: é a chave de acesso (`BRAID_OWNER_ACCESS_KEY`) que o computador dele guarda no `.env.local`
  (nunca no 1Password nem no manifesto). Se o Environment ainda tiver a variável de id de dono de antes, apague.

### Saem as chaves de provedor e de serviço do ambiente (#487, ADR 0067)

Esta versão tira da instalação toda chave de provedor de modelo e de serviço externo. A API e o worker não leem mais nenhuma delas
(e o carregador não as pede mais ao 1Password): o modelo de cada chamada sai da escolha da conversa, do **modelo padrão** da pessoa
ou do uso grátis, e a chave, do Vault da própria pessoa. Os MCPs externos usam a chave da pessoa, e o endereço do ai-memory fica
versionado em `apps/worker/config/mcp.json`, sem usuário, senha nem token.

**Antes de publicar (o dono, e cada pessoa que usa o app):**

1. Cada pessoa, **inclusive o dono**, salva as próprias chaves no Vault: em Configurações → Modelos e agentes, a do provedor do modelo, e,
   em Configurações → Vault, as de `exa`, `firecrawl`, `github` e `ai-memory` que quiser usar. O dono **não** cola o valor antigo de
   `AI_MEMORY_URL` (ele pode trazer credencial): cola só a chave, e o endereço é o do arquivo versionado.
2. Cada pessoa escolhe o modelo padrão (a primeira chave ligada já o define). Quem não tiver chave nem uso grátis vê, ao falar com o
   agente, `model_key_missing`, com o texto "Salve a chave em Configurações → Modelos e agentes"; nada cai no modelo de outro provedor sozinho.
3. Confira que o dono ainda tem os valores antigos no 1Password (a volta, abaixo, depende deles). **Não apague nada agora.**

**Depois de publicar, conferir:** uma conversa do dono usa o modelo padrão dele com a chave dele, e uma pessoa sem chave nem uso grátis
recebe a mensagem acima, em vez de uma resposta. `GET /api/requests/model/options` responde 404 para quem não tem provedor ligado,
mesmo que o 1Password ainda guarde os valores antigos: nenhum deles chega ao processo.

**Voltar à release anterior** (`rollout undo`, na ordem da seção acima) **só funciona enquanto estes nomes existirem no 1Password**: a
release anterior os pede ao Environment na subida, e sem eles ela não tem provedor de modelo, Exa, Firecrawl, GitHub nem
ai-memory (sobe e recusa as execuções). Esta release não os usa e o manifesto dela não os monta; eles só ficam guardados. As chaves
que as pessoas salvaram no Vault ficam intactas no banco e voltam a valer quando a release nova voltar. Se a release anterior for
anterior a migrations já aplicadas, restaure os bancos como em [a troca de segredos por serviço](./troca-segredos-por-servico.md).

**O que o dono apaga no 1Password no fim** (só depois de a release estar estável, pelo menos um dia sem precisar voltar atrás, e de
todos terem salvo as próprias chaves): `AGENT_LLM_PROVIDER`, `AGENT_LLM_MODEL`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`,
`OPENAI_API_KEY`, `EXA_API_KEY`, `FIRECRAWL_API_KEY`, `FIRECRAWL_API_URL`, `GITHUB_MCP_TOKEN` e `AI_MEMORY_URL`, de todos os
Environments em que existirem (o de produção e os de desenvolvimento) e do item `env.local` do cofre `lifecomposure`. **Não apague**
`FREE_MODEL_API_KEY`, `FREE_MODEL` nem `FREE_REQUEST_LIMIT` (o uso grátis, ADR 0068), (o dono da máquina vem da chave de acesso do `.env.local`, não do Environment).

### O auth atende só pelos nomes esperados (#545, ADR 0083)

O deploy não pede valor novo: `AUTH_PUBLIC_HOSTS` (`auth.SEUDOMINIO,api.SEUDOMINIO`) vem do manifesto, e a release confere o
JWKS nos dois hosts. Um nome a mais (outro domínio) entra nessa variável. Para ver o que o auth recusou ou se ele subiu sem a
lista:

```bash
kubectl -n braid logs deployment/auth | grep -E "unknown_host|public_hosts_not_configured"
```

Em produção `/docs` e `/openapi.json` respondem 404 no endereço público (a API chamada direto, sem crachá, segue 401).

### Endereço real de quem chama (#544, ADR 0083)

O deploy não pede valor novo: `AUTH_TRUSTED_PROXIES` vem do manifesto, e o auth migra o banco dele para o schema 17 ao subir (a 16 é desta seção; a 17, das chaves de assinatura amarradas).

Depois de publicar, entre no app pela internet e confira o endereço que a auditoria gravou. Deve ser o seu endereço público,
e não um `10.42.x.x`:

```bash
kubectl -n braid exec deployment/auth -- node -e 'const {DatabaseSync}=require("node:sqlite");
console.log(new DatabaseSync("/data/auth.sqlite",{readOnly:true}).prepare("SELECT created_at, ip_address FROM audit_log WHERE action = ? ORDER BY created_at DESC LIMIT 3").all("login.succeeded"))'
```

Se vier o endereço de um pod, o `cf-connecting-ip` não está chegando: o login continua funcionando, mas os limites por
endereço valem para todo mundo junto.

Em cada navegador com a extensão: recompile (`pnpm --filter @repo/extension run build`), recarregue em `chrome://extensions`
e grave de novo o endereço do app nas opções. O id dela mudou, e a versão antiga não renova mais a sessão.

### O token de uma execução para com ela (#548, ADR 0087)

O deploy não pede valor novo. O auth migra o banco dele para o schema 18 ao subir; a imagem anterior recusa esse banco, e a
volta é a de "Migration que falha na subida", abaixo, com o `auth.sqlite` do backup. Se o worker não conseguir avisar o auth de
que uma execução parou, ele diz no log, e o token dela vence sozinho em até 10 minutos:

```bash
kubectl -n braid logs deployment/worker | grep "avisar o auth"
```

### Regra de scripts, avisos e HTTPS obrigatório (#549)

O deploy não pede valor novo. O web só roda script com o código do pedido, e por isso toda página passa a ser renderizada a
cada pedido (antes `/`, `/compartilhado`, `/convites/aceitar` e a 404 saíam prontas do build). O HTTPS obrigatório
(`Strict-Transport-Security`, um ano, sem subdomínios e sem `preload`) sai quando a Cloudflare diz, no `cf-visitor`, que o
pedido público foi https. Depois de publicar, confira nos dois hosts:

```bash
curl -sI https://web.SEU_DOMINIO/ | grep -i -E 'strict-transport|content-security-policy:'
curl -sI https://auth.SEU_DOMINIO/health/live | grep -i strict-transport
```

Sem a linha do `strict-transport-security`, o `cf-visitor` não está chegando. Uma função do painel da Cloudflare que enfie
script no HTML (Rocket Loader, Web Analytics automático, ofuscação de e-mail) pode ser bloqueada pela regra: se o log abaixo
mostrar isso depois do deploy, desligue a função.

O que o navegador bloqueou (`enforce`) ou bloquearia (`report`) fica no log do web, sem dado pessoal:

```bash
kubectl -n braid logs deployment/web | grep '\[csp\]'
```

Extensões do navegador também geram avisos.

### Migration que falha na subida (API ou auth reiniciando)

O `initContainer` `migrate` do pod da API e o auth ao subir migram o próprio SQLite, uma transação por arquivo, e o pod
antigo já saiu (`Recreate`). Se um arquivo falha, o deploy para no rollout e o pod fica reiniciando o passo
(`Init:CrashLoopBackOff`; nem a API nem o worker sobem). `kubectl -n braid logs deploy/api -c migrate --previous`
mostra o erro (`kubectl -n braid logs deploy/auth --previous`, no caso do auth). O arquivo que falhou é desfeito; os anteriores da mesma
release ficam aplicados, e por isso a imagem antiga **não** volta a subir sozinha: ela recusa um banco mais novo.

**O caminho é corrigir para frente.** A migration que falhou não está registrada no banco, então a correção é no
próprio arquivo (um arquivo novo viria depois dela e não ajudaria). É a exceção à regra de migrations imutáveis: quem
já a aplicou num banco local precisa recriar esse banco. Publique o commit corrigido como qualquer outro. O
`backup.sh`, não achando container onde entrar, copia o banco por um pod auxiliar (`backup-api` ou `backup-auth`) que
monta o mesmo volume, e avisa `Backup pelo volume` no log. A cópia entra no pacote cifrado como as outras. Se o pod auxiliar não
subir, o deploy para; veja o motivo com
`kubectl -n braid get events --field-selector involvedObject.name=backup-api`.

O pod pode ficar reiniciando enquanto a correção não sai: no volume ficam, de cada migration que falha, só a cópia da
primeira tentativa (`api.sqlite.antes-de-<migration>.sqlite`) e a da última (`…-ultima.sqlite`). Elas saem quando as
migrations daquele banco dão certo.

**Voltar à release anterior** só quando não houver correção, e **o que foi gravado depois da publicação se perde**. Não adianta
voltar só o banco que falhou: a release migra três (`api.sqlite` e `agents.sqlite` no volume `api-data`, `auth.sqlite` no
`auth-data`), as migrations dos que passaram ficam aplicadas, e a imagem anterior recusa qualquer um deles. Os três voltam
juntos, com `ops/production/rollback-data.sh`, e o script faz a conferência de `schema_migrations` de cada um.

**A origem dos bancos** é o pacote cifrado que o deploy fez antes de aplicar a release: o `backup.sh` roda antes do `apply` e
leva os três bancos juntos. Use o **primeiro** backup da publicação. Uma nova tentativa de deploy depois da falha faz outro
backup, já com o banco migrado, e esse o script recusa (tem migration que o commit de volta não conhece). Não conte com as
cópias `<banco>.antes-de-<migration>.sqlite` do volume: cada uma sai assim que as migrations do banco dela dão certo.

**Chaves de assinatura do auth.** A release que as amarrou ao identificador (migration `0008`) as recifra na primeira subida,
e a imagem anterior não as abre. Ela recusa o banco migrado, então a volta é este mesmo roteiro, com o `auth.sqlite` do
backup de antes; o login continua valendo para as sessões que já existiam no backup.

**1. Pare quem grava** e espere os pods saírem. Se o auth já tinha subido, o que ele gravou depois (sessões, logins) se perde:

```bash
kubectl -n braid scale deployment/api deployment/worker deployment/auth --replicas=0
kubectl -n braid wait --for=delete pod -l 'app in (api,worker,auth)' --timeout=120s || true   # "no matching resources" é esperado
```

**2. Abra o pacote anterior à release** (o carimbo é o do primeiro backup da publicação: `ls -t /opt/braid/backups`) e confira
que ele é da release de volta: o ensaio imprime `Release do pacote: <sha>`, que tem de ser o `SHA` de `previous-release.env`.

```bash
source /opt/braid/previous-release.env   # o SHA da release de volta
STAMP=<carimbo do backup, ex. 20261221T180000Z>
sudo bash /opt/braid/src/ops/production/restore-check.sh "/opt/braid/backups/$STAMP"
OPEN=$(sudo mktemp -d /opt/braid/backups/volta.XXXXXX)
sudo sh -c "test \"\$(openssl dgst -sha256 -mac HMAC -macopt key:file:/opt/braid/private/backup-passphrase /opt/braid/backups/$STAMP/bundle.tar.gz.enc | awk '{print \$NF}')\" = \"\$(awk 'NF {print \$NF}' /opt/braid/backups/$STAMP/bundle.tar.gz.enc.hmac)\" && openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass file:/opt/braid/private/backup-passphrase -in /opt/braid/backups/$STAMP/bundle.tar.gz.enc | tar -xzf - -C $OPEN"
```

**3. Restaure os três bancos**, com a imagem `braid-api:$SHA` ainda no k3s (a limpeza de imagens guarda a anterior):

```bash
sudo bash /opt/braid/src/ops/production/rollback-data.sh "$OPEN/backups/$STAMP" "$SHA"
```

O script recusa se a API, o worker ou o auth tiverem pod ou se faltar um dos três bancos. Ele põe cada cópia no volume com o nome
`<banco>.rollback`, confere o resumo, o `integrity_check` e as migrations de `schema_migrations` contra as pastas de
migrations do commit `$SHA` (`packages/domain/migrations`, `packages/agents/migrations` e `apps/auth/migrations`), e **só com os
três conferidos** troca: o banco atual, o `-wal` e o `-shm` vão para `guardado-<carimbo>/` do mesmo volume (nada é apagado) e
a cópia ocupa o lugar. Depois da troca ele abre de novo os arquivos no lugar onde a imagem anterior os procura. Saída esperada,
por banco: `<banco>: integro, N migrations, a ultima e <nome>; todas conhecidas por <sha>.` e `<banco> restaurado no volume ...`.
Uma cópia com migration que `$SHA` não tem (a de depois da release) faz o script parar antes de tocar em qualquer banco. Repetir
o script com os bancos já restaurados não muda nada.

**4. Apague o que abriu** (são os bancos em claro) e siga com a volta dos Deployments e a subida, como no
[passo 2.1 da troca de segredos](./troca-segredos-por-servico.md#21-publicar):

```bash
sudo rm -rf "$OPEN"
```

Depois, para `api`, `auth`, `web` e `mcp`, `rollout undo --to-revision=<N>` com a revisão da release de volta (as que você
anotou antes de publicar) e `kubectl -n braid scale deployment/api deployment/auth --replicas=1`; se a release de volta tem o
Deployment `worker` (ADR 0071), faça o mesmo com ele, depois de a API estar pronta. **Confira** o `rollout status`
de `api` e `auth` e o log da API, que não pode dizer `migrated by a newer build`: `kubectl -n braid logs deploy/api -c api --tail=100`
(uma release com o container `migrate`, a #453, mostra o `pronto` dele em `logs deploy/api -c migrate`; a anterior migra dentro
do próprio container `api`).
Só então registre a release anterior (`cp /opt/braid/previous-release.env /opt/braid/release.env`).
O `guardado-<carimbo>/` de cada volume guarda os bancos de depois da publicação: apague-o a mão, no volume, quando não
precisar mais deles.

A pasta das skills e dos agentes (`/data/agent-files`) não é tocada por este roteiro: ela só é restaurada, de
`agent-files.tar` do pacote, num cluster novo ([restaurar-backup.md](./restaurar-backup.md)). O script foi ensaiado com
contêineres descartáveis da imagem base (`node:24-bookworm-slim`) e testado com `kubectl` de mentira (`pnpm ops:test`); a troca
**não foi ensaiada num cluster**.

### Quais imagens cada release reconstrói

O `deploy-release.sh` só constrói a imagem do serviço cujas entradas mudaram. Para cada um de `api`, `auth`, `mcp`,
`web`, `agent-box` (o computador de cada pessoa) e `box-controller` (quem os cria) ele lê no cluster a tag da imagem que está no ar, compara os arquivos mudados entre esse commit e o novo e olha a
tabela de `ops/production/service-changes.sh` (o app, os workspaces dos quais ele depende e o que é comum a todos:
lockfile, `turbo.json`, `tsconfig.base.json`, `scripts/onepassword`). Mudou algo da tabela: constrói. Não mudou:

- a imagem velha ganha também a tag do commit novo (`docker tag`), para que `braid-<serviço>:$SHA` exista para todos
  e o rollback por SHA continue valendo;
- o manifesto segue apontando para a tag que já roda, então o Kubernetes não recria o pod;
- a limpeza de imagens preserva essas tags em uso, além das da release atual, da anterior e das de qualquer computador,
  também o que dorme.

Os computadores não têm passo manual: o deploy aplica o `ops/production/box-controller.yaml` depois de o app passar e, se o
controlador não subir, avisa (com o nome da variável que faltar, nunca o valor) e segue. A ordem da primeira publicação, a
conferência (`sudo bash /opt/braid/src/ops/production/check-computers.sh`) e o disco estão no
[runbook do box](agent-box.md). Nunca rode `kubectl delete -f ops/production/box-controller.yaml`: ele apaga os arquivos.

Na dúvida o script constrói: imagem ausente do Docker ou do k3s, commit base fora do clone, Deployment inexistente.
Mudanças que não passam por um commit não são vistas, em especial os valores do 1Password que o web lê em build time
(`NEXT_PUBLIC_*`, `BACKEND_URL`) e uma imagem base nova do Node (o digest dela está nos Dockerfiles, então trocá-lo é um commit). Para forçar a construção, antes do deploy:

```bash
echo web | sudo tee /opt/braid/force-rebuild   # ou "api auth", ou "all"
```

A imagem base do Node está fixada por digest nos Dockerfiles dos seis serviços (`ARG NODE_IMAGE=node:24-bookworm-slim@sha256:...`,
a mesma em todos, conferida por `pnpm ops:test`). Para pegar uma base nova, troque o digest em todos e
faça o commit: a mudança em `apps/*/Dockerfile` reconstrói as imagens, e o `docker build` baixa a base pelo
digest se ela não estiver no Docker. Para achar o digest atual, no seu computador:

```bash
docker buildx imagetools inspect node:24-bookworm-slim   # use o "Digest:" do topo (o índice multi-arquitetura)
```

Não é preciso `docker pull` nem `force-rebuild` para isso.

O arquivo vale para a próxima release que terminar e é apagado ao fim dela. `pnpm ops:test` (roda no job `checks` do CI) confere a tabela
com os `package.json` do monorepo, de modo que um workspace novo do qual um app passa a depender e que não entre na linha
dele falha o PR, e roda o `deploy-release.sh` contra stubs de `docker`, `kubectl` e `k3s` (escolha entre construir e
reaproveitar, tags do manifesto e o que a limpeza preserva).

## 22. Diagnóstico: onde olhar quando um passo não passa

**Servidor / Bash:**

```bash
source /opt/braid/env.sh
kubectl get pods -A
kubectl -n braid get events --sort-by=.lastTimestamp
kubectl -n braid logs deployment/api -c migrate --tail=40
kubectl -n braid logs deployment/api -c api --tail=80
kubectl -n braid logs deployment/worker --tail=80
kubectl -n braid logs deployment/auth --tail=80
kubectl -n braid logs deployment/web --tail=80
kubectl -n edge logs deployment/cloudflared --tail=80
kubectl -n kube-system logs deployment/traefik --tail=80
sudo journalctl -u k3s -n 80 --no-pager
df -h /
free -h
```


| Resultado                      | O que significa / próxima verificação                                                  |
| ------------------------------ | -------------------------------------------------------------------------------------- |
| `Pending`                      | Pod sem recurso ou volume; `kubectl -n braid describe pod NOME` mostra o motivo     |
| `ErrImageNeverPull`            | A imagem/SHA não está no containerd; repita a importação do passo 12                   |
| `ImagePullBackOff` em infra    | Falha ao baixar imagem pública; examine Events do pod e conectividade                  |
| `CrashLoopBackOff`             | Processo encerra; leia `kubectl -n braid logs POD --previous`                       |
| Auth ready 503                 | Compare versão esperada no código com `auth_schema_meta`, confira grants e chave ativa |
| API responde 401               | Sem token isso é esperado; valide pelo login real no web                               |
| Web 502 em `/api/*`            | Confira API e auth prontos e `BACKEND_URL` (o endereço do auth) incorporada no build    |
| Cloudflare 1033                | Tunnel sem conector saudável; confira deployment/logs cloudflared                      |
| Cloudflare 502                 | Tunnel conectado, mas origem inacessível; confira Service Traefik e URL interna        |
| Traefik 404                    | Não encontrou rota; confira hostname, HTTP Host Header e Ingress                       |
| Painel acessível sem Access    | Policy/hostname errado ou acesso direto à origem; feche a publicação até corrigir      |
| Redirect infinito              | Confira Always Use HTTPS na borda e ausência de redirect no Traefik interno            |
| `OOMKilled`                    | Processo excedeu memória; veja consumo/limites, não conte swap como RAM disponível     |
| DNS/timeouts nos pods          | Confira UFW, forwarding do Docker, CoreDNS e interface `cni0`                          |
| PVC `Pending`                  | Confira local-path-provisioner e espaço em disco                                       |
| Grafana sem logs dos apps      | Este roteiro instala métricas, não um coletor de logs                                  |


Não resolva falha de readiness removendo a probe, nem erro do banco apagando PVC.
A prova final é o fluxo do usuário funcionando, persistindo dados e respeitando
a proteção dos painéis. Os comandos e manifests deste documento foram revisados
localmente; a instalação real e os testes de rede dependem da execução na VPS.
