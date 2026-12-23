/** O nome como fica guardado: sem espacos nas pontas nem repetidos, e cada letra acentuada num ponto de codigo so. */
export function personAgentName(raw: string): string {
  return raw.normalize("NFC").replace(/\s+/g, " ").replace(/\p{Cc}/gu, "").trim();
}

/** Dois nomes com a mesma chave sao o mesmo: caixa, acento, espacos das pontas e caracteres invisiveis nao contam. */
export function personAgentNameKey(name: string): string {
  return personAgentName(name).normalize("NFD").replace(/[\p{M}\p{Cf}]/gu, "").trim().toLowerCase();
}
