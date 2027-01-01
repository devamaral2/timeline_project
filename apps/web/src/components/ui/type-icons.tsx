import { createElement, type ReactNode } from "react";
import { createLucideIcon } from "lucide-react";

/**
 * Os desenhos próprios dos tipos: os de tarefa (refeição, sono, treino) e os de artefato que não têm tarefa de
 * mesmo nome (exercício, roteador, notícias, resumo de e-mail, transcrição, os arquivos do Hermes e os tipos que o
 * domínio ainda vai gravar). Saíram dos canvas "Ícones de artefatos" e "IM1 · Fio no matiz", na grade de 24 do lucide,
 * só a traço.
 * Cada desenho existe uma vez aqui e é usado de duas formas: como ícone solto, com as mesmas props dos ícones do
 * lucide (`PlateIcon`), e como traçados dentro de um `<svg>` de quem já tem o seu (`TypeIconPaths`, no
 * `task-kind-mark.tsx`). O app Android repete os mesmos traçados em `core/designsystem/BraidIcons.kt` e
 * `ui/documents/DocumentIcons.kt`.
 */
type IconNode = Parameters<typeof createLucideIcon>[1];

/** Refeição: o garfo, o prato e a faca. */
const plate: IconNode = [
  ["path", { d: "M2.5 4.5V8a1.5 1.5 0 0 0 3 0V4.5", key: "fork" }],
  ["path", { d: "M4 9.5v10", key: "fork-stem" }],
  ["circle", { cx: "12", cy: "12", r: "4", key: "plate" }],
  ["path", { d: "M21 19.5v-15c-1.5 1-2.25 3.2-2.25 5.5v3H21", key: "knife" }],
];

/** Sono: a lua crescente com uma estrela no vão. */
const moonStar: IconNode = [
  ["path", { d: "M20.5 13.5A8.5 8.5 0 1 1 10.5 3.5a7.1 7.1 0 0 0 10 10z", key: "moon" }],
  ["path", { d: "M18.5 2.5v5", key: "star-v" }],
  ["path", { d: "M16 5h5", key: "star-h" }],
];

/** Treino: a barra com duas anilhas de cada lado. */
const barbell: IconNode = [
  ["path", { d: "M6.5 6v12", key: "plate-l" }],
  ["path", { d: "M17.5 6v12", key: "plate-r" }],
  ["path", { d: "M3.5 9v6", key: "collar-l" }],
  ["path", { d: "M20.5 9v6", key: "collar-r" }],
  ["path", { d: "M6.5 12h11", key: "bar" }],
];

/** Exercício: a figura de braços abertos, no meio do movimento. */
const movement: IconNode = [
  ["circle", { cx: "12", cy: "4.5", r: "2", key: "head" }],
  ["path", { d: "M5.5 7.5l6.5 3 6.5-3", key: "arms" }],
  ["path", { d: "M12 10.5V15", key: "torso" }],
  ["path", { d: "M7.5 21l4.5-6 4.5 6", key: "legs" }],
];

/** Caminhada ou corrida: o trajeto entre a largada e a chegada. */
const route: IconNode = [
  ["circle", { cx: "6", cy: "19", r: "2", key: "start" }],
  ["circle", { cx: "18", cy: "5", r: "2", key: "end" }],
  ["path", { d: "M8 19h8.5a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7H16", key: "path" }],
];

/** Esteira: a lona vista de lado e o painel. */
const treadmill: IconNode = [
  ["path", { d: "M4 17h14.5a2 2 0 0 1 0 4H4", key: "belt" }],
  ["path", { d: "M16 17l3-12.5h-4", key: "console" }],
];

/** Treino livre: o coração com o pulso. */
const pulse: IconNode = [
  ["path", { d: "M12 20s-8-4.6-8-10.2A4.3 4.3 0 0 1 12 7.4a4.3 4.3 0 0 1 8 2.4C20 15.4 12 20 12 20z", key: "heart" }],
  ["path", { d: "M7.5 12.5h2.5l1.5-2.5 2 4 1.5-1.5h1.5", key: "beat" }],
];

/** Roteador: a bússola. */
const compass: IconNode = [
  ["circle", { cx: "12", cy: "12", r: "8.5", key: "rim" }],
  ["path", { d: "M15.75 8.25l-1.9 5.6-5.6 1.9 1.9-5.6z", key: "needle" }],
];

/** Notícias: o jornal dobrado, com as linhas do texto. */
const newspaper: IconNode = [
  ["path", { d: "M4 5.5h13v13a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2z", key: "page" }],
  ["path", { d: "M17 9.5h2.5a1.5 1.5 0 0 1 1.5 1.5v7.5a2 2 0 0 1-2 2", key: "fold" }],
  ["path", { d: "M7.5 9h6", key: "line-1" }],
  ["path", { d: "M7.5 12.5h6", key: "line-2" }],
  ["path", { d: "M7.5 16h3.5", key: "line-3" }],
];

/** Resumo de e-mail: a carta fechada. */
const letter: IconNode = [
  ["path", { d: "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", key: "envelope" }],
  ["path", { d: "M3.5 7.5l8.5 6 8.5-6", key: "flap" }],
];

/** WhatsApp: o balão de conversa. */
const chat: IconNode = [
  ["path", { d: "M7.9 20A9 9 0 1 0 4 16.1L2 22Z", key: "bubble" }],
];

/** Transcrição: a tela do vídeo com o botão de tocar. */
const transcript: IconNode = [
  ["rect", { x: "2.5", y: "5.5", width: "19", height: "13", rx: "4", key: "screen" }],
  ["path", { d: "M10 9.2v5.6l4.8-2.8z", key: "play" }],
];

/** Skill: a chave de boca. */
const wrench: IconNode = [
  ["path", { d: "M14.5 3.5a5 5 0 0 0-4.7 6.7L3.6 16.4a2.2 2.2 0 0 0 3.1 3.1l6.2-6.2A5 5 0 0 0 19.8 8l-3 3-3.3-.5-.5-3.3 3-3a5 5 0 0 0-1.5-.7z", key: "wrench" }],
];

/** Servidor MCP: a marca do protocolo, cheia em vez de a traço. */
const mcp: IconNode = [
  ["path", { d: "M13.85 0a4.16 4.16 0 0 0-2.95 1.217L1.456 10.66a.835.835 0 0 0 0 1.18.835.835 0 0 0 1.18 0l9.442-9.442a2.49 2.49 0 0 1 3.541 0 2.49 2.49 0 0 1 0 3.541L8.59 12.97l-.1.1a.835.835 0 0 0 0 1.18.835.835 0 0 0 1.18 0l.1-.098 7.03-7.034a2.49 2.49 0 0 1 3.542 0l.049.05a2.49 2.49 0 0 1 0 3.54l-8.54 8.54a1.96 1.96 0 0 0 0 2.755l1.753 1.753a.835.835 0 0 0 1.18 0 .835.835 0 0 0 0-1.18l-1.753-1.753a.266.266 0 0 1 0-.394l8.54-8.54a4.185 4.185 0 0 0 0-5.9l-.05-.05a4.16 4.16 0 0 0-2.95-1.218c-.2 0-.401.02-.6.048a4.17 4.17 0 0 0-1.17-3.552A4.16 4.16 0 0 0 13.85 0m0 3.333a.84.84 0 0 0-.59.245L6.275 10.56a4.186 4.186 0 0 0 0 5.902 4.186 4.186 0 0 0 5.902 0L19.16 9.48a.835.835 0 0 0 0-1.18.835.835 0 0 0-1.18 0l-6.985 6.984a2.49 2.49 0 0 1-3.54 0 2.49 2.49 0 0 1 0-3.54l6.983-6.985a.835.835 0 0 0 0-1.18.84.84 0 0 0-.59-.245", fill: "currentColor", stroke: "none", key: "mark" }],
];

/** Agente: a cabeça do robô, com a antena e os olhos. */
const robot: IconNode = [
  ["rect", { x: "4", y: "8", width: "16", height: "11.5", rx: "3", key: "head" }],
  ["path", { d: "M12 8V4.5", key: "antenna" }],
  ["path", { d: "M9.2 13.5h.01", key: "eye-l" }],
  ["path", { d: "M14.8 13.5h.01", key: "eye-r" }],
];

/** Imagem (previsto): a foto com o morro e o sol. */
const picture: IconNode = [
  ["rect", { x: "3", y: "4.5", width: "18", height: "15", rx: "3", key: "frame" }],
  ["path", { d: "M3.5 17l5-5 4 4 2.5-2.5 5.5 5", key: "hills" }],
  ["circle", { cx: "15.5", cy: "9", r: "1.6", key: "sun" }],
];

/** Vídeo (previsto): a filmadora. */
const camera: IconNode = [
  ["rect", { x: "3", y: "6", width: "12.5", height: "12", rx: "2.5", key: "body" }],
  ["path", { d: "M15.5 10.5 21 7.5v9l-5.5-3", key: "lens" }],
];

/** Áudio (previsto): a onda do som. */
const soundWave: IconNode = [
  ["path", { d: "M4 10v4", key: "bar-1" }],
  ["path", { d: "M8 6.5v11", key: "bar-2" }],
  ["path", { d: "M12 3.5v17", key: "bar-3" }],
  ["path", { d: "M16 6.5v11", key: "bar-4" }],
  ["path", { d: "M20 10v4", key: "bar-5" }],
];

/** PDF (previsto): a folha com o canto dobrado e duas linhas. */
const pdf: IconNode = [
  ["path", { d: "M6 3h8l5 5v13H6z", key: "page" }],
  ["path", { d: "M14 3v5h5", key: "fold" }],
  ["path", { d: "M9 14.5h6", key: "line-1" }],
  ["path", { d: "M9 17.5h4", key: "line-2" }],
];

/** Página salva (previsto): o globo. */
const globe: IconNode = [
  ["circle", { cx: "12", cy: "12", r: "9", key: "rim" }],
  ["path", { d: "M3 12h18", key: "equator" }],
  ["path", { d: "M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z", key: "meridian" }],
];

/** Código (previsto): os dois sinais. */
const chevrons: IconNode = [
  ["path", { d: "m8.5 7-5 5 5 5", key: "open" }],
  ["path", { d: "m15.5 7 5 5-5 5", key: "close" }],
];

export const typeIconNodes = { plate, moonStar, barbell, movement, compass, newspaper, letter, chat, route, treadmill, pulse, transcript, wrench, robot, picture, camera, soundWave, pdf, globe, chevrons } as const;

/** Os traçados de um desenho, para dentro de um `<svg>` que já define grade e traço. */
export function TypeIconPaths({ node }: { node: IconNode }): ReactNode {
  return node.map(([tag, attrs]) => createElement(tag, attrs));
}

export const PlateIcon = createLucideIcon("plate", plate);
export const MoonStarIcon = createLucideIcon("moon-star", moonStar);
export const BarbellIcon = createLucideIcon("barbell", barbell);
export const MovementIcon = createLucideIcon("movement", movement);
export const CompassIcon = createLucideIcon("compass", compass);
export const NewspaperIcon = createLucideIcon("newspaper", newspaper);
export const LetterIcon = createLucideIcon("letter", letter);
/** Resumo de WhatsApp: o balão de conversa. */
export const ChatIcon = createLucideIcon("chat", chat);
export const RouteIcon = createLucideIcon("workout-route", route);
export const TreadmillIcon = createLucideIcon("treadmill", treadmill);
export const PulseIcon = createLucideIcon("heart-pulse-workout", pulse);
export const TranscriptIcon = createLucideIcon("transcript", transcript);
export const SkillIcon = createLucideIcon("skill-wrench", wrench);
export const McpIcon = createLucideIcon("mcp-mark", mcp);
export const AgentIcon = createLucideIcon("agent-head", robot);
export const PictureIcon = createLucideIcon("artifact-image", picture);
export const CameraIcon = createLucideIcon("artifact-video", camera);
export const SoundWaveIcon = createLucideIcon("artifact-audio", soundWave);
export const PdfIcon = createLucideIcon("artifact-pdf", pdf);
export const WebClipIcon = createLucideIcon("artifact-web-clip", globe);
export const CodeIcon = createLucideIcon("artifact-code", chevrons);
