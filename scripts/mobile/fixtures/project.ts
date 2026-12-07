/** O projeto de todo cartão e pedido dos fixtures: o `diario`, o padrão de quem não escolheu nenhum. */
export const PERSONAL_PROJECT = { id: "project-personal", name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null } as const;

/** Um projeto que não é o `diario`: a marca dele tem cor, e o cartão, o detalhe e o pedido o trazem pelo nome. */
export const TIMELINE_PROJECT = { id: "project-timeline", name: "timeline_project", personal: false, glyph: "sun", glyphChosen: false, hue: 227 } as const;

/** Outro projeto, de uma palavra só: as iniciais saem dos dois primeiros caracteres. */
export const AGENT_SKILLS_PROJECT = { id: "project-skills", name: "agent-skills", personal: false, glyph: "cluster", glyphChosen: false, hue: 338 } as const;

/** Um nome com acento: a busca do seletor acha "Açaí" digitando "acai". */
export const ACAI_PROJECT = { id: "project-acai", name: "Açaí", personal: false, glyph: "diamond", glyphChosen: false, hue: 210 } as const;
