import { expect, type Page } from "@playwright/test";
import { createTaskThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";
import { webUrl } from "./web-url";

const { test } = signedInTest(__filename);

const LOAD_FAILURE = "Não foi possível carregar as tarefas.";
const EMPTY_TITLE = "Nenhuma tarefa por aqui";

/** A leitura da lista passa pelo mesmo origin do web (`/api/tasks/tracked`); o `*` final cobre a query. */
const TRACKED_LIST = "**/api/tasks/tracked*";

function list(page: Page) {
  return page.getByRole("region", { name: "Lista de tarefas" });
}

test("an API failure on the task list shows the error with retry, never the empty state, and retrying brings the list back", async ({ page, owner }) => {
  const title = `Tarefa que sobrevive à falha ${Date.now()}`;
  await createTaskThroughApi(page, { name: title, status: "todo" });

  let failures = 0;
  await page.route(TRACKED_LIST, async (route) => {
    failures += 1;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "boom" }) });
  });

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  const alert = list(page).getByRole("alert");
  await expect(alert).toContainText(LOAD_FAILURE);
  await expect(alert.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
  expect(failures).toBeGreaterThan(0);
  // A falha não pode parecer "sem tarefas": nem o título do estado vazio, nem o convite a criar a primeira.
  await expect(page.getByRole("heading", { name: EMPTY_TITLE })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nova tarefa" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: title })).toHaveCount(0);

  // Tentar de novo com a API ainda fora continua mostrando o erro.
  const before = failures;
  await alert.getByRole("button", { name: "Tentar de novo" }).click();
  await expect.poll(() => failures).toBeGreaterThan(before);
  await expect(list(page).getByRole("alert")).toContainText(LOAD_FAILURE);

  // A API volta: ao tentar de novo a lista aparece e o erro some.
  await page.unroute(TRACKED_LIST);
  await list(page).getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await expect(page.getByText(LOAD_FAILURE)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: EMPTY_TITLE })).toHaveCount(0);
});

test("a user with no tasks sees the empty state with the invitation to create one, and no error", async ({ otherPage, other }) => {
  await otherPage.goto(webUrl(`/${other.id}/tarefas`));

  await expect(otherPage.getByRole("heading", { name: EMPTY_TITLE })).toBeVisible();
  await expect(otherPage.getByText("Crie a primeira tarefa para começar a organizar o seu dia.")).toBeVisible();
  await expect(otherPage.getByRole("button", { name: "Nova tarefa" })).toBeVisible();
  // Distinto do erro: nada de aviso nem de "Tentar de novo".
  await expect(otherPage.getByText(LOAD_FAILURE)).toHaveCount(0);
  await expect(otherPage.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
  await expect(otherPage.getByRole("heading", { level: 1, name: "Tarefas" })).toBeVisible();
});

test("a list with many tasks stays navigable: it scrolls and the last task is reachable", async ({ page, owner }) => {
  const stamp = Date.now();
  const total = 60;
  const names = Array.from({ length: total }, (_, index) => `Tarefa em massa ${String(index + 1).padStart(2, "0")} ${stamp}`);

  // Criação em lotes de 10, para não derrubar a API com 60 pedidos de uma vez.
  for (let start = 0; start < total; start += 10) {
    await Promise.all(names.slice(start, start + 10).map((name) => createTaskThroughApi(page, { name, status: "todo" })));
  }

  await page.goto(webUrl(`/${owner.id}/tarefas`));
  const rows = list(page).getByRole("link", { name: new RegExp(`Tarefa em massa \\d+ ${stamp}`) });
  await expect(rows).toHaveCount(total);
  // O dono pode ter outras tarefas de cenários anteriores: a aba Em aberto conta pelo menos as 60.
  const openTab = page.getByRole("tab", { name: /^Em aberto, \d+$/ });
  await expect(openTab).toHaveAttribute("aria-selected", "true");
  // A contagem que a aba mostra (o nome "Em aberto, N" ja foi conferido pelo papel acima).
  expect(Number((await openTab.innerText()).match(/\d+/)?.[0])).toBeGreaterThanOrEqual(total);

  // A última linha, na ordem em que a tela a mostra, começa fora da janela; o primeiro continua à vista.
  const lastName = (await rows.last().getAttribute("aria-label")) ?? (await rows.last().innerText());
  const last = rows.last();
  await expect(rows.first()).toBeInViewport();
  await expect(last).not.toBeInViewport();
  expect(names.some((name) => lastName.includes(name))).toBe(true);

  // Rolar com a roda do mouse (o gesto real) leva até o fim da lista.
  const box = (await list(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, 200);
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 1500);
      return last.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= window.innerHeight;
      });
    })
    .toBe(true);
  await expect(last).toBeInViewport();
  // Rolou de verdade: o primeiro saiu da janela.
  await expect(rows.first()).not.toBeInViewport();
});
