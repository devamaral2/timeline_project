---
status: proposed
date: 2026-12-21
---

# O computador de cada pessoa atrás de um contrato, com máximo de ligados e exclusão

## Contexto

A ADR 0057 deu um box a cada usuário. Ele nascia ligado, só pausava quando a pessoa era suspensa ou desativada e nunca era apagado.
A spec #433 faz dele o computador da pessoa, com tela, numa VPS pequena: não dá para deixar todos ligados, e o de quem apagou a conta
tem de sair. Ela também pede que o lugar onde os computadores rodam possa mudar depois sem refazer o agente nem as telas.

## Decisão

1. **Um contrato de cinco operações**, sobre o computador de uma pessoa, todas idempotentes: **garantir que existe**, **acordar**,
   **pausar**, **apagar** e **dar o endereço** (`apps/box-controller/src/computer-host.ts`). Não há lista. O Kubernetes da própria VPS
   é a primeira implementação (`KubernetesComputerHost`), servida pelo controlador em `POST /v1/boxes/<operação>`. Outro lugar é outra
   implementação; a mesma suíte de testes roda em cada uma.
2. **Garantir que existe não liga nem desliga.** O computador novo nasce dormindo. No Kubernetes, o controlador lê o `replicas` atual
   e o reaplica: omitir o campo no server-side apply o devolveria a 1. O volume já criado mantém o tamanho e a classe.
3. **Acordar só termina quando o computador atende.** O controlador não chega ao computador pela rede, então espera o pod ficar
   pronto (a sonda em `/health`), por até 120 s. **Apagar** só termina quando o volume sumiu.
4. **O endereço vem na resposta.** Quem usa o computador o recebe do auth, que guarda o que o controlador respondeu.
5. **O auth guarda o estado e aplica o máximo** (`user_computers`, migração 0004): dormindo (`paused`), esperando vaga (`waiting`),
   ligando (`waking`), ligado (`running`) e desligando (`pausing`). `waking`, `running` e `pausing` ocupam vaga, e a conta e a
   admissão são uma transação só. A fila é por ordem de chegada, com o motivo (`limit` ou `start_failed`). Um acordar que falha
   desliga o computador antes de soltar a vaga, volta para o fim da fila e tenta de novo depois de 30 s.
6. **Suspensa ou desativada**, a pessoa sai da fila, o computador pausa e não acorda. Reativada, nada acorda sozinho.
7. **Apagar a pessoa no banco do auth grava o pedido de exclusão na mesma transação** (gatilho em `users`). A linha sobrevive ao
   usuário até o controlador confirmar, então uma queda de um dos dois não deixa computador para trás.
8. **A subida do auth reaplica todos** sem acordar quem dorme nem pausar quem está ligado. Quem não tem computador ganha um. Uma
   imagem ou um limite novo faz o mesmo sem reiniciar o auth: o controlador anuncia no `/health` uma revisão da configuração dos
   computadores, e o auth, ao ver outra, reabre todos os pedidos.
9. **Os limites ficam na configuração versionada**: `AGENT_BOX_CPU_LIMIT` (1), `AGENT_BOX_MEMORY_LIMIT` (2Gi), `AGENT_BOX_STORAGE`
   (5Gi) no controlador e `AGENT_BOX_MAX_AWAKE` (3) no auth. Um valor inválido impede a subida e diz o nome da variável.
10. **O controlador ganha `delete`**, e só ele: nos quatro tipos que já aplica (Secret, PersistentVolumeClaim, Service e Deployment),
    só no `braid-boxes`, um por vez e pelo nome. Sem `list`, `watch`, `deletecollection`, curinga ou `ClusterRole`.

## O que muda na ADR 0057

- Item 3: o box continua nascendo com o usuário, agora **dormindo**; o controlador passa a apagar, além de criar.
- Item 7: o pedido deixa de levar `running` ou `paused`. "Garantir que existe" não muda o estado, e pausar, acordar e apagar são
  operações separadas. Reativar uma pessoa não liga mais o box dela.
- Consequências: "apagar o box de quem saiu fica para depois" deixa de valer.

## Consequências

- **O limite de disco não é imposto.** O armazenamento é o padrão do k3s (`local-path`), que aceita o tamanho pedido e não o aplica.
  Nenhum armazenamento novo foi posto.
- **Os arquivos dos computadores ficam fora do backup.**
- Este trabalho entrega o ciclo de vida. Quem pede para acordar no uso do dia a dia, e a pausa por falta de uso, vêm no ticket
  seguinte (#442); até lá um `coder` da nuvem encontra o computador dormindo e roda como `researcher`.
- O máximo vale para o que passa pelo auth. Um computador ligado por fora (um `kubectl scale`) é contado na próxima vez que o auth
  subir, e pode deixar o total acima do máximo até alguém pausar.
- As credenciais deste contrato são as que o auth assina: o pedido ao controlador (`@repo/runtime/auth-box-request`) e o token por execução do box. Os segredos combinados à mão saíram na [ADR 0070](./0070-saem-os-segredos-combinados.md).

## Uso e sono (ticket #442)

- **O computador fica ligado enquanto alguém o usa.** Um uso (`user_computer_leases`, migração 0006) vale 2 minutos e é renovado a
  cada 30 s pela execução (o worker), pela página aberta e pela tela aberta (o auth). Quem cai sem avisar deixa o uso vencer. Sem
  uso vivo por `AGENT_BOX_SLEEP_AFTER_MINUTES` (30), o auth o pausa.
- **O worker pede pela porta interna** (`/internal/computers/uses`, a credencial de conta de serviço da ADR 0069) e usa o endereço
  que o auth responde; a página pede pela sessão (`POST /api/computer/wake`), que não devolve endereço.
- **Sem vaga, a execução volta à fila** sem gastar tentativa (`RunDeferredError`) e pergunta de novo; o uso dela guarda o lugar.
