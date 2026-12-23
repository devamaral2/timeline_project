/**
 * O pedido que manda criar ou mudar um TIPO de artefato da pessoa (ADR 0074), pelo texto. A roteadora se engana quando ele ja
 * traz os dados do primeiro registro ("cria um modelo para minhas leituras. hoje: Duna, 40 paginas") e responde `registro`; o
 * agente de escrita nao cria tipo e gravaria uma nota no lugar. So conta o que o pedido manda no comeco: "cria uma tarefa de
 * revisar o modelo de contrato" nao e um. Errar para ca custa so tempo, porque o agente geral tambem registra.
 */
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

const POLITE = "(?:(?:por favor|oi|ola|entao|agora|eu|voce pode|voce consegue|pode|consegue|me|gostaria de)[ ,]+)*";
const CREATE = "(?:cri(?:a|e|ar)|mont(?:a|e|ar)|fa(?:z|ca|zer)|ger(?:a|e|ar)|desenh(?:a|e|ar)|invent(?:a|e|ar)|quero|queria|preciso de)";
const CHANGE = "(?:poe|ponha|coloca|coloque|tira|tire|muda|mude|mudar|troca|troque|trocar|ajusta|ajuste|ajustar|apaga|apague|apagar|remove|remova)";
const TYPE = "(?:modelo|tipo|design|layout)(?![a-z])(?! de ia(?![a-z]))";
const FILLER = "(?:(?:criar|um|uma|o|a|outro|novo|meu|esse|este|para mim|pra mim) )*";
const REQUEST = new RegExp(`^${POLITE}(?:${CREATE} ${FILLER}${TYPE}|${CHANGE} (?:[^.;:\\n]{1,60} (?:no|do|em) )?${FILLER}${TYPE} de )`);

export const asksForArtifactType = (message: string): boolean => REQUEST.test(fold(message).replace(/\s+/g, " "));
