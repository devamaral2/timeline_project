---
status: accepted
date: 2026-12-22
---

# API e worker em dois pods (dois Deployments), cada variável de um serviço só

Substitui a [ADR 0058](./0058-api-e-worker-em-dois-containers.md) (a API e o worker como containers do mesmo pod) e muda a
parte da [ADR 0059](./0059-um-secret-por-servico-enviado-do-computador-do-dono.md) que fazia a API e o worker dividirem nomes
de variável. Continuam valendo a [ADR 0038](./0038-worker-em-segundo-processo-sob-supervisor.md) e a
[ADR 0039](./0039-dois-bancos-e-dois-processos.md) no que não foi trocado por elas, e as ADRs
[0066](./0066-vault-com-par-de-chaves.md), [0068](./0068-uso-gratis.md), [0069](./0069-identidade-do-worker-em-producao.md)
e [0070](./0070-saem-os-segredos-combinados.md), com os ajustes de nome abaixo.

## Contexto

O pedido do dono: separar de vez o worker da API, para não haver problema com as variáveis de ambiente. Mesmo em containers
diferentes, os dois dividiam o pod (então qualquer mudança no pod recriava os dois), o `rollout restart` da API derrubava o
worker, e `FREE_MODEL` e `FREE_REQUEST_LIMIT` existiam nos dois Environments, com a regra "iguais nos dois e enviados
juntos" para o `secrets:push`. A ADR 0058 recusou dois pods por dois riscos; esta decisão diz como cada um se resolve.

## Decisão

1. **Cada variável de serviço é de um Environment só.** `api_prod` e `api_dev` têm só `VAULT_PUBLIC_KEY`. `worker_prod` e
   `worker_dev` têm `VAULT_PRIVATE_KEY`, `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_VISION_MODEL` e `FREE_REQUEST_LIMIT`.
   Saem `SHARED_NAMES`, `divergentShared` e `TOGETHER`: `secrets:push api` lê só `api_prod` e `secrets:push worker` só
   `worker_prod`. Um teste (`environments.test.mjs`) falha se um nome aparecer em dois serviços.
2. **A API não lê a oferta grátis do ambiente.** O worker grava o modelo e o limite em `agents.db` (tabela `free_offer`, uma
   linha, migration `0014`) na subida; sem `FREE_MODEL` ou sem limite válido ele apaga a linha. A API lê dali a cada pedido,
   como já lê o catálogo de provedores. Antes da primeira gravação a API diz que não há uso grátis. Subir o limite vale com o
   reinício do worker, sem reiniciar a API. As regras de `free-usage.ts` e `usage-reservation.ts` não mudam, e
   `test/arquitetura/oferta-gratis-so-pelo-banco.test.ts` falha se um arquivo da API voltar a citar essas variáveis.
3. **Dois Deployments, uma imagem** (`ops/production/apps.template.yaml`). O `api` tem o `initContainer` `migrate` e o
   container `api`; o `worker` tem só o container `worker` (a mesma imagem, `node apps/worker/dist/main.js`), a conta de serviço
   `braid-worker` e a credencial projetada da ADR 0069, que a API deixa de receber. Os dois são `Recreate` e dividem o volume
   `api-data` (`ReadWriteOnce` é por nó, e o k3s tem um só). O Service `api` perde o `publishNotReadyAddresses`: um worker
   caído não tira mais a API do ar, nem o contrário.
4. **O deploy comanda a ordem** (`ops/production/deploy-release.sh`): para o worker (`scale --replicas=0`) e espera o pod
   sair, aplica o manifesto, espera a API (e as migrations dela), só então sobe o worker (`scale --replicas=1`) e espera por
   ele; depois vêm o auth e o web. O manifesto traz `replicas: 0` no worker de propósito, e o `scale` do deploy é o que o liga a
   cada release.
5. **Rede**: a política `auth-internal-from-worker-only` aceita agora `app: worker` (era `app: api`); a dos boxes aceita `api`
   (a tela, `/v1/screen`) e `worker` (as ferramentas).

## Como os dois riscos da ADR 0058 se resolvem

1. **Um pod velho e um novo no banco ao mesmo tempo.** Cada Deployment é `Recreate`: o pod velho sai antes de o novo
   entrar, então dois pods do mesmo serviço nunca abrem o banco juntos. Entre serviços diferentes o SQLite já dava conta de
   dois processos no mesmo arquivo (ADR 0039; WAL e bloqueios), e o volume é do mesmo nó.
2. **Corrida de migrations.** Só o `initContainer` da API migra. O deploy tira o worker do ar antes de aplicar e confere
   que nenhum pod dele sobrou; se a listagem falha ou o pod não sai no prazo, a release para antes do `apply`, e uma falha
   do `kubectl` nunca vale como "sem pod". O worker só sobe depois de o `rollout status` da API passar, então nenhum worker,
   velho ou novo, roda contra o banco enquanto se migra, e o worker novo nunca reinicia à espera de uma migration (e não
   estoura o `rollout status`). Se mesmo assim ele subir com o banco pendente, ele recusa (ADR 0058, mantido).

## Consequências

- **Todo deploy reinicia o worker**: o manifesto o põe em zero réplicas e o `apply` o desliga, então a release o para e o religa
  sempre, mesmo sem mudança de imagem. A execução em andamento volta à fila (o `SIGTERM` a devolve) e segue quando ele volta.
- Um worker caído não derruba a API, e a API reiniciada (por exemplo pelo `secrets:push api`) não derruba o worker. Os dois
  serviços reiniciam por `rollout restart` do próprio Deployment; o `kill 1` do `secrets:push` sai.
- Reiniciar a API roda de novo o `migrate`, que não muda nada com a mesma imagem. O worker segue ligado nesse intervalo.
- **O manifesto só deve ser aplicado pelo deploy.** Um `kubectl apply` à mão devolve o worker a zero réplicas; para ligar:
  `kubectl -n braid scale deployment/worker --replicas=1`, só depois de `rollout status deployment/api` passar (senão ele sobe
  enquanto as migrations ainda tentam). Uma release que falha depois de parar o worker o deixa parado até
  a próxima release ou esse comando.
- A primeira release com o worker separado não acha Deployment `worker` para parar: o worker antigo era container do pod da
  API, que o `Recreate` leva junto, e o novo sobe depois da API.
- `rollback-data.sh` e `restore-data.sh` contam o worker; voltar uma release traz de volta as duas imagens (o Deployment
  `worker` também).
- Passo do dono: tirar `FREE_MODEL` e `FREE_REQUEST_LIMIT` de `api_prod` e `api_dev` e conferir que estão em `worker_*`,
  antes do próximo `secrets:push api`, que recusa variável a mais.
- Memória: 768Mi na API e 1Gi no worker, como antes; a soma não muda.

## Alternativas recusadas

- **Manter dois containers num pod**: não separa o ciclo de vida, e o ambiente continuava dividindo o pod.
- **Duas imagens**: a mudança de qualquer lado já reconstrói a mesma imagem; nada a ganhar.
- **Migrar no próprio worker, ou numa Job do deploy**: dois lugares de migration, ou um passo novo a manter; o
  `initContainer` da API continua sendo o único.
- **Deixar o `apply` subir o worker e só esperar**: o worker velho continuaria no banco enquanto o novo pod da API migra.
