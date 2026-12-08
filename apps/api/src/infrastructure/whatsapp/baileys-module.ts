// Os tipos vem do modulo ES por `import()` com `resolution-mode`: a API e CommonJS (mesmo caminho do SDK do Claude Code).
export type BaileysModule = typeof import("@whiskeysockets/baileys", { with: { "resolution-mode": "import" } });

let loading: Promise<BaileysModule> | undefined;

/** A Baileys so existe como modulo ES; a API e CommonJS, entao ela entra por `import()`, uma vez. So a ponte a carrega. */
export function loadBaileys(): Promise<BaileysModule> {
  loading ??= import("@whiskeysockets/baileys").catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
