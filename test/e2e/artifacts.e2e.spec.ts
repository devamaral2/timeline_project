import { expect, type Page } from "@playwright/test";
import { readArtifactThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";
import { fromApp, webUrl } from "./web-url";

const { test } = signedInTest(__filename);

/** Abre o formulário de nova nota, escreve o nome e o conteúdo e salva; devolve o id do artefato criado (a rota abre a leitura dele). */
async function createNoteThroughForm(page: Page, userId: string, name: string, body: string): Promise<string> {
  await page.goto(webUrl(`/${userId}/notas/nova`));
  await page.getByRole("textbox", { name: "Nome do artefato" }).fill(name);
  await page.getByRole("textbox", { name: "Conteúdo da nota" }).fill(body);
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  return page.url().split("/").pop()!;
}

/** Abre a nota pela lista da tela Artefatos, como a pessoa faria. */
async function openNoteFromList(page: Page, userId: string, name: string) {
  await page.goto(webUrl(`/${userId}/notas`));
  await page.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

async function openEditForm(page: Page) {
  await page.getByRole("button", { name: "Mais ações" }).click();
  await page.getByRole("menuitem", { name: "Editar" }).click();
  await expect(page.getByRole("form", { name: "Campos do artefato" })).toBeVisible();
}

test("a note created on the form opens from the Artefatos list, can be edited and shows the updated text", async ({ page, owner }) => {
  const stamp = Date.now();
  const name = `Ideias para o quintal ${stamp}`;
  const firstText = `Plantar manjericão e alecrim perto da janela ${stamp}.`;
  const secondText = `Trocar o alecrim por hortelã e regar toda manhã ${stamp}.`;

  const artifactId = await createNoteThroughForm(page, owner.id, name, firstText);
  await expect(page.getByRole("article", { name: "Conteúdo da nota" })).toContainText(firstText);

  // A nota nasce na lista da tela Artefatos e abre dali.
  await openNoteFromList(page, owner.id, name);
  await expect(page.getByRole("article", { name: "Conteúdo da nota" })).toContainText(firstText);

  await openEditForm(page);
  await expect(page.getByRole("textbox", { name: "Conteúdo da nota" })).toHaveValue(firstText);
  await page.getByRole("textbox", { name: "Conteúdo da nota" }).fill(secondText);
  await page.getByRole("button", { name: "Salvar" }).click();

  // Voltou para a leitura com o texto novo, e o velho sumiu.
  await expect(page.getByRole("form", { name: "Campos do artefato" })).toBeHidden();
  const content = page.getByRole("article", { name: "Conteúdo da nota" });
  await expect(content).toContainText(secondText);
  await expect(content).not.toContainText(firstText);

  // O texto novo vem do servidor, não do estado da tela: recarregar e a API mostram o mesmo.
  await page.reload();
  await expect(page.getByRole("article", { name: "Conteúdo da nota" })).toContainText(secondText);
  expect((await readArtifactThroughApi(page, artifactId)).data.body).toBe(secondText);
});

// Acentos, cedilha, emojis, aspas curvas e retas, apóstrofo e símbolos que o markdown e o HTML tratam à parte.
const LONG_PARAGRAPH =
  "A ação de coração não é “fácil”: o João disse \"vamos já\" e a avó d'água respondeu — ‘também irei’ 🙂. " +
  "Conceição, açúcar, pão de queijo, maçã e ônibus; naïve café 🌱✨🚀; 5 < 7 & 9 > 3; preço R$ 1.234,56 (≈ 10% a menos).";

function longBody(stamp: number): string {
  const paragraphs = Array.from({ length: 24 }, (_, index) => `Parágrafo ${index + 1} (${stamp}). ${LONG_PARAGRAPH}`);
  return paragraphs.join("\n\n");
}

test("a long note with accents, cedilla, emojis and quotes comes back identical after saving and reopening", async ({ page, owner }) => {
  const stamp = Date.now();
  const name = `Diário de acentuação ${stamp}`;
  const body = longBody(stamp);
  expect(body.length).toBeGreaterThan(5000);

  const artifactId = await createNoteThroughForm(page, owner.id, name, body);

  // O que a API devolve ao usuário é exatamente o que foi digitado.
  const saved = await readArtifactThroughApi(page, artifactId);
  expect(saved.name).toBe(name);
  expect(saved.data.body).toBe(body);

  // Reaberta pela lista, a leitura traz o texto (primeiro e último parágrafo, com os caracteres especiais).
  await openNoteFromList(page, owner.id, name);
  const content = page.getByRole("article", { name: "Conteúdo da nota" });
  await expect(content).toContainText(`Parágrafo 1 (${stamp}). A ação de coração não é “fácil”`);
  await expect(content).toContainText(`Parágrafo 24 (${stamp}).`);
  await expect(content).toContainText("🌱✨🚀");
  await expect(content).toContainText("preço R$ 1.234,56 (≈ 10% a menos)");

  // A edição reabre o texto idêntico, caractere por caractere, e salvá-lo sem mudar nada não o altera.
  await openEditForm(page);
  await expect(page.getByRole("textbox", { name: "Conteúdo da nota" })).toHaveValue(body);
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("form", { name: "Campos do artefato" })).toBeHidden();
  expect((await readArtifactThroughApi(page, artifactId)).data.body).toBe(body);
});

test("another user can neither edit nor delete an artifact of the owner, and nothing changes", async ({ page, otherPage, owner, other }) => {
  const stamp = Date.now();
  const name = `Senhas do roteador ${stamp}`;
  const body = `Trocar a senha do roteador no sábado ${stamp}.`;
  const artifactId = await createNoteThroughForm(page, owner.id, name, body);
  const before = await readArtifactThroughApi(page, artifactId);

  // Pela API, com a sessão do outro usuário: o artefato do dono responde 404, como o que não existe, à leitura, à edição e à exclusão.
  const read = await otherPage.request.get(webUrl(`/api/artifacts/${artifactId}`));
  expect(read.status()).toBe(404);
  const edit = await otherPage.request.patch(webUrl(`/api/artifacts/${artifactId}`), {
    headers: fromApp(),
    data: { expectedRevision: before.revision, name: "Invadido", type: "text", data: { body: "Invadido pelo outro usuário." } },
  });
  expect(edit.status()).toBe(404);
  const remove = await otherPage.request.delete(webUrl(`/api/artifacts/${artifactId}`), { headers: fromApp() });
  expect(remove.status()).toBe(404);

  // Pela interface: a leitura e a edição, abertas pelo outro usuário, não mostram nada do artefato nem oferecem ação.
  await otherPage.goto(webUrl(`/${other.id}/notas/${artifactId}`));
  await expect(otherPage.getByText("Artefato não encontrado.")).toBeVisible();
  await expect(otherPage.getByRole("heading", { level: 1, name })).toHaveCount(0);
  await expect(otherPage.getByRole("button", { name: "Mais ações" })).toHaveCount(0);
  await expect(otherPage.getByText(body)).toHaveCount(0);
  await otherPage.goto(webUrl(`/${other.id}/notas/${artifactId}/editar`));
  await expect(otherPage.getByText("Não foi possível carregar o artefato. Tente novamente.")).toBeVisible();
  await expect(otherPage.getByRole("form", { name: "Campos do artefato" })).toHaveCount(0);
  await otherPage.goto(webUrl(`/${other.id}/notas`));
  await expect(otherPage.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(otherPage.getByRole("link", { name })).toHaveCount(0);

  // Do lado do dono nada mudou: a API devolve o mesmo artefato (mesma revisão) e a tela mostra o mesmo texto.
  const after = await readArtifactThroughApi(page, artifactId);
  expect(after).toMatchObject({ name, revision: before.revision, data: { body } });
  await openNoteFromList(page, owner.id, name);
  await expect(page.getByRole("article", { name: "Conteúdo da nota" })).toContainText(body);
});
