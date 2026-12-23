---
status: accepted
date: 2026-12-23
---

# Cada pod só fala com quem precisa

Ticket #551, spec #534. Estende ao namespace `braid` o que a [ADR 0084](./0084-box-sai-so-para-uma-lista-de-destinos.md) fez nos
computadores.

## Contexto

No namespace `braid` só a entrada de alguns pods era restrita e nenhuma saída era: um pod tomado alcançava o auth, a API do
Kubernetes pelo endereço do nó, o kubelet e a internet inteira. O auth aceita o endereço de quem chamou de quem está na rede dos
pods ([ADR 0083](./0083-sessao-endereco-real-e-limites.md)), então quem alcança a porta dele conta. Parte dos contêineres tinha a
raiz gravável e nenhum tinha teto de disco temporário.

## Decisão

1. **O namespace `braid` nega entrada e saída por padrão** (`rede-nega-tudo`). Cada Deployment tem uma política, `rede-<nome>`,
   com as duas direções, e o que ela libera está no [mapa](../rede-do-cluster.md). Um teste compara o mapa com as regras e falha
   quando um Deployment novo não tem a dele.
2. **À porta 3002 do auth chegam só o Traefik, o web, a API, o worker, o MCP e o controlador dos computadores.**
3. **Quem precisa de internet** (worker, auth, API e o proxy de saída dos computadores) alcança só a 443 de endereços públicos: as
   faixas internas e os endereços dos nós ficam de fora.
4. **A API do Kubernetes entra pelo endereço de verdade** (o do `EndpointSlice` do Service `kubernetes`), para o auth e o
   controlador: a regra é conferida depois da tradução do `ClusterIP`.
5. **As regras têm os endereços do cluster postos na hora** (`ops/production/network-policies.sh`): o release as gera antes de
   parar ou aplicar qualquer coisa, aplica logo depois dos manifestos e só então apaga as políticas antigas. O arquivo libera antes
   de negar, e um pod passa a ser restrito só por uma política completa.
6. **Os auxiliares de backup, restauração e volta dos bancos ficam sem rede**: nenhuma política os libera. A restauração num
   cluster novo aplica a rede antes de criá-los.
7. **Todo contêiner roda sem root, sem capacidades, com seccomp, raiz só de leitura e teto de disco temporário.** Onde o processo
   escreve há um `emptyDir` com limite (`/tmp` de quem abre um SQLite ou escreve o sinal de vida; o `.next/cache` do web). Raiz
   gravável exige o motivo escrito ao lado, e hoje nenhum contêiner a tem.
8. **O ai-memory fica no namespace dele, fora do mapa**, com a mesma restrição de contêiner, a imagem presa pelo digest e a entrada
   só pelo Traefik. A saída dele não é restrita.

## Consequências

- Um serviço novo, ou uma conversa nova entre serviços, só funciona depois de entrar no mapa e nas regras.
- A API só sai para a internet na 443. Um provedor novo em outra porta, ou um endereço interno fora do cluster, pede regra nova.
- Se o endereço do nó ou o da API do Kubernetes mudar, as regras ficam velhas até a próxima publicação, ou até rodar
  `bash ops/production/network-policies.sh | kubectl apply -f -`.
- Voltar para uma release de antes do mapa pede apagar as políticas dele
  (`kubectl -n braid delete networkpolicy -l braid.dev/rede=mapa`): as conversas daquela release podem não estar no mapa.
- O `kubectl exec` e as sondas do kubelet não passam pela rede dos pods e seguem funcionando.
- Quem roda no próprio nó (o kubelet, um pod com rede do nó) não é contido por estas regras.
- O limite de processos por pod é do k3s, e não do manifesto: é um passo do dono, fora deste ticket.
