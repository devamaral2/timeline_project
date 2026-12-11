import type { WhatsAppAuthStore } from "../../api-core/whatsapp/whatsapp-auth-store";
import type { BaileysModule } from "./baileys-module";

type AuthenticationState = import("@whiskeysockets/baileys", { with: { "resolution-mode": "import" } }).AuthenticationState;
type SignalDataTypeMap = import("@whiskeysockets/baileys", { with: { "resolution-mode": "import" } }).SignalDataTypeMap;

export interface LoadedAuthState {
  state: AuthenticationState;
  saveCreds(): Promise<void>;
  /** Ja existe um aparelho pareado: abrir a conexao nao pede QR. */
  paired: boolean;
}

const CREDS_KEY = "creds";
const keyOf = (type: string, id: string) => `${type}:${id}`;

/**
 * O estado de autenticacao da Baileys no banco, no lugar de `useMultiFileAuthState` (que a propria Baileys marca como
 * `@deprecated` para producao). As credenciais e as chaves do Signal voltam a ser o que eram depois de um reinicio: os
 * `Buffer` passam pelo `BufferJSON` da Baileys, e gravar `null` apaga a chave. Um registro ilegivel e erro, nunca uma sessao
 * nova: trocar a sessao em silencio faria o dono parear de novo sem saber por que.
 */
export async function loadWhatsAppAuthState(
  store: WhatsAppAuthStore,
  baileys: Pick<BaileysModule, "initAuthCreds" | "BufferJSON" | "proto">,
): Promise<LoadedAuthState> {
  const { BufferJSON } = baileys;
  const read = async (key: string): Promise<unknown> => {
    const raw = await store.get(key);
    if (raw === undefined) return undefined;
    try {
      return JSON.parse(raw, BufferJSON.reviver);
    } catch (error) {
      throw new Error(`WhatsApp auth record "${key}" is unreadable`, { cause: error });
    }
  };

  const stored = (await read(CREDS_KEY)) as AuthenticationState["creds"] | undefined;
  const creds = stored ?? baileys.initAuthCreds();

  const state: AuthenticationState = {
    creds,
    keys: {
      get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
        const found: { [id: string]: SignalDataTypeMap[T] } = {};
        for (const id of ids) {
          let value = (await read(keyOf(type, id))) as SignalDataTypeMap[T] | undefined;
          if (value === undefined || value === null) continue;
          if (type === "app-state-sync-key") {
            value = baileys.proto.Message.AppStateSyncKeyData.fromObject(value as object) as unknown as SignalDataTypeMap[T];
          }
          found[id] = value;
        }
        return found;
      },
      set: async (data) => {
        const entries: { key: string; value: string | null }[] = [];
        for (const [type, records] of Object.entries(data)) {
          for (const [id, value] of Object.entries(records ?? {})) {
            entries.push({ key: keyOf(type, id), value: value === null || value === undefined ? null : JSON.stringify(value, BufferJSON.replacer) });
          }
        }
        if (entries.length > 0) await store.write(entries);
      },
      clear: () => store.clear(),
    },
  };

  return {
    state,
    saveCreds: () => store.write([{ key: CREDS_KEY, value: JSON.stringify(creds, BufferJSON.replacer) }]),
    paired: Boolean(creds.me),
  };
}
