---
status: accepted
date: 2026-11-29
---

# O transcritor descobre onde buscar os pedidos

## Contexto

Um serviço de transcrição, no computador de casa, precisa atender a produção e qualquer branch local, sem uma
configuração por branch. Até aqui ele atendia uma API só (`TRANSCRIBER_API_URL`), e testar uma worktree pedia uma
segunda unidade transitória, com arquivo de variáveis e pasta de cache próprios.

A primeira ideia foi o endereço viajar com o pedido: da extensão para a API, para a fila e dali para o serviço. Não
fecha sozinha, porque é o serviço quem busca (nenhuma porta é aberta na rede de casa): um pedido na fila de uma API
que ele não consulta nunca é visto. Além disso, cada ambiente tem o próprio banco do Auth, e a chave de um não vale no
outro; e o endereço que a extensão conhece é o do web, que apaga o cabeçalho `Authorization` de `/api/*`.

## Decisão

1. **Um destino é um gateway mais a chave de dispositivo do banco dele.** O serviço busca em todos, um pedido por vez,
   alternando, e renova e entrega no destino em que reservou. Quem escolhe o ambiente continua sendo quem cria o
   pedido (na extensão, o endereço das opções). Contratos, API, Auth e extensão não mudam.
2. **Produção** é o par `TRANSCRIBER_API_URL` e `TRANSCRIBER_DEVICE_KEY` do 1Password. Os dois passam a ser opcionais:
   sem o par, o serviço atende só a máquina; pela metade, avisa e segue. O carregador deixa de trocar o endereço pelo
   Auth da worktree, o que punha a chave de um ambiente no gateway de outro.
3. **Destinos locais são descobertos** a cada volta: os checkouts do `git worktree list` que têm
   `.agents/runtime/transcriber-key.json`. O endereço não é guardado: é `http://127.0.0.1:<AUTH_PORT>` do `.env.local`
   do checkout (a principal, sem a variável, usa `3002`). Assim a chave lida de um arquivo não sai da máquina.
4. **Cada checkout tem a própria chave**, emitida por `pnpm worktree:transcriber-key` no banco local e gravada com
   permissão `600`. O provisionamento a roda depois do `create-admin`. É a exceção à regra de segredo só no 1Password:
   a chave é de um banco descartável e não serve em produção.
5. **Falhas são de cada destino.** Worktree parada é o normal: um destino que não responde não atrasa os outros, a
   falha só vai ao log quando muda, e o recuo (até 5 min) só vale quando nenhum responde e um deles é de fora da
   máquina.

## Alternativas rejeitadas

- **Fila central em produção**, com cada API repassando o pedido com endereço de retorno e uma permissão só para
  aquela entrega. É a mais próxima da ideia inicial, mas o desenvolvimento passaria a depender da produção, os links
  de teste iriam para o banco dela, as quatro peças mudariam e o serviço teria de limitar os endereços de retorno.
- **A extensão avisar o serviço** por uma porta local. Não cobre o pedido feito pelo chat, pelo app ou pelo celular, e
  um aviso perdido com o computador desligado deixaria o pedido sem dono.
- **Uma unidade por worktree**: mais um processo a lembrar de subir e parar, todos disputando a mesma placa de vídeo.

## Consequências

- Só worktrees **desta máquina** são descobertas.
- O serviço instalado roda o código do checkout principal e fala com a API de qualquer branch: uma mudança no contrato
  das três rotas do transcritor precisa continuar compatível, ou ser testada com o serviço instalado parado.
- Um vídeo longo de um destino deixa os pedidos dos outros esperando.
- Com a porta de uma worktree parada reaproveitada por outra coisa, a chave velha dela pode chegar a esse outro
  processo local. Ela é de um banco local, e o provisionamento não reaproveita portas reservadas.
