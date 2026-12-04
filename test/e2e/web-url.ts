/** O endereço do web do e2e (a porta é sorteada pelo `global-setup.ts`); `path` começa com `/`. Serve para páginas e para `/api/...`. */
export function webUrl(path = ""): string {
  return `${process.env.E2E_WEB_URL}${path}`;
}
