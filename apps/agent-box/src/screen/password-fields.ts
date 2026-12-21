/**
 * O que esta nos campos de senha das paginas abertas no navegador da tela (ADR 0065), lido pelo CDP. A leitura de acessibilidade do
 * Playwright traz o valor do campo, e o que a pessoa digitou nao pode chegar ao agente nem ao diario: o box le os campos quando ela
 * devolve a tela e esconde esses valores de tudo o que as ferramentas respondem. Nada daqui vai para log nem para o disco.
 */

/** Roda na pagina: os campos de senha do documento, das raizes de sombra e dos quadros que se deixam ler. */
const COLLECT = `(() => {
  const found = [];
  const walk = (root) => {
    for (const field of root.querySelectorAll('input[type=password], input[autocomplete$="password"]')) if (field.value) found.push(field.value);
    for (const element of root.querySelectorAll('*')) if (element.shadowRoot) walk(element.shadowRoot);
    for (const frame of root.querySelectorAll('iframe, frame')) { try { if (frame.contentDocument) walk(frame.contentDocument); } catch {} }
  };
  walk(document);
  return found;
})()`;

const TIMEOUT_MS = 2000;

interface Target {
  type?: string;
  webSocketDebuggerUrl?: string;
}

/** Os valores de um alvo, ou nada quando ele nao responde (um dialogo aberto segura a pagina). */
function ofTarget(url: string): Promise<string[]> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    const done = (values: string[]) => {
      clearTimeout(timer);
      socket.close();
      resolve(values);
    };
    const timer = setTimeout(() => done([]), TIMEOUT_MS);
    socket.addEventListener("open", () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: COLLECT, returnByValue: true } })));
    socket.addEventListener("message", (message) => {
      const reply = JSON.parse(String(message.data)) as { id?: number; result?: { result?: { value?: unknown } } };
      if (reply.id !== 1) return;
      const value = reply.result?.result?.value;
      done(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
    });
    socket.addEventListener("error", () => done([]));
  });
}

export async function passwordFieldValues(cdpEndpoint: string): Promise<string[]> {
  try {
    const targets = (await (await fetch(`${cdpEndpoint}/json/list`, { signal: AbortSignal.timeout(TIMEOUT_MS) })).json()) as Target[];
    const pages = targets.filter((target) => (target.type === "page" || target.type === "iframe") && target.webSocketDebuggerUrl);
    return (await Promise.all(pages.map((target) => ofTarget(target.webSocketDebuggerUrl as string)))).flat();
  } catch {
    return [];
  }
}
