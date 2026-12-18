/**
 * O `@earendil-works/pi-codemode` so existe em ESM e o servico e CommonJS (a mesma situacao do `pi-mcp.ts`): os tipos vem de
 * `import()` com `resolution-mode: "import"` e o codigo, de um `import()` dinamico feito uma vez, so quando uma execucao
 * roda um script.
 */
export type PiCodemode = typeof import("@earendil-works/pi-codemode", { with: { "resolution-mode": "import" } });
export type CodemodeTool = import("@earendil-works/pi-codemode", { with: { "resolution-mode": "import" } }).CodemodeTool;
export type CodemodeOutputItem = import("@earendil-works/pi-codemode", { with: { "resolution-mode": "import" } }).CodemodeOutputItem;
export type CodemodeResult = import("@earendil-works/pi-codemode", { with: { "resolution-mode": "import" } }).CodemodeResult;

let loading: Promise<PiCodemode> | undefined;

export function loadPiCodemode(): Promise<PiCodemode> {
  loading ??= import("@earendil-works/pi-codemode").catch((error: unknown) => {
    // Uma falha de carga nao deve ficar guardada para sempre.
    loading = undefined;
    throw error;
  });
  return loading;
}
