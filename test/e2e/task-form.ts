import { expect, type Page } from "@playwright/test";
import { webUrl } from "./web-url";

// O projeto padrao de cada usuario (ADR 0022): o nome e sempre `diario`.
const DEFAULT_PROJECT = "diario";

/**
 * Cria pela tela de nova tarefa: preenche o titulo, deixa o status em "Em aberto" (para a tarefa cair na lista) e salva.
 * `newProject` abre a escolha de projeto e cria o projeto pelo modal antes de salvar.
 */
export async function createTaskThroughForm(page: Page, userId: string, title: string, newProject?: string) {
  await page.goto(webUrl(`/${userId}/tarefas/nova`));
  await page.getByRole("textbox", { name: "Título" }).fill(title);
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Em aberto" }).click();
  if (newProject) {
    await page.getByRole("button", { name: `Projeto: ${DEFAULT_PROJECT}. Trocar` }).click();
    const picker = page.getByRole("dialog", { name: "Projeto" });
    await picker.getByRole("searchbox", { name: "Buscar projeto" }).fill(newProject);
    await picker.getByRole("button", { name: `Criar “${newProject}”` }).click();
    await expect(picker).toBeHidden();
    await expect(page.getByRole("button", { name: `Projeto: ${newProject}. Trocar` })).toBeVisible();
  }
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("form", { name: "Campos da tarefa" })).toBeHidden();
}
