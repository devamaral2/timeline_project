import type { Page } from "@playwright/test";

/** O status HTTP que o navegador da página recebe de um GET em `path` (mesmo cookie de sessão que o app usa). */
export function browserGetStatus(page: Page, path: string): Promise<number> {
  return page.evaluate(async (target) => (await fetch(target, { credentials: "same-origin" })).status, path);
}
