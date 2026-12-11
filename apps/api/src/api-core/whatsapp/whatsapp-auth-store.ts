/** Onde a sessao pareada da Baileys fica: chaves de texto e valores de texto. O SQLite da API a guarda (`whatsapp_auth`). */
export interface WhatsAppAuthStore {
  get(key: string): Promise<string | undefined>;
  /** Grava tudo numa transacao so; `value: null` apaga a chave. */
  write(entries: readonly { key: string; value: string | null }[]): Promise<void>;
  clear(): Promise<void>;
}
