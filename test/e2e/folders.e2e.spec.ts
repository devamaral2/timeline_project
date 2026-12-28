import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { MachineFolderAnswer, MachineOrder } from "@repo/contracts";
import { signedInTest } from "./signed-in-test";
import { fromApp, webUrl } from "./web-url";

/**
 * Configurações > Abrir pasta (ADR 0098), de ponta a ponta: a tela, o gateway, a API e o long poll das ordens. O app do computador é
 * de mentira: relata a máquina e responde aos pedidos como o `candeia` faz, sobre um disco em memória.
 */
const { test } = signedInTest(__filename);

type Folders = Record<string, { repository?: boolean }>;

async function fakeComputer(page: Page, disk: Folders) {
  const id = randomUUID();
  const path = webUrl(`/api/ai/machines/${id}`);
  const links = new Map<string, string>(); // projeto -> pasta
  const report = await page.request.put(path, {
    headers: fromApp(),
    data: { name: "mesa-linux", os: "linux", appVersion: "0.4.2", programs: [], models: [], handledRequestId: 0 },
  });
  expect(report.status(), await report.text()).toBe(200);

  const projectAt = (folder: string) => [...links].find(([, linked]) => linked === folder)?.[0] ?? null;
  const answerTo = (order: MachineOrder): MachineFolderAnswer | undefined => {
    if (order.kind === "folders") {
      const prefix = order.path ? `${order.path}/` : "";
      if (order.path && !disk[order.path]) return { result: "refused", reason: "folder_not_found" };
      const inside = Object.keys(disk).filter((entry) => entry.startsWith(prefix) && !entry.slice(prefix.length).includes("/"));
      return {
        result: "folders", repository: disk[order.path]?.repository ?? false, projectId: projectAt(order.path), truncated: false,
        folders: inside.map((entry) => ({ name: entry.slice(prefix.length), repository: disk[entry]?.repository ?? false, projectId: projectAt(entry) })),
      };
    }
    if (order.kind !== "link_folder") return undefined;
    const current = links.get(order.projectId);
    if (current !== undefined && current !== order.path && !order.replace) return { result: "refused", reason: "project_has_folder" };
    links.set(order.projectId, order.path);
    return { result: "linked" };
  };

  let on = true;
  const loop = (async () => {
    while (on) {
      try {
        const stream = await (await page.request.get(`${path}/orders`, { timeout: 40_000 })).text();
        for (const line of stream.split("\n").filter((entry) => entry.startsWith("data:"))) {
          const order = JSON.parse(line.slice(5)) as MachineOrder;
          const answer = answerTo(order);
          if (answer) await page.request.post(`${path}/folders/${order.id}/answer`, { headers: fromApp(), data: answer });
        }
      } catch (error) {
        if (on) throw error;
      }
    }
  })();
  // O teste pode acabar com um poll aberto: o fim da página o derruba, e isso não é falha.
  loop.catch(() => undefined);
  return { links, stop: () => { on = false; } };
}

test("escolhe uma pasta do computador, abre como projeto e troca a pasta de um projeto que já tinha outra @mobile", async ({ page, owner }) => {
  const computer = await fakeComputer(page, {
    Documentos: {}, projetos: {}, "projetos/braid": { repository: true }, "projetos/braid-novo": {},
  });

  await page.goto(webUrl(`/${owner.id}/pastas`));
  await expect(page.getByRole("button", { name: /mesa-linux/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Entrar em projetos" }).click();
  await page.getByRole("button", { name: "Entrar em braid, Repositório git" }).click();
  await expect(page.getByLabel("Nome do projeto")).toHaveValue("braid");
  await page.getByRole("button", { name: "Abrir como projeto" }).click();
  await expect(page.getByText("braid está ligado a esta pasta no mesa-linux.")).toBeVisible();
  expect([...computer.links.values()]).toEqual(["projetos/braid"]);

  // O mesmo projeto em outra pasta só muda com o sim da pessoa.
  await page.getByRole("navigation", { name: "Caminho" }).getByRole("button", { name: "projetos" }).click();
  await expect(page.getByRole("button", { name: "Entrar em braid, Repositório git · Projeto braid" })).toBeVisible();
  await page.getByRole("button", { name: "Entrar em braid-novo" }).click();
  await page.getByLabel("Nome do projeto").fill("Braid");
  await page.getByRole("button", { name: "Abrir como projeto" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Trocar a pasta" }).click();
  await expect(page.getByText("braid está ligado a esta pasta no mesa-linux.")).toBeVisible();
  expect([...computer.links.values()]).toEqual(["projetos/braid-novo"]);
  await page.screenshot({ path: test.info().outputPath("pasta-aberta.png"), fullPage: true });

  await page.getByRole("link", { name: "Ver o projeto" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "braid" })).toBeVisible();
  await page.getByRole("link", { name: "Voltar para Abrir pasta" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Abrir pasta" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Entrar em projetos" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("pasta-pessoal.png"), fullPage: true });
  computer.stop();
});
