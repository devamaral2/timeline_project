import { defineConfig } from "@playwright/test";

// Dois perfis de execucao sobre os mesmos arquivos (um servico, um globalSetup por execucao):
// - `desktop`: a suite inteira (menos o que so faz sentido no celular, marcado `@mobile-only`);
// - `mobile`: so o subconjunto marcado com a tag `@mobile` (ou `@mobile-only`), numa janela de celular com toque.
// Marcar um cenario: `test("titulo", { tag: "@mobile" }, async (...) => ...)` (o titulo nao muda).
// Rodar um perfil so: `pnpm run test:e2e:ai --project=mobile` (o pnpm repassa a flag, sem `--`).
export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.spec.ts",
  // Files run concurrently; tests sharing a file user run sequentially.
  fullyParallel: false,
  workers: process.env.CI ? 1 : 2,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  globalSetup: "./global-setup.ts",
  // Where failure traces (trace.zip) go. The local pipeline points this inside the commit's log folder so the
  // trace outlives the run; by default it is test/e2e/test-results (git-ignored; CI uploads it on failure).
  // Playwright separa a pasta de cada teste por projeto (o nome do projeto entra no nome da pasta).
  outputDir: process.env.BRAID_E2E_OUTPUT_DIR || "./test-results",
  use: { trace: "retain-on-failure" },
  // `list` mostra o projeto antes de cada teste (`[mobile] › arquivo › titulo`), entao o perfil aparece no log.
  reporter: "list",
  projects: [
    {
      name: "desktop",
      grepInvert: /@mobile-only/,
    },
    {
      name: "mobile",
      grep: /@mobile/,
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 3,
      },
    },
  ],
});
