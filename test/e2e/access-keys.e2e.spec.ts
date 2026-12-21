import { expect, request, type Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "../../apps/mcp/src/testing/mcp-client";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

/**
 * Configurações > Chaves de acesso (ADR 0060), so pelo teclado: criar, copiar, usar a chave numa chamada de verdade, ver o
 * último uso mudar, revogar e ver a mesma chamada ser recusada. A configuração copiada vai, sem edição, a um cliente MCP.
 */
const { test } = signedInTest(__filename);

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const authUrl = () => {
  const url = process.env.E2E_AUTH_URL;
  if (!url) throw new Error("E2E auth was not started by Playwright globalSetup");
  return url;
};

/** A chamada de um agente: so a chave, num contexto sem os cookies da sessao. */
async function statusWithKey(key: string): Promise<number> {
  const agent = await request.newContext();
  try {
    return (await agent.get(`${authUrl()}/api/tasks`, { headers: { authorization: `Bearer ${key}` } })).status();
  } finally {
    await agent.dispose();
  }
}

/** O aviso ao leitor de tela desta tela (o shell tem outro `status`, vazio). */
const announcement = (page: Page) => page.getByRole("region", { name: "Resumo das chaves de acesso" }).getByRole("status");

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

/** Copia pelo botao, com Enter, e devolve o que foi para a area de transferencia. */
async function copyWithKeyboard(page: Page, button: string, expected: string): Promise<string> {
  await page.getByRole("button", { name: button }).focus();
  await page.keyboard.press("Enter");
  await expect(announcement(page)).toHaveText(expected);
  return clipboard(page);
}

async function listTools(url: string, authorization: string): Promise<string[]> {
  const client = new Client({ name: "agente-e2e", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization } } }));
  try {
    return (await client.listTools()).tools.map((tool) => tool.name);
  } finally {
    await client.close();
  }
}

/** O endereco e o `Authorization` de cada configuracao copiada, lidos como o agente os le. */
const READERS = {
  "Claude Code": (text: string) => /braid (\S+) --header 'Authorization: ([^']+)'$/.exec(text),
  Codex: (text: string) => /url = "([^"]+)"\nhttp_headers = \{ Authorization = "([^"]+)" \}$/.exec(text),
  "Outro agente": (text: string) => /^Endereço: (\S+)\n.*\nCabeçalho: Authorization: (.+)$/.exec(text),
};

test("criar, copiar, usar, ver o último uso, revogar e ser recusado, só pelo teclado", async ({ page, owner }) => {
  await page.goto(webUrl(`/${owner.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("group", { name: "Criar, pesquisar e ajustar" }).getByRole("button", { name: "Configurações" }).click();
  await page.getByRole("link", { name: /Chaves de acesso/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Você ainda não tem nenhuma chave.", { exact: false })).toBeVisible();

  await page.getByRole("textbox", { name: "Nome da chave" }).focus();
  await page.keyboard.type("agente do e2e");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("combobox", { name: "Validade" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Criar chave" })).toBeFocused();
  await page.keyboard.press("Enter");

  // O foco cai no botao de copiar a chave nova.
  await expect(page.getByRole("button", { name: "Copiar chave" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(announcement(page)).toHaveText("Chave copiada");
  const key = await clipboard(page);
  expect(key).toMatch(/^bak_/);
  await expect(page.getByRole("textbox", { name: "Chave nova" })).toHaveValue(key);

  // As tres configuracoes copiadas, sem edicao nenhuma, conectam um cliente MCP e listam as ferramentas.
  for (const [agent, read] of Object.entries(READERS)) {
    const text = await copyWithKeyboard(page, `Copiar configuração do ${agent}`, `Configuração do ${agent} copiada`);
    const [, url, authorization] = read(text) ?? [];
    expect(url, agent).toBe(`http://localhost:${new URL(authUrl()).port}/mcp`);
    expect(authorization, agent).toBe(`Bearer ${key}`);
    expect(await listTools(url, authorization), agent).toEqual(expect.arrayContaining(["create_task", "list_projects"]));
  }

  // A chave nao foi para o endereco nem para o armazenamento do navegador.
  expect(page.url()).not.toContain(key);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(key);

  expect(await statusWithKey(key)).toBe(200);

  // Voltar a tela e recarregar nao a mostram de novo; o ultimo uso mudou.
  await page.getByRole("link", { name: "Voltar" }).click();
  await expect(page).toHaveURL(webUrl(`/${owner.id}`));
  await page.goBack();
  const list = page.getByRole("region", { name: "Suas chaves" });
  await expect(list).toContainText("agente do e2e");
  await expect(page.getByRole("region", { name: "Sua chave nova" })).toHaveCount(0);
  expect(await page.content()).not.toContain(key);
  await page.reload();
  await expect(list).toContainText(`termina em ${key.slice(-4)}`);
  await expect(list).toContainText(/Último uso: \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}/);
  await expect(list).not.toContainText("Nunca usada");
  expect(await page.content()).not.toContain(key);
  await expect(page.getByRole("region", { name: "Configuração pronta" })).toContainText("Bearer COLE_SUA_CHAVE_AQUI");

  await page.getByRole("button", { name: "Revogar agente do e2e" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "Revogar agora" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(announcement(page)).toHaveText("Chave agente do e2e revogada");
  await expect(page.getByText("Você ainda não tem nenhuma chave.", { exact: false })).toBeVisible();
  expect(await statusWithKey(key)).toBe(401);
  await expect(listTools(`${authUrl()}/mcp`, `Bearer ${key}`)).rejects.toThrow();
});

test("a chave criada sem uso aparece como nunca usada e com a validade escolhida", async ({ page, owner }) => {
  await page.goto(webUrl(`/${owner.id}/chaves-de-acesso`));
  await page.getByRole("textbox", { name: "Nome da chave" }).fill("com prazo");
  await page.getByRole("combobox", { name: "Validade" }).selectOption({ label: "30 dias" });
  await page.getByRole("button", { name: "Criar chave" }).click();
  await page.getByRole("button", { name: "Já guardei a chave" }).click();

  const row = page.getByRole("region", { name: "Suas chaves" }).getByRole("listitem").filter({ hasText: "com prazo" });
  await expect(row).toContainText("Nunca usada");
  await expect(row).toContainText(/Vale até \d{2}\/\d{2}\/\d{4}/);
});
