// O SDK FIT da Garmin (`@garmin/fitsdk`) so existe como modulo ES; a API e CommonJS, entao ele entra por `import()`, uma vez,
// e os tipos vem de `import()` com `resolution-mode` (como o pi e o Agent SDK do Claude Code).
export type FitSdk = typeof import("@garmin/fitsdk", { with: { "resolution-mode": "import" } });

let loading: Promise<FitSdk> | undefined;

export function loadFitSdk(): Promise<FitSdk> {
  loading ??= import("@garmin/fitsdk").catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
