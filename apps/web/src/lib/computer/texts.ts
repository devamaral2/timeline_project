/**
 * Os textos da tela do computador e da conversa sobre ele (ADR 0064 e 0065). Sem React nem CSS: o gerador de fixtures do
 * Android (`scripts/mobile/fixtures/computer.ts`) importa daqui, e o app diz o mesmo.
 */
export const COMPUTER_TEXTS = {
  title: "Computador",
  settingsHint: "A tela do computador do agente, ao vivo",
  eyebrow: "Agente",
  intro: "O computador onde o agente navega e trabalha quando você pede. Aqui você acompanha a tela dele e, quando precisar (um login, por exemplo), assume o controle.",
  connecting: "Conectando ao seu computador…",
  connected: "Ao vivo.",
  lost: "A conexão com o computador caiu. Tentando de novo…",
  offline: "Você está sem internet. A tela volta quando a conexão voltar.",
  starting: "Seu computador está ligando. A tela aparece em instantes.",
  unavailableUnreachable: "Não há computador disponível agora. O seu não respondeu: ele pode estar desligado. A página tenta de novo sozinha.",
  unavailableLocalMode: "Não há computador disponível: no modo local o computador não tem tela, o agente trabalha na máquina de quem roda o app.",
  unavailableNotConfigured: "Não há computador disponível: esta instalação não tem computador para o agente.",
  startFailed: "Seu computador não ligou.",
  waitingForSlot: "O seu liga assim que um deles dormir.",
  retry: "Tentar de novo",
  take: "Assumir o controle",
  cancelTake: "Cancelar",
  release: "Devolver ao agente",
  controlViewing: "Ao vivo. É só para ver: toque em Assumir para usar o mouse e o teclado.",
  controlWaiting: "Esperando o agente terminar a ação em andamento…",
  controlling: "Você está no controle. O agente espera até você devolver.",
  controlTaken: "Outra aba assumiu o controle. Aqui é só para ver.",
  controlExpired: "O controle voltou para o agente.",
  noticeWaking: "O computador está ligando…",
  noticeRunResumes: "A execução segue sozinha quando um deles dormir.",
  noticeStartFailed: "O computador não ligou, e a resposta seguiu sem ele.",
  noticeRetryFailed: "O computador não ligou.",
  noticeRetryReady: "O computador ligou. Peça de novo para o agente usá-lo.",
  shortcut: "O agente está usando o computador: ver a tela",
  shortcutWaiting: "O agente está esperando você devolver a tela: abrir a tela",
} as const;

/** "3 de 3 computadores ligados"; sem os números, só a espera. */
export function waitingText(awake: number | undefined, max: number | undefined): string {
  return awake === undefined || max === undefined ? "Esperando vaga para ligar o computador." : `Esperando vaga: ${awake} de ${max} computadores ligados.`;
}

/** O que a página diz sobre a tela ao vivo, conforme quem a controla. */
export function controlText(control: { state: "viewing" | "waiting" | "controlling"; reason?: "released" | "taken" | "expired" | undefined }): string {
  if (control.state === "waiting") return COMPUTER_TEXTS.controlWaiting;
  if (control.state === "controlling") return COMPUTER_TEXTS.controlling;
  if (control.reason === "taken") return COMPUTER_TEXTS.controlTaken;
  if (control.reason === "expired") return COMPUTER_TEXTS.controlExpired;
  return COMPUTER_TEXTS.controlViewing;
}
