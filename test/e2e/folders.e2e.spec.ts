import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { MachineFolderAnswer, MachineOrder } from "@repo/contracts";
import { signedInTest } from "./signed-in-test";
import { fromApp, webUrl } from "./web-url";

/**
 * Configurações > Projetos (ADR 0103) com a pasta de um computador (ADR 0102), de ponta a ponta: a tela, o gateway, a API e o long poll das ordens. O app do computador é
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

test("cria um projeto com a pasta de um computador e troca a pasta nos detalhes @mobile", async ({ page, owner }) => {
  const computer = await fakeComputer(page, {
    Documentos: {}, projetos: {}, "projetos/braid": { repository: true }, "projetos/braid-novo": {},
  });

  await page.goto(webUrl(`/${owner.id}/projetos`));
  await page.getByRole("link", { name: "Novo projeto" }).click();
  await page.getByLabel("Descrição").fill("O app.");
  await page.getByRole("radio", { name: "Pasta do computador" }).check();
  await expect(page.getByRole("button", { name: /mesa-linux/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Entrar em projetos" }).click();
  await page.getByRole("button", { name: "Entrar em braid, Repositório git" }).click();
  await page.getByRole("button", { name: "Usar esta pasta" }).click();
  await expect(page.getByLabel("Nome", { exact: true })).toHaveValue("braid");
  await page.getByRole("button", { name: "Criar projeto" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "braid" })).toBeVisible();
  const code = page.getByRole("region", { name: "Código" });
  await expect(code.getByText("Pasta no mesa-linux")).toBeVisible();
  expect([...computer.links.values()]).toEqual(["projetos/braid"]);

  // Outra pasta para o mesmo projeto só com o sim da pessoa.
  await code.getByRole("button", { name: "Trocar a pasta" }).click();
  await page.getByRole("button", { name: "Entrar em projetos" }).click();
  await expect(page.getByRole("button", { name: "Entrar em braid, Repositório git · Projeto braid" })).toBeVisible();
  await page.getByRole("button", { name: "Entrar em braid-novo" }).click();
  await page.getByRole("button", { name: "Usar esta pasta" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Trocar a pasta" }).click();
  await expect(page.getByText("A pasta foi ligada no mesa-linux.")).toBeVisible();
  expect([...computer.links.values()]).toEqual(["projetos/braid-novo"]);

  await page.getByRole("link", { name: "Voltar para Projetos" }).click();
  await expect(page.getByRole("region", { name: "Seus projetos" }).getByRole("link", { name: /braid/ })).toContainText("O app.Pasta no mesa-linux");
  computer.stop();
});

test("a pasta que já é de um projeto serve a outro, na criação e nos detalhes @mobile", async ({ page, owner }) => {
  const computer = await fakeComputer(page, { projetos: {}, "projetos/braid": { repository: true } });
  const shared = "Esta pasta já é a do projeto primeiro. Dá para usá-la neste também.";

  for (const name of ["primeiro", "segundo"]) {
    await page.goto(webUrl(`/${owner.id}/projetos/novo`));
    await page.getByLabel("Nome", { exact: true }).fill(name);
    await page.getByRole("radio", { name: "Pasta do computador" }).check();
    await page.getByRole("button", { name: "Entrar em projetos" }).click();
    await page.getByRole("button", { name: /^Entrar em braid,/ }).click();
    await expect(page.getByRole("button", { name: "Usar esta pasta" })).toBeVisible();
    if (name === "segundo") await expect(page.getByText(shared)).toBeVisible();
    // Entrar na pasta já a escolhe: cria sem o "Usar esta pasta".
    await page.getByRole("button", { name: "Criar projeto" }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page.getByRole("region", { name: "Código" }).getByText("Pasta no mesa-linux")).toBeVisible();
  }

  await page.goto(webUrl(`/${owner.id}/projetos/novo`));
  await page.getByLabel("Nome", { exact: true }).fill("terceiro");
  await page.getByRole("radio", { name: "Sem código" }).check();
  await page.getByRole("button", { name: "Criar projeto" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "terceiro" })).toBeVisible();
  await page.getByRole("button", { name: "Escolher uma pasta" }).click();
  await page.getByRole("button", { name: "Entrar em projetos" }).click();
  await page.getByRole("button", { name: /^Entrar em braid,/ }).click();
  await expect(page.getByText(shared)).toBeVisible();
  await page.getByRole("button", { name: "Usar esta pasta" }).click();
  await expect(page.getByText("A pasta foi ligada no mesa-linux.")).toBeVisible();
  expect([...computer.links.values()]).toEqual(["projetos/braid", "projetos/braid", "projetos/braid"]);
  computer.stop();
});

test("cria um projeto com o repositório do GitHub, sem liberar nada ao agente @mobile", async ({ page, owner }) => {
  await page.goto(webUrl(`/${owner.id}/projetos/novo`));
  await page.getByLabel("Nome", { exact: true }).fill("Site");
  await page.getByLabel("Repositório do GitHub").fill("https://github.com/Ana/Site.git");
  await page.getByRole("button", { name: "Criar projeto" }).click();

  const code = page.getByRole("region", { name: "Código" });
  await expect(code.getByRole("link", { name: "Abrir ana/site no GitHub" })).toBeVisible();
  await expect(code.getByRole("switch", { name: "O agente trabalha sozinho neste repositório" })).not.toBeChecked();
  const { repositories } = await (await page.request.get(webUrl("/api/ai/repositories"))).json() as { repositories: unknown[] };
  expect(repositories).toEqual([]);

  await code.getByRole("button", { name: "Tirar repositório" }).click();
  await expect(code.getByText("Nenhum repositório do GitHub.")).toBeVisible();
});
