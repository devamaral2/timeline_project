---
status: accepted
date: 2026-12-21
---

# A identidade do worker em produção é a credencial de conta de serviço do Kubernetes

> Nota ([ADR 0071](./0071-api-e-worker-em-dois-pods.md)): o worker agora é um pod próprio (`app: worker`). A conta `braid-worker`, o volume projetado e a regra de rede da porta 3700 são dele, e a API não monta a credencial.

Continua a [ADR 0058](./0058-api-e-worker-em-dois-containers.md) (a API e o worker são dois contêineres do mesmo pod) e
completa a [ADR 0061](./0061-token-por-execucao-assinado-pelo-auth.md): lá, a emissão do token por execução existia só fora de
produção, em `127.0.0.1`, porque o worker ainda não tinha identidade.

## Contexto

Em produção o worker precisa pedir ao auth o token por execução de cada agente (destinos `app-mcp` e `computer`). O auth só
pode atender quem é o worker da instalação: a porta interna não pode ser aberta para qualquer pod nem ficar sob o próximo
ticket sem dono. O pod da API já tem `automountServiceAccountToken: false`, e a API e as migrations não podem receber a
credencial do worker.

## Decisão

1. **Uma ServiceAccount para o worker e um volume projetado só no contêiner `worker`.** O pod da API usa
   `serviceAccountName: braid-worker` (`automountServiceAccountToken: false`). O volume `auth-credential` projeta um
   `serviceAccountToken` com audiência própria do auth (`braid-auth`), validade de uma hora e caminho `token`, montado
   somente no contêiner `worker` em `/var/run/braid/auth`. O kubelet renova o arquivo no mesmo lugar. A API, o passo de
   migrations e os outros pods não montam esse volume.
2. **O worker relê a credencial a cada pedido.** `AUTH_CREDENTIAL_FILE` é lido em cada pedido ao auth (abertura e
   renovação do arrendamento), então a troca do arquivo pelo kubelet vale sem reiniciar o worker. A credencial viaja só no
   cabeçalho `Authorization: Bearer` do pedido à porta interna; não entra em log, erro nem atualização da execução. Sem o
   arquivo (desenvolvimento), vale o chamador local da máquina.
3. **O auth confere a credencial com o JWKS público do cluster.** Ele exige assinatura RSA/EC válida, `iss` do cluster,
   audiência `braid-auth`, validade (`exp`, `nbf`, `iat`), `sub` igual a
   `system:serviceaccount:<namespace>:<serviceAccount>` e o mesmo namespace e nome no claim `kubernetes.io`. As chaves
   públicas vêm de `/openid/v1/jwks`, guardadas em memória e buscadas de novo quando aparece um `kid` desconhecido (no
   máximo uma vez a cada 5 s). O auth tem a própria ServiceAccount (`auth`) com um token projetado montado só no contêiner
   do auth, usado unicamente para ler o JWKS público; o k3s já concede essa leitura a todo ServiceAccount pelo ClusterRole
   `system:service-account-issuer-discovery`, então **nenhum Role, ClusterRole ou permissão nova é criado no cluster**. A CA
   pública do cluster vem do ConfigMap `kube-root-ca.crt` e é confiada pelo `NODE_EXTRA_CA_CERTS` do processo; o ConfigMap
   não é credencial. Recusamos `TokenReview` justamente para não dar ao auth permissão de criar `tokenreviews`.
4. **A porta interna em produção tem Service próprio e regra de rede.** O auth escuta a porta 3700 no Service
   `auth-internal` (`ClusterIP`), fora de qualquer Ingress e do Service público `auth` (que continua só na 3002). A
   NetworkPolicy `auth-internal-from-worker-only` aceita a 3700 apenas do pod `app: api` (o pod onde o worker roda) e
   mantém a 3002 aberta como antes. O contêiner do auth só sobe a porta interna em produção quando toda a configuração de
   conferência está presente; em desenvolvimento nada muda: `127.0.0.1` e o chamador local.
5. **Os manifestos apontam o worker para o auth.** O `worker` recebe `AUTH_INTERNAL_URL`
   (`http://auth-internal.braid.svc.cluster.local:3700`), `AUTH_SERVICE_URL`
   (`http://auth.braid.svc.cluster.local:3002`, por onde chama `<auth>/mcp`) e `AUTH_CREDENTIAL_FILE`. O `auth` recebe
   `AUTH_INTERNAL_PORT=3700`, o emissor, a URL do JWKS, o namespace, o nome da conta de serviço e o arquivo do token do
   JWKS. O `BRAID_MCP_URL` e os segredos anteriores continuaram no manifesto e nos Environments até o ticket 9/9, para a
   volta à release anterior; saíram na [ADR 0070](./0070-saem-os-segredos-combinados.md).
6. **O release confere o caminho inteiro.** Depois do rollout, o `deploy-release.sh` prova que `/internal/run-tokens`
   responde 404 nos dois hosts públicos que chegam ao auth (`auth` e `api`) e, de dentro do contêiner `worker`, pede um
   token real ao auth com a credencial projetada, para uma pessoa ativa do banco. Se não conseguir, avisa com o motivo
   (HTTP, credencial ausente, pessoa inativa, tempo esgotado) sem imprimir a credencial nem o token; não trava a release
   como os avisos do MCP e do controlador.

## Consequências

- Em produção o worker usa o caminho do auth para o MCP do app e para os computadores. Os segredos combinados do caminho anterior
  saíram no ticket 9/9 ([ADR 0070](./0070-saem-os-segredos-combinados.md)).
- A credencial do worker não serve para falar com o Kubernetes: a audiência é `braid-auth` e o auth só a aceita na porta
  interna. O token do auth no Kubernetes só lê o JWKS público pelo papel padrão de discovery.
- Voltar à release anterior é `kubectl rollout undo` dos Deployments `api` e `auth` (o manifesto anterior não traz
  `AUTH_INTERNAL_*` nem o volume projetado); os segredos anteriores continuam no 1Password e nos Secrets, então o caminho
  anterior volta sem passo manual. O Service `auth-internal` e a regra de rede extra podem ficar no cluster.
- Um pod que não seja `app: api` recebe recusa de rede na 3700; mesmo dentro do pod da API, a API e as migrations não têm a
  credencial montada.

## Alternativas recusadas

- **`TokenReview` no kube-apiserver**: daria ao auth a permissão de criar `tokenreviews` no cluster; a conferência local
  com o JWKS público exige só a leitura padrão de discovery, e prova os mesmos casos (assinatura, audiência, validade,
  namespace e conta de serviço).
- **Credencial automática do Kubernetes no pod inteiro**: a API e as migrations também a receberiam, e ela serviria para
  falar com o Kubernetes, contra a decisão do ticket.
- **Segredo combinado novo**: volta ao problema do segredo do token por execução, com segredo de produção para guardar e
  rodar à mão.
