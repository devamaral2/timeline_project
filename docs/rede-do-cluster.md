# Quem fala com quem no cluster

Decisão: [ADR 0086](./adr/0086-cada-pod-so-fala-com-quem-precisa.md). O namespace do app (`braid`) e o dos computadores
(`braid-boxes`) negam entrada e saída por padrão; cada pod recebe só as linhas abaixo. As regras estão em
`ops/production/network-policies.template.yaml` (o app), `box-controller.yaml` (os computadores) e `ai-memory.yaml`.

`ops/production/network-policies.test.mjs` compara estas tabelas com as `NetworkPolicy`, nos dois sentidos: serviço novo sem
regra ou sem linha aqui, regra a mais ou a menos, tudo falha. Mudou a rede, mude os dois.

Para ver as regras valendo num cluster descartável, com as imagens de verdade: `node ops/rehearsal/network.mjs` (precisa de
Docker). Na VPS, `bash ops/production/network-policies.sh | kubectl apply -f -` recoloca as regras com os endereços atuais.

## Mapa

| De | Para | Porta | Para quê |
| --- | --- | --- | --- |
| `traefik` | `web` | 3000 | a página, vinda do túnel da Cloudflare |
| `traefik` | `auth` | 3002 | `auth.<domínio>` e `api.<domínio>` |
| `traefik` | `ai-memory` | 49374 | `memory.braidapp.site` |
| `web` | `auth` | 3002 | o gateway (`/api/*`) e a sessão (`/api/session/*`) |
| `web` | `dns` | 53 | |
| `api` | `auth` | 3002 | as chaves públicas do auth |
| `api` | `box` | 3800 | a tela do computador |
| `api` | `internet` | 443 | o mapa (Photon), as conexões (Composio), se um repositório do GitHub é público (sem chave), as skills que a pessoa instala (GitHub) e a busca de modelos (`ollama.com`, `registry.ollama.ai`) |
| `api` | `dns` | 53 | |
| `worker` | `auth` | 3002 | o MCP do app, com o token da execução |
| `worker` | `auth` | 3700 | o token da execução e o computador (porta interna) |
| `worker` | `box` | 3800 | as ferramentas do computador |
| `worker` | `internet` | 443 | modelos (também as APIs personalizadas da pessoa, ADR 0098), MCPs, Composio e a memória (`memory.braidapp.site`) |
| `worker` | `dns` | 53 | |
| `auth` | `api` | 3001 | o pedido com o crachá, e a tela |
| `auth` | `mcp` | 3003 | o `/mcp` público |
| `auth` | `box-controller` | 3810 | criar, acordar, pausar e apagar computadores |
| `auth` | `kubernetes` | 6443 | as chaves da conta de serviço do worker |
| `auth` | `internet` | 443 | a checagem de senha vazada |
| `auth` | `dns` | 53 | |
| `mcp` | `auth` | 3002 | as chaves e a volta à API |
| `mcp` | `dns` | 53 | |
| `box-controller` | `kubernetes` | 6443 | os objetos no `braid-boxes` |
| `box-controller` | `auth` | 3002 | as chaves públicas do auth |
| `box-controller` | `dns` | 53 | |
| `box` | `egress-proxy` | 3128 | a única saída do computador ([ADR 0084](./adr/0084-box-sai-so-para-uma-lista-de-destinos.md)) |
| `egress-proxy` | `internet` | 443 | só os nomes da lista |
| `egress-proxy` | `dns` | 53 | |

`box` é o computador de cada pessoa (`app: agent-box`, no `braid-boxes`). `internet` é endereço público: ficam de fora as faixas
internas e os endereços dos próprios nós. `kubernetes` é o endereço de verdade da API do cluster, que o release lê do cluster.

## Sem rede

Estes pods não recebem regra nenhuma: nada entra e nada sai, nem DNS. O que eles fazem passa pelo `kubectl exec`, que vai
pelo kubelet.

- `braid-backup`: o pod auxiliar do `backup.sh`
- `braid-restore`: o do `restore-data.sh`
- `braid-rollback`: o do `rollback-data.sh`

## Fora do mapa

- O **kubelet** (as sondas, o `exec`, o `logs`) e o que sai do próprio nó não passam pelas `NetworkPolicy`.
- O **ai-memory** só restringe quem entra; a saída dele (a API da Anthropic) não tem regra.
- Os pods auxiliares do `backup.sh` e do `restore-data.sh` que montam o volume do ai-memory nascem no namespace `ai-memory`, onde não há negação por padrão: a política `auxiliares-sem-rede` (rótulos `braid-backup` e `braid-restore`, entrada e saída negadas, sem regra) é aplicada por esses dois scripts antes de criar o pod (ADR 0085).
- O `cloudflared` (namespace `edge`) entrega tudo ao Traefik, nunca direto a um pod do app.
- Uma `NetworkPolicy` filtra por endereço: os pods que saem na 443 alcançam **qualquer** endereço público nessa porta. Só os
  computadores têm lista de nomes.
