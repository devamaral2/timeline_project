/**
 * De onde os detalhes do projeto foram abertos: os detalhes de uma tarefa ou de um artefato, ou a tela "Abrir pasta" (ADR 0102), e é
 * para lá que o voltar leva; o caminho vai na consulta (`?de=`).
 */
export function projectDetailHref(userId: string, projectId: string, from: string): string {
  return `/${userId}/projetos/${projectId}?de=${encodeURIComponent(from)}`;
}

/**
 * O voltar dos detalhes do projeto. Só vale o detalhe de uma tarefa ou de um artefato do mesmo dono, ou a tela "Abrir pasta" dele: a
 * consulta é texto de fora e não leva a lugar nenhum além disso. Sem origem que sirva (endereço digitado), volta à lista de tarefas.
 */
export function projectBackLink(userId: string, from: string | undefined): { href: string; label: string } {
  const [empty, owner, section, id, ...rest] = (from ?? "").split("/");
  if (from === `/${userId}/pastas`) return { href: from, label: "Voltar para Abrir pasta" };
  if (empty === "" && owner === userId && id && /^[A-Za-z0-9_-]+$/.test(id) && rest.length === 0) {
    if (section === "tarefas") return { href: from as string, label: "Voltar para a tarefa" };
    if (section === "notas") return { href: from as string, label: "Voltar para o artefato" };
  }
  return { href: `/${userId}/tarefas`, label: "Voltar para Tarefas" };
}
