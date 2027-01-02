import { ApiError, SignedOutError } from "./api";
import type { Draft } from "./draft";
import type { Saved } from "./save";
import type { Toast } from "./toast";

/** O aviso do que foi guardado e onde. `linkOf` dá o endereço de uma tarefa no app, quando ele é conhecido. */
export function savedToast(draft: Draft, saved: Saved, linkOf: (taskId: string) => string | undefined): Toast {
  const taskId = saved.taskId ?? saved.reading?.taskId;
  const href = taskId && linkOf(taskId);
  const link = href ? { link: { href, label: saved.taskId ? "Abrir a tarefa" : "Abrir a Leitura diária" } } : {};
  if (saved.taskError) {
    return {
      tone: "error",
      title: "Guardado, mas a tarefa não foi criada",
      detail: "O artefato já está na Leitura diária. Tente de novo na extensão para criar só a tarefa.",
      ...link,
    };
  }
  const extras = [
    saved.taskId ? `Tarefa criada: ${draft.task?.name.trim() || "sem nome"}.` : undefined,
    saved.reading?.taskCreated ? "A Leitura diária de hoje foi criada agora." : undefined,
  ];
  const detailOf = (...lines: (string | undefined)[]) => {
    const detail = [...lines, ...extras].filter(Boolean).join(" ");
    return detail ? { detail } : {};
  };
  if (saved.edited) return { tone: "success", title: "Vídeo atualizado", ...detailOf("A transcrição não mudou."), ...link };
  if (!saved.reading) return { tone: "success", title: "Tarefa criada", detail: "Já com o que você guardou anexado.", ...link };
  if (draft.content.kind === "video") {
    return saved.reading.artifactCreated
      ? { tone: "success", title: "Vídeo na fila de transcrição", ...detailOf("O texto aparece no artefato quando o seu computador terminar."), ...link }
      : { tone: "success", title: "Este vídeo já está na fila", ...detailOf("O pedido que existia foi mantido, com o que você escreveu agora."), ...link };
  }
  // "Página" pede o feminino; "Link", o masculino.
  const isLink = draft.content.kind === "link";
  const title = `${isLink ? "Link" : "Página"} ${saved.reading.artifactCreated ? "guardad" : "atualizad"}${isLink ? "o" : "a"} na Leitura diária`;
  return { tone: "success", title, ...detailOf(isLink ? "Não havia um texto principal nesta página: ficou só o endereço." : undefined), ...link };
}

/** O aviso de uma falha, dizendo o que a pessoa pode fazer. */
export function failureToast(error: unknown, baseUrl: string, kind: Draft["content"]["kind"]): Toast {
  const video = kind === "video";
  if (error instanceof SignedOutError) {
    return {
      tone: "error",
      title: "Entre no Candeia para guardar",
      detail: "Sua sessão não está aberta neste navegador. Entre e tente de novo.",
      link: { href: baseUrl, label: "Abrir o Candeia" },
    };
  }
  if (error instanceof ApiError && error.status === 413 && !video) {
    return { tone: "error", title: "Página grande demais", detail: "O texto desta página passa do tamanho que o Candeia guarda." };
  }
  if (error instanceof ApiError && error.status === 403) {
    return { tone: "error", title: video ? "Sem permissão para pedir a transcrição" : "Sem permissão para guardar", detail: "Sua conta não pode criar tarefas no Candeia." };
  }
  if (error instanceof ApiError) {
    return { tone: "error", title: video ? "Não foi possível pedir a transcrição" : "Não foi possível guardar a página",
      detail: `O Candeia respondeu com o erro ${error.status}. Tente de novo.` };
  }
  return {
    tone: "error",
    title: "Não foi possível falar com o Candeia",
    detail: "Confira sua conexão e o endereço nas opções da extensão.",
  };
}
