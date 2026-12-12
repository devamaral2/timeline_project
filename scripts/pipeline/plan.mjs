// O que o pipeline local precisa fazer para um commit, decidido so pelos arquivos que mudaram desde o
// ultimo deploy. Puro: nao toca em git, disco nem rede, para ser testado sem nada disso.

// Mesmo filtro do job `changes` de .github/workflows/ci.yml: o gerador de fixtures do mobile importa estas
// pastas do web como elas sao, entao uma mudanca nelas pode quebrar os testes do Android.
export const MOBILE_TEST_PATHS = [
  "apps/mobile",
  "packages/contracts",
  "packages/timeline",
  "packages/theme",
  "scripts/mobile",
  "scripts/theme",
  "apps/web/src/lib",
  "apps/web/src/components/agenda",
  "apps/web/src/components/detail",
  "apps/web/src/components/hub",
  "apps/web/src/components/shell",
  "apps/web/src/components/task-detail",
  "apps/web/src/components/tasks",
  "apps/web/src/components/ui",
  "apps/web/src/styles/globals.css",
];

// A extensao fala com a API pelos contratos; o resto do monorepo nao a afeta.
export const EXTENSION_PATHS = ["apps/extension", "packages/contracts"];

const touches = (files, paths) => files.some((file) => paths.some((path) => file === path || file.startsWith(`${path}/`)));

/**
 * @param {{ files: string[] | null }} input `files` sao os arquivos mudados desde o ultimo deploy;
 *   `null` quando nao ha deploy anterior (ou ele sumiu do clone) e tudo precisa rodar.
 */
export function planFor({ files }) {
  if (files === null) return { mobileTests: true, extension: true, why: "sem deploy anterior conhecido" };
  return {
    mobileTests: touches(files, MOBILE_TEST_PATHS),
    extension: touches(files, EXTENSION_PATHS),
    why: `${files.length} arquivo(s) mudaram desde o ultimo deploy`,
  };
}

// Um titulo por grupo de `gateGroups`, na mesma ordem (o painel os mostra; run.test.mjs confere a contagem).
export const GATE_GROUP_TITLES = ["Verificações", "Unit e build", "Integração", "E2E"];

/**
 * Grupos de etapas do gate, na ordem. Etapas do mesmo grupo rodam juntas; o grupo seguinte so comeca quando
 * todas as do anterior passaram. A ordem poe o que e barato (biome, typecheck) antes do que e caro, e o e2e
 * por ultimo porque precisa do build. Os testes saem com um reporter que lista cada teste (os scripts `:ai` imprimem
 * so "Tests pass", bom para um agente, ruim para quem le o log no painel).
 *
 * @param {{ mobileTests: boolean }} plan
 * @param {{ workers: number, scriptsDir: string }} options `workers` limita os workers do vitest (cada um
 *   chega a 2-4 GB); `scriptsDir` e onde estao os scripts do pipeline (o clone de trabalho e da origin/main e
 *   ainda nao os tem), e os passos rodam com o clone como pasta de trabalho.
 */
export function gateGroups(plan, { workers, scriptsDir }) {
  const pnpm = (name, ...args) => ({ name, command: "pnpm", args });
  const lint = pnpm("biome", "lint", "--filter=!@repo/mobile");
  const typecheck = pnpm("typecheck", "typecheck", "--filter=!@repo/mobile");
  // Os testes dos scripts de deploy (reuso de imagens) rodavam so no CI do GitHub; sem o CI, rodam aqui.
  const ops = pnpm("ops", "run", "--silent", "ops:test");
  // As regras de skill e o drift entre a distribuicao declarada e o que esta materializado no disco
  // vivem no motor (`packages/skills`). Os artefatos gerados (`.claude/skills`, `.pi/settings.json`)
  // ficam fora do Git, entao o passo materializa com `sync` e so entao confere com `doctor --check`,
  // que sai 1 com a linha acionavel de cada achado. Barato e sem rede: nao sobe servidor nem builda.
  const skills = { name: "skills", command: "bash", args: [`${scriptsDir}/skills.sh`] };
  const mobile = plan.mobileTests
    ? [{ name: "mobile", command: "bash", args: [`${scriptsDir}/mobile.sh`] }]
    : [];
  return [
    [lint, typecheck, ops, skills, ...mobile],
    [
      {
        name: "unit",
        command: "pnpm",
        args: ["run", "--silent", "test:unit:log", `--maxWorkers=${workers}`, "--minWorkers=1"],
      },
      pnpm("build", "exec", "turbo", "run", "build", "--filter=!@repo/mobile"),
    ],
    [pnpm("integration", "run", "--silent", "test:integration:log")],
    [pnpm("e2e", "run", "--silent", "test:e2e")],
  ];
}

// O ssh que dispara o deploy na VPS: o mesmo comando que o Actions roda, e que o sudoers de la libera.
export function deployCommand({ host, sha }) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`SHA invalido: ${sha}`);
  return {
    command: "ssh",
    args: ["-o", "BatchMode=yes", "-o", "ConnectTimeout=20", host, "sudo", "-n", "/opt/braid/bin/braid-deploy", sha],
  };
}
