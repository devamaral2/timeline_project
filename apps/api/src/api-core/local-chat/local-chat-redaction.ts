import type { LocalChatReport } from "@repo/contracts";
import { LOCAL_CHAT_LIMITS } from "@repo/contracts/schemas";
import { maskSensitiveData } from "@repo/sanitizer";

/**
 * A redacao dos segredos conhecidos do relato do chat local (ADR 0032), a mesma do relato de deploy (ADR 0031, decisao 19)
 * mais os formatos de chave mais comuns que uma ferramenta pode ler e imprimir. O desktop ja redige antes de enviar; a API
 * redige de novo porque nao pode depender do cliente. Troca por `***`; nao cobre um segredo arbitrario sem formato.
 * Age so no texto livre (mensagem, resposta, rastro, titulo), nunca em status, ids, modelo ou esforco.
 * O desktop aplica as mesmas regras (`apps/desktop/src/redaction.cpp`); os dois lados sao conferidos pelos casos de
 * `packages/contracts/src/tasks/local-chat-redaction.vectors.json`.
 */
const REDACTION = "***";

const SECRET_PATTERNS: readonly RegExp[] = [
  // Chave de dispositivo do Braid e `Bearer <token>`: o que o relato de deploy ja troca.
  /bdk_[A-Za-z0-9_-]+/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  // Bloco de chave privada PEM, inteiro.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  // Token da conta de servico do 1Password, chaves de OpenAI/Anthropic/OpenRouter, GitHub, Slack, AWS, Google, JWT.
  /\bops_[A-Za-z0-9+/=_-]{20,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

/**
 * `NOME_DO_SEGREDO=valor` ou `nome: valor` (tambem `"nome": valor`) quando o nome diz que e um segredo (qualquer um com
 * KEY, TOKEN, SECRET, PASSWORD, PASSWD ou SENHA): o valor sai, o nome fica.
 */
const ASSIGNED_SECRET = /\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|SENHA)[A-Za-z0-9_]*)(["']?\s*[=:]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s"',;]+)/gi;

export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, REDACTION);
  return out.replace(ASSIGNED_SECRET, (_whole, name: string, separator: string) => `${name}${separator}${REDACTION}`);
}

/**
 * As regras do desktop e, por cima, o grupo "mascarar" do sanitizador (#448), que pega o que elas nao tem (CPF, cartao,
 * senha em frase). A marca pode ser maior que o trecho, entao o resultado volta a caber no teto do campo.
 */
const hide = (text: string, max: number): string => maskSensitiveData(redactSecrets(text)).slice(0, max);

/** O relato sem segredos nos campos de texto livre; o resto passa como veio. */
export function redactLocalChatReport(report: LocalChatReport): LocalChatReport {
  return {
    ...report,
    ...(report.title !== undefined ? { title: hide(report.title, LOCAL_CHAT_LIMITS.titleChars) } : {}),
    turns: report.turns.map((turn) => ({
      ...turn,
      message: hide(turn.message, LOCAL_CHAT_LIMITS.messageChars),
      ...(turn.answer !== undefined ? { answer: hide(turn.answer, LOCAL_CHAT_LIMITS.answerChars) } : {}),
      ...(turn.trace ? {
        trace: turn.trace.map((item) => ({
          tool: hide(item.tool, LOCAL_CHAT_LIMITS.toolChars),
          ...(item.summary !== undefined ? { summary: hide(item.summary, LOCAL_CHAT_LIMITS.summaryChars) } : {}),
        })),
      } : {}),
    })),
  };
}
