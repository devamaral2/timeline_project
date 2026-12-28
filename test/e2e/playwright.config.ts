import { readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { defineConfig, type PlaywrightTestProject } from "@playwright/test";

// Dois perfis de execucao sobre os mesmos arquivos (um servico, um globalSetup por execucao):
// - `desktop`: a suite inteira (menos o que so faz sentido no celular, marcado `@mobile-only`);
// - `mobile`: so o subconjunto marcado com a tag `@mobile` (ou `@mobile-only`), numa janela de celular com toque.
// Marcar um cenario: `test("titulo", { tag: "@mobile" }, async (...) => ...)` (o titulo nao muda).
// Rodar um perfil so: `pnpm run test:e2e:ai --project=mobile` (o pnpm repassa a flag, sem `--`).

// Ordem aleatoria: `BRAID_E2E_SHUFFLE=1` (semente sorteada e impressa) ou `BRAID_E2E_SHUFFLE=<numero>` (reproduz uma ordem).
// O Playwright nao embaralha nada sozinho; a ordem dos arquivos vem da ordem dos projetos, entao no modo aleatorio
// cada (perfil x arquivo) vira um projeto (`desktop:agenda.e2e.spec.ts`) e os projetos saem em ordem sorteada por semente.
// `fullyParallel` tambem liga, e cada cenario vira um grupo proprio: com varios workers, cenarios do mesmo arquivo caem
// em workers diferentes, cada um com o proprio `beforeAll` (usuarios novos), o que expoe dependencia escondida entre cenarios.
// Nao ha permutacao dentro do arquivo (o Playwright nao oferece); com 1 worker os cenarios do arquivo seguem na ordem escrita.
function resolveShuffleSeed(): number | undefined {
  const raw = process.env.BRAID_E2E_SHUFFLE;
  if (!raw || raw === "0") return undefined;
  const seed = raw === "1" ? Math.floor(Math.random() * 2 ** 31) : Number(raw);
  if (!Number.isInteger(seed)) throw new Error(`BRAID_E2E_SHUFFLE precisa ser 1 ou um numero inteiro (veio "${raw}")`);
  // Os workers recarregam este arquivo: gravar a semente resolvida evita que cada um sorteie uma lista de projetos diferente.
  process.env.BRAID_E2E_SHUFFLE = String(seed);
  if (!process.env.TEST_WORKER_INDEX) console.log(`[e2e] ordem aleatoria, semente ${seed} (reproduza com BRAID_E2E_SHUFFLE=${seed})`);
  return seed;
}

// mulberry32: gerador pequeno e deterministico por semente.
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], seed: number): T[] {
  const random = seededRandom(seed);
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

const profiles: PlaywrightTestProject[] = [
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
];

const shuffleSeed = resolveShuffleSeed();

function buildProjects(): PlaywrightTestProject[] {
  if (shuffleSeed === undefined) return profiles;
  const files = readdirSync(__dirname).filter((name) => name.endsWith(".e2e.spec.ts"));
  const perFile = profiles.flatMap((profile) => files.map((file) => ({ ...profile, name: `${profile.name}:${file}`, testMatch: file })));
  return shuffled(perFile, shuffleSeed);
}

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.spec.ts",
  // Files run concurrently; tests sharing a file user run sequentially (a menos que BRAID_E2E_SHUFFLE ligue `fullyParallel`).
  fullyParallel: shuffleSeed !== undefined,
  // Com 4 workers a suite usa uns 8 nucleos (navegadores, servicos e o Next compilando); por isso ocupa 2 vagas da fila.
  workers: Number(process.env.BRAID_E2E_WORKERS) || Math.min(4, Math.max(1, Math.floor(availableParallelism() / 4))),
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
  projects: buildProjects(),
});
