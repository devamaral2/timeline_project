import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, resolve, sep } from "node:path";
import * as ast from "typescript/ast";
import { API } from "typescript/sync";

/**
 * As fronteiras do monorepo (spec #346): o dominio do produto e os agentes nao se conhecem, a API e o worker sao apps
 * irmaos, e os contratos rodam em qualquer cliente (web, React Native, extensao), sem SQLite nem Node. Um pacote que
 * ainda nao existe nao tem o que violar: a regra passa a valer no commit que o criar.
 */

export interface Violacao {
  arquivo: string;
  /** O especificador importado, ou o global do Node usado. */
  alvo: string;
}

interface Regra {
  area: string;
  /** Pastas do repositorio que a area nao alcanca, por caminho relativo ou pelo nome do pacote. */
  areas: readonly string[];
  /** Modulos de fora do repositorio que ela nao importa. */
  modulos?: readonly string[];
  /** Os testes rodam so no Node, e podem usar o que o codigo do pacote nao pode. */
  semNode?: boolean;
  /** Subcaminhos de `areas`/`modulos` que a area pode importar (`nome` ou `nome/...`), apesar do resto do pacote. */
  exceto?: readonly string[];
  /** A area declara no package.json o pacote de que importa so uma parte: o manifesto nao e conferido. */
  semManifesto?: boolean;
  /** Globais que o codigo da area nao usa (a rede sem `import`). */
  globais?: readonly string[];
  /** Nomes que o codigo da area nao cita, como identificador ou texto; comentario e teste nao contam. */
  nomes?: readonly string[];
}

const NOMES: Record<string, string> = {
  "packages/contracts": "@repo/contracts",
  "packages/domain": "@repo/domain",
  "packages/agents": "@repo/agents",
  "packages/sqlite": "@repo/sqlite",
  "packages/routing": "@repo/routing",
  "packages/voice": "@repo/voice",
  "packages/agent-files": "@repo/agent-files",
  "packages/claude-code": "@repo/claude-code",
  "packages/connections": "@repo/connections",
  "packages/generative-ui": "@repo/generative-ui",
  "packages/runtime": "@repo/runtime",
  "packages/sanitizer": "@repo/sanitizer",
  "packages/theme": "@repo/theme",
  "packages/timeline": "@repo/timeline",
  "packages/vault": "@repo/vault",
  "apps/api": "@repo/api",
  "apps/worker": "@repo/worker",
  "apps/mcp": "@repo/mcp",
  "apps/auth": "@repo/auth",
  "apps/web": "@repo/web",
  // O box do coder (ADR 0050), o servidor MCP das ferramentas de arquivo e shell.
  "apps/agent-box": "@repo/agent-box",
  // O controlador dos boxes (ADR 0057), que cria o box de cada usuario.
  "apps/box-controller": "@repo/box-controller",
  "apps/extension": "@repo/extension",
  "apps/transcriber": "@repo/transcriber",
};

const PI = "@earendil-works";
const COMPOSIO = "@composio/core";

// O vault (ADR 0066). Os modulos de rede, com e sem o prefixo `node:`, que o `import` pode usar.
const REDE = ["net", "http", "https", "http2", "tls", "dgram", "dns"]
  .flatMap((modulo) => [modulo, `node:${modulo}`])
  .concat("undici", "ws");
/** Quem nao usa o vault: os pacotes (o dominio so ve bytes cifrados) e os apps que nao guardam nem gastam chave. */
const SEM_VAULT = [
  "packages/agent-files",
  "packages/agents",
  "packages/claude-code",
  "packages/connections",
  "packages/contracts",
  "packages/domain",
  "packages/routing",
  "packages/runtime",
  "packages/sqlite",
  "packages/theme",
  "packages/timeline",
  "packages/voice",
  "apps/agent-box",
  "apps/auth",
  "apps/box-controller",
  "apps/extension",
  "apps/mcp",
  "apps/transcriber",
  "apps/web",
];
const CHAVE_PRIVADA_DO_VAULT = "VAULT_PRIVATE_KEY";
/** O que uma entrada nao alcanca, seguindo os imports dela: a de cifrar, que a API carrega, nao leva a de abrir. */
const ENTRADAS = [
  {
    entrada: "packages/vault/src/seal.ts",
    naoAlcanca: ["open", "hpke-open", "keygen", "keygen-cli"].map((nome) => `packages/vault/src/${nome}.ts`),
  },
];

const REGRAS: readonly Regra[] = [
  // O dominio nao conhece os agentes nem os apps que o consomem: a dependencia vai so de fora para dentro.
  { area: "packages/domain", areas: ["packages/agents", "apps/api", "apps/worker", "packages/routing", "packages/voice", "packages/claude-code", "packages/agent-files", "packages/connections"] },
  { area: "packages/agents", areas: ["packages/domain", "packages/routing", "packages/voice", "packages/claude-code", "packages/agent-files", "packages/connections"], modulos: [COMPOSIO] },
  { area: "apps/api", areas: ["apps/worker"] },
  // O laco do agente roda no worker (ADR 0050, opcao B): o worker nao importa o codigo do box; os dois se falam por HTTP/MCP.
  { area: "apps/worker", areas: ["apps/api", "apps/agent-box"], modulos: [COMPOSIO] },
  // Os agentes nao conhecem os contratos do produto, e um pacote nao importa um app.
  { area: "packages/agents", areas: ["packages/contracts", "apps/api", "apps/worker", "apps/agent-box"] },
  // O box do coder (ADR 0050) so executa ferramentas e nao guarda nada do produto: nada de `@repo/agents` (nem o `agents.db`, nem
  // o runtime com o pi), nem do dominio, nem do SQLite, nem do pi, e nenhum outro app (o MCP do app e o worker sao quem o chama
  // ou o acompanha, nao quem ele importa). O token por execucao vem de `@repo/runtime/auth-run-token`, que nao e nada disso.
  {
    area: "apps/agent-box",
    areas: ["packages/agents", "packages/domain", "packages/sqlite", "apps/api", "apps/worker", "apps/mcp", "apps/auth", "apps/web"],
    modulos: [PI, "node:sqlite", "better-sqlite3", "sqlite3"],
  },
  // O controlador dos boxes (ADR 0057) so fala com o Kubernetes: nenhum banco, nenhum agente, nenhum outro app, e o box nao o
  // importa (nem ele importa o box). O nome, o endereco e o segredo de cada box vem de `@repo/runtime/user-box`.
  {
    area: "apps/box-controller",
    areas: ["packages/agents", "packages/domain", "packages/sqlite", "apps/api", "apps/worker", "apps/mcp", "apps/auth", "apps/web", "apps/agent-box"],
    modulos: [PI, "node:sqlite", "better-sqlite3", "sqlite3"],
  },
  { area: "apps/agent-box", areas: ["apps/box-controller"] },
  { area: "apps/worker", areas: ["apps/box-controller"] },
  { area: "apps/auth", areas: ["apps/box-controller", "apps/agent-box"] },
  // Dentro do worker os dois contextos sao ilhas: `agents` (fluxos de IA) e `domain` (jobs deterministicos) so se
  // encontram no main.ts. O dominio do worker nao carrega os agentes nem o pi, e o `runtime` compartilhado nao
  // conhece nenhum contexto (a dependencia vai dos contextos para ele).
  { area: "apps/worker/src/domain", areas: ["apps/worker/src/agents", "packages/agents"], modulos: [PI] },
  { area: "apps/worker/src/agents", areas: ["apps/worker/src/domain"] },
  { area: "apps/worker/src/runtime", areas: ["apps/worker/src/agents", "apps/worker/src/domain"] },
  // O pi e so ESM, o dominio e puro e o @composio/core fica isolado em `@repo/connections`: a API e o dominio nao os carregam.
  { area: "apps/api", areas: [], modulos: [PI, COMPOSIO] },
  { area: "packages/domain", areas: [], modulos: [PI, COMPOSIO] },
  // O roteamento e a voz so conhecem portas injetadas pelo worker: nem o dominio, nem os agentes, nem banco algum
  // (o rastro deles e atualizacao de execucao no agents.db, escrita por quem os chama), nem o pi, e nenhum app.
  ...["packages/routing", "packages/voice"].map(
    (area): Regra => ({
      area,
      areas: ["packages/domain", "packages/agents", "packages/sqlite", "apps/api", "apps/worker"],
      modulos: [PI, "node:sqlite", "better-sqlite3", "sqlite3"],
    }),
  ),
  // O sanitizador de dado sensivel (#446) e so padroes sobre texto, para rodar antes de qualquer chamada externa em quem o
  // chamar: nenhum outro pacote nem app, nenhum banco, nenhum modelo e nada do Node (arquivo, rede, processo).
  {
    area: "packages/sanitizer",
    areas: [
      "packages/domain",
      "packages/agents",
      "packages/contracts",
      "packages/sqlite",
      "packages/routing",
      "packages/voice",
      "packages/runtime",
      "packages/claude-code",
      "packages/agent-files",
      "packages/connections",
      "apps/api",
      "apps/worker",
    ],
    modulos: [PI, COMPOSIO, "@anthropic-ai", "openai", "better-sqlite3", "sqlite3", ...builtinModules],
    semNode: true,
  },
  // O Claude Code da assinatura (ADR 0037) e usado pela API e pelo worker, entao nao conhece nenhum dos dois nem o dominio,
  // os agentes, o banco ou o pi: so o Agent SDK, os contratos e o runtime.
  {
    area: "packages/claude-code",
    areas: ["packages/domain", "packages/agents", "packages/sqlite", "packages/routing", "packages/voice", "apps/api", "apps/worker"],
    modulos: [PI, "node:sqlite", "better-sqlite3", "sqlite3"],
  },
  // Conexoes externas (ADR 0049) isolam `@composio/core` atras de `@repo/connections`: so os contratos e o SDK do Composio.
  {
    area: "packages/connections",
    areas: [
      "packages/domain",
      "packages/agents",
      "packages/sqlite",
      "packages/routing",
      "packages/voice",
      "packages/claude-code",
      "packages/agent-files",
      "packages/runtime",
      "apps/api",
      "apps/worker",
    ],
    modulos: [PI, "node:sqlite", "better-sqlite3", "sqlite3"],
  },
  // As telas (ADR 0073 e 0074) rodam no worker, na API e no navegador: so os contratos e as datas de `@repo/timeline`, nem
  // Node, nem React.
  {
    area: "packages/generative-ui",
    areas: Object.keys(NOMES).filter((area) => !["packages/contracts", "packages/timeline", "packages/generative-ui"].includes(area)),
    modulos: [PI, "react", "@openuidev/react-lang", "better-sqlite3", "sqlite3", ...builtinModules],
    semNode: true,
  },
  // As skills e os agentes como arquivos (ADR 0005) sao so o sistema de arquivos: nem dominio, nem agentes, nem banco, nem
  // contratos, nem o pi, nenhum app. A API e o worker o consomem.
  {
    area: "packages/agent-files",
    areas: ["packages/domain", "packages/agents", "packages/contracts", "packages/sqlite", "packages/routing", "packages/voice", "apps/api", "apps/worker"],
    modulos: [PI, "node:sqlite", "better-sqlite3", "sqlite3"],
  },
  // A API le o `agents.db` so pelo store e serve o seletor pelo catalogo, os dois sem o pi: o resto de `@repo/agents` (runtime, testing) e do worker.
  { area: "apps/api", areas: ["packages/agents"], exceto: ["@repo/agents/store", "@repo/agents/catalog"], semManifesto: true },
  // A cifra do vault (ADR 0066) e pura: nem banco, nem rede, nem pacote algum do repositorio.
  {
    area: "packages/vault",
    areas: [...SEM_VAULT.filter((area) => area !== "packages/vault"), "apps/api", "apps/worker"],
    modulos: [PI, "node:sqlite", "better-sqlite3", "sqlite3", ...REDE],
    globais: ["fetch", "WebSocket"],
  },
  // So o worker abre o que esta no vault. A API cifra, e nem cita a variavel da chave privada; o resto nao usa o vault.
  { area: "apps/api", areas: ["packages/vault"], exceto: ["@repo/vault/seal"], semManifesto: true, nomes: [CHAVE_PRIVADA_DO_VAULT] },
  ...SEM_VAULT.map((area): Regra => ({ area, areas: ["packages/vault"], nomes: [CHAVE_PRIVADA_DO_VAULT] })),
  {
    area: "packages/contracts",
    // O dominio e os agentes guardam em SQLite: importar um deles traz o banco junto.
    areas: ["packages/sqlite", "packages/domain", "packages/agents"],
    modulos: ["better-sqlite3", "sqlite3", "sqlite", ...builtinModules],
    semNode: true,
  },
];

const GLOBAIS_DO_NODE = new Set([
  "process",
  "Buffer",
  "NodeJS",
  "__dirname",
  "__filename",
  "require",
  "setImmediate",
  "clearImmediate",
]);

const CODIGO = /\.[cm]?[jt]sx?$/;
const TESTE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const FORA = new Set(["node_modules", "dist", ".turbo", "coverage"]);
const DEPENDENCIAS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

/** Os arquivos de codigo de uma area, relativos a raiz. */
export function codigoDe(raiz: string, area: string): string[] {
  const pasta = join(raiz, area);
  if (!existsSync(pasta)) return [];
  return readdirSync(pasta, { withFileTypes: true })
    .flatMap((entrada) => {
      const caminho = `${area}/${entrada.name}`;
      if (entrada.isDirectory()) return FORA.has(entrada.name) ? [] : codigoDe(raiz, caminho);
      return CODIGO.test(entrada.name) ? [caminho] : [];
    })
    .sort();
}

interface PackageJson extends Partial<Record<(typeof DEPENDENCIAS)[number], Record<string, string>>> {
  name?: string;
}

function packageJsonDe(raiz: string, area: string): PackageJson | undefined {
  const caminho = join(raiz, area, "package.json");
  return existsSync(caminho) ? (JSON.parse(readFileSync(caminho, "utf8")) as PackageJson) : undefined;
}

const dentroDe = (caminho: string, pasta: string) => caminho === pasta || caminho.startsWith(pasta + sep);

const ehSubcaminho = (especificador: string, nome: string) => especificador === nome || especificador.startsWith(`${nome}/`);

function proibe(raiz: string, regra: Regra, arquivo: string, especificador: string): boolean {
  if (regra.exceto?.some((permitido) => ehSubcaminho(especificador, permitido))) return false;
  if (especificador.startsWith(".")) {
    const destino = resolve(raiz, dirname(arquivo), especificador);
    return regra.areas.some((area) => dentroDe(destino, join(raiz, area)));
  }
  if (regra.semNode && especificador.startsWith("node:")) return true;
  const pacotes = regra.areas.flatMap((area) => [NOMES[area], packageJsonDe(raiz, area)?.name]);
  return [...pacotes, ...(regra.modulos ?? [])].some(
    (nome) => nome !== undefined && ehSubcaminho(especificador, nome),
  );
}

/** O compilador roda num processo so dele, aberto na primeira leitura e encerrado junto com o do teste. */
let compilador: API | undefined;

/** Percorre a arvore do arquivo, lida pelo TypeScript: comentario nao e no. */
function percorrer(arquivo: string, codigo: string, ver: (no: ast.Node) => void): void {
  const visitar = (no: ast.Node) => {
    ver(no);
    no.forEachChild(visitar);
  };
  compilador ??= new API();
  using lido = compilador.createSourceFile(resolve(arquivo), codigo);
  visitar(lido.sourceFile);
}

/** Um texto sem nada a calcular: entre aspas ou num template sem `${}`. */
const ehTexto = (no: ast.Node) => ast.isStringLiteral(no) || ast.isNoSubstitutionTemplateLiteral(no);

/** Os pedacos de texto em volta dos `${}` de um template. */
const ehPedacoDeTemplate = (no: ast.Node) => ast.isTemplateHead(no) || ast.isTemplateMiddle(no) || ast.isTemplateTail(no);

/** Varias regras olham a mesma area: os imports de cada arquivo sao lidos uma vez. */
const importadosPorArquivo = new Map<string, readonly string[]>();

/** `import`, `export from`, `import()`, `require()`, `import("x").Tipo` e `declare module "x"`, lidos pelo proprio TypeScript: comentario nao conta. */
function importados(arquivo: string, codigo: string): readonly string[] {
  const chave = `${arquivo}\0${codigo}`;
  const jaLidos = importadosPorArquivo.get(chave);
  if (jaLidos) return jaLidos;
  const modulos: string[] = [];
  const anotar = (no: ast.Node | undefined) => {
    if (no && ehTexto(no)) modulos.push(no.text);
  };
  percorrer(arquivo, codigo, (no) => {
    if (ast.isImportDeclaration(no) || ast.isExportDeclaration(no)) anotar(no.moduleSpecifier);
    else if (ast.isExternalModuleReference(no)) anotar(no.expression);
    else if (ast.isModuleDeclaration(no)) anotar(no.name);
    else if (ast.isImportTypeNode(no)) anotar(ast.isLiteralTypeNode(no.argument) ? no.argument.literal : undefined);
    else if (ast.isCallExpression(no)) {
      const { expression: chamada } = no;
      const funcao = ast.isPropertyAccessExpression(chamada) ? chamada.name : chamada;
      const ehRequire = ast.isIdentifier(funcao) && funcao.text === "require";
      if (ehRequire || chamada.kind === ast.SyntaxKind.ImportKeyword) anotar(no.arguments[0]);
    }
  });
  importadosPorArquivo.set(chave, modulos);
  return modulos;
}

/** Referencias a globais; um campo ou uma declaracao com o mesmo nome nao e referencia. */
function globaisUsados(arquivo: string, codigo: string, globais: ReadonlySet<string>): string[] {
  const usados = new Set<string>();
  percorrer(arquivo, codigo, (no) => {
    if (ast.isIdentifier(no) && globais.has(no.text)) {
      const pai = no.parent as ast.Node & { name?: ast.Node; right?: ast.Node };
      if (pai.name !== no && !(ast.isQualifiedName(pai) && pai.right === no)) usados.add(no.text);
    }
  });
  return [...usados];
}

/** Os nomes proibidos que o codigo cita, como identificador (campo tambem) ou dentro de um texto. */
function nomesCitados(arquivo: string, codigo: string, nomes: readonly string[]): string[] {
  const citados = new Set<string>();
  percorrer(arquivo, codigo, (no) => {
    const texto = ast.isIdentifier(no) || ehTexto(no) || ehPedacoDeTemplate(no) ? no.text : "";
    for (const nome of nomes) if (texto.includes(nome)) citados.add(nome);
  });
  return [...citados];
}

/** O nome do modulo sem a extensao nem o `/index`: e assim que o import se compara com o arquivo proibido. */
const semExtensao = (caminho: string) => caminho.replace(/\.[cm]?[jt]sx?$/, "").replace(/\/index$/, "");

/** Os arquivos proibidos que a entrada carrega, direto ou por outro arquivo dela. */
function alcancados(raiz: string, { entrada, naoAlcanca }: (typeof ENTRADAS)[number]): Violacao[] {
  const vistos = new Set<string>();
  const visitar = (modulo: string) => {
    const arquivo = [`${modulo}.ts`, `${modulo}/index.ts`].find((caminho) => existsSync(join(raiz, caminho)));
    if (vistos.has(modulo) || !arquivo) return;
    vistos.add(modulo);
    for (const especificador of importados(arquivo, readFileSync(join(raiz, arquivo), "utf8"))) {
      if (especificador.startsWith(".")) visitar(semExtensao(join(dirname(arquivo), especificador)));
      if (especificador.startsWith("@repo/vault/")) visitar(`packages/vault/src/${especificador.slice("@repo/vault/".length)}`);
    }
  };
  visitar(semExtensao(entrada));
  return naoAlcanca.filter((alvo) => vistos.has(semExtensao(alvo))).map((alvo) => ({ arquivo: entrada, alvo }));
}

export function violacoes(raiz: string): Violacao[] {
  const porRegra = REGRAS.flatMap((regra) => {
    const declaradas = packageJsonDe(raiz, regra.area);
    const manifesto = (regra.semManifesto ? [] : DEPENDENCIAS).flatMap((secao) => Object.keys(declaradas?.[secao] ?? {}))
      // Os builtins do Node tem nomes que tambem sao de pacotes do npm (`events`, `buffer`): so o import conta.
      .filter((nome) => !builtinModules.includes(nome) && proibe(raiz, regra, "package.json", nome))
      .map((alvo) => ({ arquivo: `${regra.area}/package.json`, alvo }));

    const noCodigo = codigoDe(raiz, regra.area)
      .filter((arquivo) => !(regra.semNode && TESTE.test(arquivo)))
      .flatMap((arquivo) => {
        const codigo = readFileSync(join(raiz, arquivo), "utf8");
        const alvos = importados(arquivo, codigo).filter((especificador) => proibe(raiz, regra, arquivo, especificador));
        if (regra.semNode) alvos.push(...globaisUsados(arquivo, codigo, GLOBAIS_DO_NODE));
        if (regra.globais) alvos.push(...globaisUsados(arquivo, codigo, new Set(regra.globais)));
        if (regra.nomes && !TESTE.test(arquivo)) alvos.push(...nomesCitados(arquivo, codigo, regra.nomes));
        return alvos.map((alvo) => ({ arquivo, alvo }));
      });

    return [...manifesto, ...noCodigo];
  });
  return [...porRegra, ...ENTRADAS.flatMap((entrada) => alcancados(raiz, entrada))];
}
