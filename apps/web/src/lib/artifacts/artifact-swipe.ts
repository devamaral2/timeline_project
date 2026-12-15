import type { ArtifactDto } from "@repo/contracts";

/**
 * O gesto de uma linha de Artefatos (ADR 0048): deslizar para a direita guarda o artefato em Salvos; no artefato que ja esta
 * salvo o mesmo gesto o tira de la. Nao ha acao para a esquerda e nada apaga: excluir
 * so existe no detalhe. Funcoes puras: o `SwipeRow` desenha e a tela grava.
 */
export interface ArtifactSwipeAction {
  kind: "save" | "unsave";
  label: string;
  /** O que o artefato passa a ser: salvo (`true`) ou fora de Salvos (`false`). */
  bookmarked: boolean;
  /** A linha fica onde esta depois da acao, em vez de fechar a altura e sair (o artefato continua no painel do tipo). */
  returns?: boolean;
}

export interface ArtifactSwipe {
  toRight: ArtifactSwipeAction;
  toLeft: null;
  toRightSecond: null;
}

const SAVE = { kind: "save", label: "Salvar", bookmarked: true } as const satisfies ArtifactSwipeAction;
const UNSAVE = { kind: "unsave", label: "Tirar de Salvos", bookmarked: false } as const satisfies ArtifactSwipeAction;

export function artifactSwipe(artifact: Pick<ArtifactDto, "bookmarkedAt">): ArtifactSwipe {
  // A lista e uma so: salvo ou nao, o artefato continua nela, e a linha so troca a marca e volta ao lugar.
  return { toRight: { ...(artifact.bookmarkedAt ? UNSAVE : SAVE), returns: true }, toLeft: null, toRightSecond: null };
}

/** O artefato como a lista o mostra logo depois do gesto, antes de a gravacao voltar. */
export function afterBookmark<T extends ArtifactDto>(artifact: T, bookmarked: boolean, now: Date): T {
  const next = { ...artifact };
  if (bookmarked) next.bookmarkedAt = artifact.bookmarkedAt ?? now.toISOString();
  else delete next.bookmarkedAt;
  return next;
}

/** O artefato com a marca de Salvos em `at` (ou sem ela), o resto como está: o que vale depois que o servidor respondeu. */
export function withBookmark<T extends ArtifactDto>(artifact: T, at: string | undefined): T {
  const { bookmarkedAt: _mark, ...rest } = artifact;
  return (at ? { ...rest, bookmarkedAt: at } : rest) as T;
}
