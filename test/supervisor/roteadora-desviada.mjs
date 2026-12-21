// SO PARA O TESTE DO POD: carregado no worker com `--import`, desvia a chamada da roteadora (o modelo barato na nuvem, no
// OpenRouter) para o servidor de mentira do teste, em `POD_TEST_ROUTER_URL`. Nada sai da maquina, e o codigo de producao nao
// ganha um endereco configuravel.
const send = globalThis.fetch;
globalThis.fetch = (input, init) =>
  send(String(input).startsWith("https://openrouter.ai/") ? process.env.POD_TEST_ROUTER_URL : input, init);
