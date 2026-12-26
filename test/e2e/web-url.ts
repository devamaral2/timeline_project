/** O endereço do web do e2e (a porta é sorteada pelo `global-setup.ts`); `path` começa com `/`. Serve para páginas e para `/api/...`. */
export function webUrl(path = ""): string {
  return `${process.env.E2E_WEB_URL}${path}`;
}

/** A origem do próprio app, que o navegador manda sozinho em toda escrita: sem ela o web recusa o pedido com cookie (ADR 0083). */
export function fromApp(): { origin: string } {
  return { origin: new URL(webUrl("/")).origin };
}

/** Para mexer na sessão por fora da tela: o que o navegador mandaria, origem do próprio app e corpo JSON (ADR 0083). */
export function sessionChange(): { headers: { origin: string }; data: object } {
  return { headers: fromApp(), data: {} };
}
