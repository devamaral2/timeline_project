import { listProjects, suggestTags } from "../api";
import type { Captured } from "../capture";
import { type Draft, type DraftTask, defaultTaskName, draftOf, withTags } from "../draft";
import { readDraft, writeDraft } from "../drafts";
import { SAVE_PORT, type SaveReply, type SaveRequest } from "../port";
import { hostPermissionOf, readSettings } from "../settings";
import type { Toast } from "../toast";

/**
 * A aba da extensão: lê a página da guia, mostra o que vai ser guardado e deixa a pessoa mudar. Quem guarda é o service
 * worker; o que foi escrito fica num rascunho, porque o Chrome fecha a aba assim que a pessoa clica fora dela.
 */

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = byId<HTMLFormElement>("form");
const title = byId<HTMLTextAreaElement>("title");
const author = byId<HTMLInputElement>("author");
const published = byId<HTMLInputElement>("published");
const summary = byId<HTMLTextAreaElement>("summary");
const tags = byId("tags");
const tagInput = byId<HTMLInputElement>("tag-input");
const suggestions = byId("suggestions");
const taskOn = byId<HTMLInputElement>("task-on");
const taskFields = byId("task-fields");
const taskName = byId<HTMLInputElement>("task-name");
const taskStart = byId<HTMLInputElement>("task-start");
const taskProject = byId<HTMLSelectElement>("task-project");
const status = byId("status");
const saveButton = byId<HTMLButtonElement>("save");

const SUGGESTIONS_MAX = 5;

const show = (view: "loading" | "notice" | "form") => {
  document.body.dataset.view = view;
};

function linkOf({ href, label }: NonNullable<Toast["link"]>): HTMLAnchorElement {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.textContent = label;
  return anchor;
}

/** A aba inteira vira um aviso: não há o que editar. */
function notice({ title: text, detail, link }: Pick<Toast, "title" | "detail" | "link">): void {
  const lines = [[text, "notice-title"], [detail, "quiet"]].filter(([line]) => line).map(([line = "", className = ""]) => {
    const paragraph = document.createElement("p");
    paragraph.className = className;
    paragraph.textContent = line;
    return paragraph;
  });
  show("notice");
  byId("notice").replaceChildren(...lines, ...(link ? [linkOf(link)] : []));
}

/** Lê a página da guia: injeta o leitor e pede o resultado. Falha nas páginas que o Chrome protege (`chrome://`, a loja, PDFs). */
async function capture(tabId: number): Promise<Captured> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["capture.js"] });
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func: () => globalThis.__candeiaCapture?.() });
  const content = injection?.result as Captured | undefined;
  if (!content) throw new Error("capture returned nothing");
  return content;
}

/** Os campos de texto crescem com o que têm dentro, até o teto do CSS. */
function grow(area: HTMLTextAreaElement): void {
  area.style.height = "auto";
  area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`;
}

function edit(tabId: number, baseUrl: string, initial: Draft): void {
  let draft = initial;
  /** O nome da tarefa acompanha o título até a pessoa escrever outro. */
  let taskNamed = Boolean(draft.task && draft.task.name !== defaultTaskName(draft));
  let projectsLoaded = false;

  function update(changes: Partial<Draft>): void {
    draft = { ...draft, ...changes };
    void writeDraft(tabId, draft);
  }

  function updateTask(changes: Partial<DraftTask>): void {
    if (!draft.task) return;
    // Outra tarefa pede outra chave: a API recusa a mesma chave com um conteúdo diferente.
    update({ id: crypto.randomUUID(), task: { ...draft.task, ...changes } });
  }

  function syncTaskName(): void {
    if (!draft.task || taskNamed) return;
    taskName.value = defaultTaskName(draft);
    updateTask({ name: taskName.value });
  }

  function renderTags(): void {
    for (const chip of tags.querySelectorAll(".tag")) chip.remove();
    for (const tag of draft.tags) {
      const chip = document.createElement("span");
      chip.className = "tag";
      const name = document.createElement("span");
      name.textContent = tag;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Tirar a tag ${tag}`);
      remove.addEventListener("click", () => {
        setTags(draft.tags.filter((other) => other !== tag));
        tagInput.focus();
      });
      chip.append(name, remove);
      tags.insertBefore(chip, tagInput);
    }
  }

  function setTags(next: string[]): void {
    update({ tags: next });
    renderTags();
    void renderSuggestions();
  }

  function clearTyped(): void {
    tagInput.value = "";
    update({ typedTag: "" });
  }

  function addTyped(): void {
    if (!tagInput.value.trim()) return;
    const next = withTags(draft.tags, tagInput.value);
    clearTyped();
    setTags(next);
  }

  let suggestionRun = 0;
  async function renderSuggestions(): Promise<void> {
    const run = ++suggestionRun;
    const query = tagInput.value.trim().replace(/^#+/, "").toLowerCase();
    // Sem sessão ou sem rede ficam só as tags digitadas: a falha aparece ao guardar.
    const found = await suggestTags(baseUrl, query).catch(() => []);
    if (run !== suggestionRun) return;
    const names = found.map(({ name }) => name).filter((name) => !draft.tags.includes(name)).slice(0, SUGGESTIONS_MAX);
    suggestions.replaceChildren(
      ...names.map((name) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = name;
        button.addEventListener("click", () => {
          clearTyped();
          setTags(withTags(draft.tags, name));
          tagInput.focus();
        });
        return button;
      }),
    );
    suggestions.hidden = names.length === 0;
  }

  async function loadProjects(): Promise<void> {
    if (projectsLoaded) return;
    projectsLoaded = true;
    const projects = await listProjects(baseUrl).catch(() => {
      projectsLoaded = false;
      return [];
    });
    if (projects.length === 0) return;
    taskProject.replaceChildren(...projects.map(({ id, name, personal }) => new Option(name, personal ? "" : id)));
    taskProject.value = draft.task?.projectId ?? "";
    // O projeto do rascunho pode ter sido apagado enquanto isso.
    if (taskProject.selectedIndex < 0) {
      taskProject.value = "";
      updateTask({ projectId: "" });
    }
  }

  function renderTask(): void {
    taskOn.checked = draft.task !== null;
    taskFields.hidden = draft.task === null;
    if (!draft.task) return;
    taskName.value = draft.task.name;
    taskStart.value = draft.task.startsAt;
    void loadProjects();
  }

  function renderSaveButton(): void {
    saveButton.textContent = draft.savedArtifactId ? "Criar a tarefa" : draft.saved ? "Atualizar" : draft.content.kind === "video" ? "Guardar e transcrever" : "Guardar";
  }

  /** O conteúdo já foi guardado e só falta a tarefa: mudar o resto aqui não chegaria ao Candeia. */
  function lockSaved(): void {
    for (const field of [title, author, published, summary, tagInput]) field.disabled = draft.savedArtifactId !== undefined;
    for (const button of tags.querySelectorAll("button")) button.disabled = draft.savedArtifactId !== undefined;
    taskOn.disabled = draft.savedArtifactId !== undefined;
    if (draft.savedArtifactId) suggestions.hidden = true;
  }

  function say(message: Toast | null, busy = false): void {
    status.dataset.tone = message?.tone ?? "busy";
    status.textContent = message ? [message.title, message.detail].filter(Boolean).join(". ") : busy ? "Guardando…" : "";
    if (message?.link) status.append(" ", linkOf(message.link));
  }

  async function save(): Promise<void> {
    addTyped();
    saveButton.disabled = true;
    say(null, true);
    await writeDraft(tabId, draft);
    const port = chrome.runtime.connect({ name: SAVE_PORT });
    port.onMessage.addListener((reply: SaveReply) => {
      port.disconnect();
      saveButton.disabled = false;
      if (!reply.draft) {
        notice(reply.message);
        return;
      }
      draft = reply.draft;
      say(reply.message);
      renderSaveButton();
      lockSaved();
    });
    // O service worker caiu antes de responder: o rascunho continua aqui.
    port.onDisconnect.addListener(() => {
      saveButton.disabled = false;
      say({ tone: "error", title: "Não deu para confirmar se foi guardado", detail: "Tente de novo." });
    });
    port.postMessage({ tabId, draft } satisfies SaveRequest);
  }

  title.value = draft.title;
  author.value = draft.author;
  published.value = draft.publishedOn;
  summary.value = draft.summary;
  tagInput.value = draft.typedTag ?? "";
  byId("kind").textContent = draft.content.kind === "video" ? "Vídeo" : draft.content.kind === "link" ? "Link" : "Página";
  byId("host").textContent = new URL(draft.content.url).hostname.replace(/^www\./, "");
  if (draft.content.kind === "video") title.placeholder = "O título do vídeo";
  const note = byId("note");
  note.hidden = draft.content.kind === "article";
  note.textContent = draft.content.kind === "video"
    ? "O texto entra quando o seu computador terminar a transcrição."
    : "Não há um texto principal nesta página: fica só o endereço.";

  title.addEventListener("input", () => {
    update({ title: title.value });
    grow(title);
    syncTaskName();
  });
  // O título é uma linha só; Enter guarda, como nos outros campos.
  title.addEventListener("keydown", (key) => {
    if (key.key !== "Enter" || key.isComposing) return;
    key.preventDefault();
    form.requestSubmit();
  });
  author.addEventListener("input", () => update({ author: author.value }));
  published.addEventListener("input", () => update({ publishedOn: published.value }));
  summary.addEventListener("input", () => {
    update({ summary: summary.value });
    grow(summary);
  });
  summary.addEventListener("keydown", (key) => {
    if (key.key === "Enter" && (key.ctrlKey || key.metaKey)) form.requestSubmit();
  });
  tagInput.addEventListener("input", () => {
    update({ typedTag: tagInput.value });
    if (tagInput.value.includes(",")) addTyped();
    else void renderSuggestions();
  });
  tagInput.addEventListener("keydown", (key) => {
    if (key.isComposing) return;
    if (key.key === "Enter" && tagInput.value.trim()) {
      key.preventDefault();
      addTyped();
    } else if (key.key === "Backspace" && !tagInput.value && draft.tags.length > 0) {
      setTags(draft.tags.slice(0, -1));
    }
  });
  taskOn.addEventListener("change", () => {
    taskNamed = false;
    update({ task: taskOn.checked ? { name: defaultTaskName(draft), startsAt: "", projectId: "" } : null });
    renderTask();
    if (taskOn.checked) {
      taskName.focus({ preventScroll: true });
      byId("task").scrollIntoView({ block: "end" });
    }
  });
  taskName.addEventListener("input", () => {
    taskNamed = true;
    updateTask({ name: taskName.value });
  });
  taskStart.addEventListener("input", () => updateTask({ startsAt: taskStart.value }));
  taskProject.addEventListener("change", () => updateTask({ projectId: taskProject.value }));
  form.addEventListener("submit", (submit) => {
    submit.preventDefault();
    if (!saveButton.disabled) void save();
  });

  renderTags();
  renderTask();
  renderSaveButton();
  show("form");
  grow(title);
  grow(summary);
  lockSaved();
  if (!draft.savedArtifactId) void renderSuggestions();
  // Abrir e apertar Enter guarda como está.
  saveButton.focus({ preventScroll: true });
}

async function start(): Promise<void> {
  const { baseUrl } = await readSettings();
  if (!baseUrl || !(await chrome.permissions.contains({ origins: [hostPermissionOf(baseUrl)] }))) {
    await chrome.runtime.openOptionsPage();
    window.close();
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const unreadable = {
    title: "Não consegui ler esta página",
    detail: "Se ela ainda estava carregando, clique no ícone de novo. Páginas do próprio Chrome, a loja de extensões e PDFs não podem ser lidos.",
  };
  if (tab?.id === undefined || !tab.url) return notice(unreadable);
  const draft = await readDraft(tab.id, tab.url);
  if (draft && !draft.saved) return edit(tab.id, baseUrl, draft);
  let content: Captured;
  try {
    content = await capture(tab.id);
  } catch {
    return notice(unreadable);
  }
  edit(tab.id, baseUrl, draft ? { ...draft, content } : draftOf(content, tab.url));
}

void start();
