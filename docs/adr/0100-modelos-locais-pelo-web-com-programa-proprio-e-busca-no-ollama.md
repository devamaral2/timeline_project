---
status: accepted
date: 2026-12-28
---

# Os modelos locais funcionam só com o web, por um programa próprio, e a lista se completa com a busca no Ollama

Pedido do dono: a lista de modelos sugeridos fica no sistema, com uma descrição curta, o espaço em disco e a RAM recomendada de cada um;
a pessoa procura por palavra outros modelos no Ollama; baixa e **exclui** modelos; e o web roda modelos locais **sem** o app Candeia, com
um programa à parte que ele instala. Emenda as [ADR 0090](./0090-computadores-da-pessoa-relatados-pelo-app.md),
[0091](./0091-modelos-locais-rodam-na-maquina-pelo-llama-server-e-o-servidor-nao-os-usa.md) e
[0093](./0093-turno-do-modelo-local-pedido-pelo-web-por-ordens-ao-computador.md). Segue valendo o principal delas: o servidor **nunca** baixa, carrega nem roda modelo.

## Contexto

O navegador não inicia programa nem guarda um modelo de vários GB com conforto, e o servidor não alcança o computador da pessoa. O
caminho que já existe serve: o computador relata, lê os pedidos na resposta e busca as ordens (0090, 0093). Faltava quem fizesse isso sem o
app de desktop, e uma lista que não dependesse de uma versão nova do programa para crescer.

## Decisão

1. **Sugeridos no sistema.** `packages/contracts/src/local-models.json` ganha `description`. A API os entrega em `catalog` com
   `description`, `bytes` e `ramGb`, e a lista aparece mesmo sem computador nenhum. Acrescentar item é editar esse arquivo; um modo de fazer isso
   pela tela fica para depois, por decisão do dono.
2. **RAM recomendada.** `recommendedRamGb(bytes)`: arquivo + conversa (16 mil tokens a 128 KiB) + 512 MiB de trabalho + 3 GiB do sistema,
   arredondado para o tamanho de memória que se vende (8, 12, 16, 24, 32...). Sai do tamanho, então vale para qualquer modelo. É a
   recomendação para um computador qualquer; se cabe **naquele**, quem diz é o `fit` do relato, pela memória **livre** na hora (0091, decisão
   14). Por isso o texto do `no` passa a ser "Não cabe na memória livre agora".
3. **Busca no Ollama.** `GET /api/ai/ollama-models?q=` e `/tags?name=`, só sessão. O Ollama não publica API de busca: a API lê as páginas
   `ollama.com/search` e `/library/<nome>/tags`, com teto de tempo, de tamanho e 10 minutos de cache, e só aceita nomes no formato do Ollama.
   Se a página mudar de forma, a busca responde `ollama_unavailable`; a lista de sugeridos não depende dela.
4. **Quem diz o que baixar é a API.** O navegador manda só o id (`ollama~<nome>~<versão>`). A API lê o manifesto em `registry.ollama.ai`,
   recusa o que não roda aqui (`ollama_model_not_supported`: só na nuvem, adaptador, em partes) e grava no pedido o tamanho e o sha256.
   O modelo que só o computador conhece (o app dele tem uma lista mais nova) também se baixa: o pedido vai sem o arquivo (`model: null`).
   O computador recebe partes conferidas, nunca um endereço: ele o monta (`machineModelUrl`), só para `huggingface.co` e
   `registry.ollama.ai`, e confere tamanho e sha256 antes de usar. O Ollama só serve o arquivo; quem roda é o mesmo `llama-server`.
5. **Excluir de longe.** A ação `delete` entra nos pedidos do 0090. O modelo que está respondendo não é excluído: o computador relata
   `in_use`. O modelo de fora dos sugeridos some da lista quando é excluído.
6. **O programa: `apps/local-models` ("Candeia Modelos").** Um arquivo de Node, sem tela, que faz a parte do computador: relata, baixa,
   exclui, busca as ordens, roda o `llama-server` (a versão que o app fixa) e relata a resposta. O histórico da conversa fica nele, como no
   app. É um **segundo** cliente do mesmo contrato, não uma troca: quem tem o app Candeia não precisa dele. Os dois na mesma máquina
   são dois computadores na lista, cada um com os seus modelos.
7. **Instalação por um comando.** A janela do web mostra `curl … | sh -s -- <web> <servidor> <código>`. O web serve o `install.sh` e o
   programa (`/local-models/*`, públicos, sem segredo); o sha256 do programa vai escrito no `install.sh`, e o do Node também. Tudo fica em
   `~/.local/share/candeia-modelos` e num serviço de usuário do systemd; nada pede sudo. `--remove` apaga tudo. Só Linux x86_64 por enquanto.
   O programa **não** se atualiza sozinho: rodar o comando de novo atualiza, sem perder modelos nem o lugar na lista.
8. **Credencial própria e estreita.** O código (15 minutos, um uso, guardado como hash, um por pessoa) vira uma **chave de dispositivo**
   com a permissão `local-models:run`, presa a **um** id de máquina. Ela só abre `/api/local-models/<a máquina dela>` (relatar, buscar ordens,
   aceitar, relatar o turno). Não lê tarefa, conversa, lista de computadores nem outra máquina. Ligar de novo a mesma máquina troca a chave;
   remover o computador no web a revoga. Recusada por 5 minutos seguidos, o programa sai com o código 77 e o systemd não o religa.

## Alternativas recusadas

- **Rodar no navegador (WebGPU).** Um modelo útil tem vários GB, some com o cache do navegador, e a aba precisa ficar aberta.
- **Falar com `localhost` direto da página.** O navegador bloqueia ou pergunta (rede privada), só vale na mesma máquina e deixaria uma porta que
  qualquer página tenta. Pelo servidor, o celular usa o modelo do computador.
- **Instalar o Ollama e falar com ele.** Seria outro programa a manter, com porta sem senha e versão fora do nosso controle.
- **Sessão da pessoa no programa.** Abriria a conta inteira a partir de um arquivo no disco.

## Limites conhecidos

- A busca depende do HTML do Ollama; os testes leem páginas gravadas em `apps/api/src/infrastructure/ollama/fixtures`.
- Quem tem o comando nos 15 minutos liga um computador à conta: ele relataria modelos e receberia as mensagens mandadas **a ele**. A janela
  avisa para não o mostrar, e o computador aparece na lista com "Remover".
- Num computador sem systemd de usuário, ou que não é Linux x86_64, o instalador para com o motivo.
- O serviço de usuário só fica de pé com a pessoa conectada à máquina (sem `linger`).

## Consequências

- `MAX_MACHINE_MODELS` vai de 24 a 100, o id do modelo aceita 120 caracteres, e `fit` é `null` enquanto o computador não leu o pedido.
- Duas portas novas para fora: a API fala com `ollama.com` e `registry.ollama.ai`; só vão a palavra buscada e o nome do modelo.
- O Android lista, procura, baixa e exclui; não instala o programa, porque o comando é do computador. O app de desktop cumpre a exclusão e os
  downloads do Ollama pedidos pelo web, sem tela nova.
