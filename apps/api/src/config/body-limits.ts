import { MCP_BODY_LIMIT_BYTES } from "@repo/contracts/access-key";

/**
 * O teto do corpo das rotas que não declaram o seu (`bodyLimit` da operação). É o mesmo das escritas das ferramentas no
 * gateway, o maior que chega de fora numa rota comum.
 */
export const DEFAULT_BODY_LIMIT_BYTES = MCP_BODY_LIMIT_BYTES;

/**
 * O markdown de uma página longa (`DAILY_READING_MARKDOWN_MAX` caracteres) não cabe no padrão. A folga sobre o teto do
 * markdown cobre os escapes do JSON e o UTF-8.
 */
export const DAILY_READING_BODY_LIMIT_BYTES = 1024 * 1024;

/**
 * Quanto a API espera o pedido chegar inteiro. Vale só para o que o cliente manda: a resposta, e com ela o stream SSE, não
 * tem prazo.
 */
export const API_REQUEST_TIMEOUT_MS = 60_000;
