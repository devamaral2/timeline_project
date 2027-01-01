---
status: accepted
date: 2026-12-28
---

# A lista de modelos locais mora no sistema, se completa com a busca no Ollama, e o app Candeia é quem os roda

Pedido do dono: a lista de modelos sugeridos fica no sistema, com uma descrição curta, o espaço em disco e a RAM recomendada de cada um;
a pessoa procura por palavra outros modelos no Ollama; baixa e **exclui** modelos, também do web e do celular. Emenda as
[ADR 0090](./0090-computadores-da-pessoa-relatados-pelo-app.md) e
[0091](./0091-modelos-locais-rodam-na-maquina-pelo-llama-server-e-o-servidor-nao-os-usa.md). Segue valendo o principal delas: o servidor
**nunca** baixa, carrega nem roda modelo.

## Contexto

O navegador não inicia programa nem guarda um modelo de vários GB com conforto, e o servidor não alcança o computador da pessoa. O
caminho que já existe serve: o app relata, lê os pedidos na resposta e busca as ordens (0090, 0093). Faltava uma lista que não dependesse
de uma versão nova do app para crescer.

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
6. **Só o app Candeia roda modelos locais.** Ele é o pré-requisito para tudo o que é do computador da pessoa: os modelos e as pastas. Sem
   ele, o web e o Android mostram a lista e dizem que falta abri-lo.
7. **Um app, módulos separados.** Dentro do app, modelos e pastas não se conhecem: cada um tem o seu código e os seus testes, e os dois
   recebem os pedidos pela mesma entrada na conta. Processo à parte só onde a separação protege: o `llama-server`, que pode cair ou
   acabar com a memória sem levar o app junto.

## Alternativas recusadas

- **Rodar no navegador (WebGPU).** Um modelo útil tem vários GB, some com o cache do navegador, e a aba precisa ficar aberta.
- **Um programa à parte, instalado pelo web, só para os modelos.** Foi feito e retirado no mesmo dia, antes de ir a produção. Seriam dois
  programas para a pessoa instalar e atualizar, com duas chaves e dois computadores na lista para a mesma máquina, e a mesma lógica
  (download, memória, `llama-server`) escrita em TypeScript e em C++.
- **Um serviço por assunto (um de modelos, outro de pastas).** Mesmo custo, mais a conversa entre eles, sem ganho: rodam na mesma máquina,
  com o mesmo usuário e a mesma conta.
- **Falar com `localhost` direto da página.** O navegador bloqueia ou pergunta (rede privada), só vale na mesma máquina e deixaria uma porta
  que qualquer página tenta. Pelo servidor, o celular usa o modelo do computador.
- **Instalar o Ollama e falar com ele.** Seria outro programa a manter, com porta sem senha e versão fora do nosso controle.

## Limites conhecidos

- A busca depende do HTML do Ollama; os testes leem páginas gravadas em `apps/api/src/infrastructure/ollama/fixtures`.
- O app Candeia só existe para Linux. Em Windows e Mac não há modelo local até ele existir lá.

## Consequências

- `MAX_MACHINE_MODELS` vai de 24 a 100, o id do modelo aceita 120 caracteres, e `fit` é `null` enquanto o computador não leu o pedido.
- Duas portas novas para fora: a API fala com `ollama.com` e `registry.ollama.ai`; só vão a palavra buscada e o nome do modelo.
- O Android lista, procura, baixa e exclui, como o web. O app de desktop cumpre a exclusão e os downloads do Ollama pedidos de longe, sem
  tela nova.
