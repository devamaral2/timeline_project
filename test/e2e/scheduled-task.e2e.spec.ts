import { expect } from "@playwright/test";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename);

test("a scheduled task is created on the form, run now, edited and deleted with its run", async ({ page, owner }) => {
  // Cinco telas diferentes do `next dev` e uma execução até o fim.
  test.slow();
  const name = `Resumo da manhã ${Date.now()}`;
  const renamed = `${name} editado`;
  const listUrl = webUrl(`/${owner.id}/tarefas`);
  const status = (text: string) => page.getByRole("status").filter({ hasText: text });

  await page.goto(webUrl(`/${owner.id}/tarefas/nova`));
  await page.getByRole("combobox", { name: "Tipo" }).click();
  await page.getByRole("option", { name: "Agendada" }).click();
  await page.getByRole("textbox", { name: "Título" }).fill(name);
  await page.getByRole("textbox", { name: "Instrução" }).fill("Diga uma frase curta para começar o dia.");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("form", { name: "Campos da tarefa" })).toBeHidden();

  await page.goto(listUrl);
  await page.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const taskUrl = page.url();

  await page.getByRole("button", { name: "Executar agora" }).click();
  await expect(status("Aguardando próxima execução")).toBeVisible({ timeout: 30_000 });
  const runLink = page.getByRole("list", { name: /^Execuções/ }).getByRole("link");
  await expect(runLink).toHaveCount(1);
  await expect(runLink).toContainText("Concluída");

  await runLink.click();
  await expect(page.getByRole("region", { name: "Resposta" })).toContainText("Resposta simulada do Hermes.");
  await expect(page.getByText("Tentativa 1 de 4")).toBeVisible();
  const runUrl = page.url();
  expect(runUrl).not.toBe(taskUrl);

  await page.goto(taskUrl);
  await page.getByRole("button", { name: "Mais ações" }).click();
  await page.getByRole("menuitem", { name: "Editar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Editar tarefa" })).toBeVisible();
  await page.getByRole("textbox", { name: "Título" }).fill(renamed);
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: renamed })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: renamed })).toBeVisible();

  await page.getByRole("button", { name: "Mais ações" }).click();
  await page.getByRole("menuitem", { name: "Excluir" }).click();
  await page.getByRole("alertdialog", { name: "Excluir tarefa agendada" }).getByRole("button", { name: "Excluir" }).click();
  await expect(page).toHaveURL(listUrl);

  // A tarefa e a execução saíram juntas.
  await page.goto(runUrl);
  await expect(page.getByText("Tarefa não encontrada.")).toBeVisible();
  await page.goto(taskUrl);
  await expect(page.getByText("Tarefa não encontrada.")).toBeVisible();
});
