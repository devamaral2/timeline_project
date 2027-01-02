import { currentUser } from "./api";
import { type Draft, afterSaving } from "./draft";
import { dropDraft, writeDraft } from "./drafts";
import { failureToast, savedToast } from "./messages";
import { SAVE_PORT, type SaveReply, type SaveRequest } from "./port";
import { saveDraft } from "./save";
import { readSettings } from "./settings";
import { showToast, type Toast } from "./toast";

/**
 * O service worker da extensão. O clique no ícone (ou o atalho) abre a aba (`popup/`), que lê a página e mostra o que vai
 * ser guardado; quem guarda é este worker, porque a aba some assim que a pessoa clica fora dela.
 *
 * A extensão só enxerga a guia em que a pessoa clicou (`activeTab`): não lê histórico nem outras guias, e não roda em
 * página nenhuma sem o clique.
 */

const USER_KEY = "userId";

/** O emblema do ícone: a resposta que aparece mesmo quando o aviso não cabe na página. */
const BADGES = {
  busy: { text: "…", color: "#586a70" },
  ok: { text: "✓", color: "#2e8a7a" },
  error: { text: "!", color: "#aa474f" },
} as const;

/** O emblema vale só para a guia e some sozinho quando ela vai para outra página. */
async function setBadge(tabId: number, state: keyof typeof BADGES, title: string): Promise<void> {
  const badge = BADGES[state];
  await Promise.all([
    chrome.action.setBadgeText({ tabId, text: badge.text }),
    chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color }),
    chrome.action.setTitle({ tabId, title }),
  ]).catch(() => undefined); // A guia pode ter fechado no meio do caminho.
}

async function toast(tabId: number, message: Toast): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, func: showToast, args: [message] }).catch(() => undefined);
}

/** O começo do endereço das telas da pessoa no app, que leva o id de quem está com a sessão aberta. */
async function userUrl(baseUrl: string): Promise<string | undefined> {
  try {
    const cached = (await chrome.storage.session.get(USER_KEY))[USER_KEY] as { baseUrl: string; userId: string } | undefined;
    let userId = cached?.baseUrl === baseUrl ? cached.userId : undefined;
    if (!userId) {
      userId = (await currentUser(baseUrl))?.userId;
      if (userId) await chrome.storage.session.set({ [USER_KEY]: { baseUrl, userId } });
    }
    return userId ? `${baseUrl}/${encodeURIComponent(userId)}` : undefined;
  } catch {
    // O link e um atalho: sem ele o aviso ainda diz que a pagina foi guardada.
    return undefined;
  }
}

/** Guarda o que veio da aba e devolve o aviso. O rascunho fica: com o que falta, ou com o que a pessoa escreveu, para guardar de novo. */
async function save({ tabId, draft }: SaveRequest): Promise<SaveReply> {
  const { baseUrl } = await readSettings();
  await setBadge(tabId, "busy", draft.content.kind === "video" ? "Pedindo a transcrição…" : "Guardando na Leitura diária…");
  try {
    const saved = await saveDraft(baseUrl, draft);
    const home = await userUrl(baseUrl);
    const message = savedToast(draft, saved, (taskId) => home && `${home}/tarefas/${encodeURIComponent(taskId)}`);
    await setBadge(tabId, saved.taskError ? "error" : "ok", message.title);
    if (!saved.taskError) {
      await writeDraft(tabId, afterSaving(draft, saved.artifactId));
      return { message };
    }
    const pending: Draft = { ...draft, savedArtifactId: saved.artifactId };
    await writeDraft(tabId, pending);
    return { message, draft: pending };
  } catch (error) {
    const message = failureToast(error, baseUrl, draft.content.kind);
    await setBadge(tabId, "error", message.title);
    return { message, draft };
  }
}

/**
 * Um pedido de cada vez: duas páginas guardadas em seguida chegam à API em
 * ordem, e a segunda já encontra a tarefa do dia que a primeira criou.
 */
let queue: Promise<void> = Promise.resolve();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== SAVE_PORT) return;
  let open = true;
  port.onDisconnect.addListener(() => {
    open = false;
  });
  port.onMessage.addListener((request: SaveRequest) => {
    queue = queue
      .then(async () => {
        const reply = await save(request);
        // A aba mostra a resposta; se a pessoa já a fechou, o aviso sai na própria página.
        if (open) port.postMessage(reply);
        else await toast(request.tabId, reply.message);
      })
      .catch(() => undefined);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => void dropDraft(tabId));

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === "install" && !(await readSettings()).baseUrl) await chrome.runtime.openOptionsPage();
});
