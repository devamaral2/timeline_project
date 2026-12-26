---
status: accepted
date: 2026-12-21
---

# Um Secret por serviço, enviado do computador do dono por `pnpm secrets:push`

Continua a [ADR 0058](./0058-api-e-worker-em-dois-containers.md) (agora [ADR 0071](./0071-api-e-worker-em-dois-pods.md)), que separou os containers para cada um poder ter o
próprio segredo (spec #430).

## Contexto

Em produção todos os pods com segredo montam o mesmo Secret, `onepassword-loader`: um token de Service Account que abre o
Environment inteiro. Quem entra num container alcança as chaves de todos os serviços, e um token de produção fica guardado
no servidor. A lista fechada da #430 (`scripts/onepassword/environments.mjs`) diz o que cada serviço pode ter; faltava
entregar isso a cada um sem que o servidor leia o 1Password.

## Decisão

1. **O 1Password é lido só no computador do dono**, por `scripts/secrets/push.mjs`, com
   `op environment secret list <nome> --reveal --format=json` (CLI 2.42.0 ou mais nova). O `op` roda sem
   `OP_SERVICE_ACCOUNT_TOKEN`, sem Connect e sem sessão do terminal, com a integração do aplicativo ligada, depois de um
   `op signout`: a leitura passa pela aprovação no aplicativo.
2. **A lista fechada é conferida antes de qualquer SSH**, para todos os serviços pedidos: variável que falta, sobra, está
   vazia ou repetida para o comando.
3. **Um Secret por serviço**: `auth-secrets` (de `auth_prod`) e `worker-secrets` (de `worker_prod`), cada um montado só no
   container dele. A API não tem segredo, mas tem o próprio Environment (`api_prod`: `VAULT_PUBLIC_KEY`, `FREE_MODEL` e
   `FREE_REQUEST_LIMIT`), que vai num ConfigMap, `api-config`. Os dois últimos a API e o worker leem: ficam nos dois
   Environments, o comando recusa valores diferentes e envia os dois serviços sempre juntos. *(Trocado pela ADR 0071: cada
   variável é de um serviço só, e a API lê a oferta grátis do `agents.db`.)*
4. **Entrega pelo SSH administrativo do dono** (`BRAID_VPS_ADMIN_HOST`, sem padrão e fora do repositório), com o objeto
   inteiro na entrada padrão de `kubectl create -f -` ou `kubectl replace -f -`. Não se usa `kubectl apply`, que grava o
   conteúdo na anotação `last-applied-configuration`. Para dizer se um valor é novo, trocado ou igual, o objeto atual
   volta pela saída do SSH, só para a memória do processo. O acesso do deploy não muda.
5. **Só reinicia o que mudou.** O auth com `rollout restart`. A API e o worker dividiam o pod, então o comando encerrava o
   processo 1 do container (`kill 1`). *(Com a ADR 0071 cada serviço é um Deployment, e os três reiniciam por `rollout restart`.)*
6. **Envio interrompido se resolve repetindo.** Cada objeto é gravado numa chamada, com a anotação
   `braid.dev/reinicio-pendente`, que sai quando o serviço volta. Com ela, o envio seguinte reinicia mesmo com os valores
   iguais.
7. **A cifra de Secrets do k3s é conferida e só avisa**: desativada, ou sem como conferir.
8. **Transição**: as referências novas são `optional: true` e vêm depois do `onepassword-loader`. O que o container recebe
   no ambiente vence o que o carregador lê do 1Password, então o Secret novo vale sobre o caminho antigo, e sem ele o
   serviço sobe como antes.

## Consequências

- Os valores ficam no cluster: o app volta depois de um reinício da VPS sem o dono. Quem é root no servidor os lê.
- Trocar um valor no 1Password não muda nada até o dono rodar o comando.
- O backup não leva Secret nenhum (#460): quem restaura um servidor repõe estes com o mesmo comando
  ([restaurar um backup](../runbook/restaurar-backup.md)).
- Encerrar o container em poucos minutos várias vezes faz o kubelet esperar cada vez mais antes de recriá-lo.

## Alternativas recusadas

- **`kubectl apply`**, mesmo do lado do servidor: o do lado do cliente anota os valores; o do lado do servidor mantém
  chaves que outro tenha posto no objeto, e o Secret deixa de ser trocado por inteiro.
- **`rollout restart` da API**: recriava os três containers do pod; trocar um segredo do worker derrubaria a API. *(Deixou de valer com os dois pods, ADR 0071.)*
- **Anotar um resumo dos valores** para saber o que mudou: deixaria no objeto algo derivado do segredo, sem necessidade.
- **Operador ou Service Account no servidor** que busque no 1Password: volta a deixar um acesso de produção guardado lá.
- **Credential Broker do 1Password**: exige o plano Business.
