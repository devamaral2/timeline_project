import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registeredRoutesOf } from "../../apps/api/src/server/route-registrar";
import { dadosDaAna, INEXISTENTES, meusDe, recursosDe, type Ids, type Meus } from "./dados";
import { API, AUTH, INTERNO, SEM_DONO, type Caso, type Linha, type Matriz, type Pedido } from "./matriz";
import { semPedidoPorReferencia } from "./referencias";
import { CREDENCIAIS, CREDENCIAL_DO_WORKER, MARCA, montarMundo, type Credencial, type Mundo, type Resposta } from "./mundo";

let mundo: Mundo;
let ana: Ids;
let meus: Meus;
/** Os recursos proprios da dona, para os pedidos que os editam. */
let daDona: Meus;
/** O que a dona le antes de a outra pessoa pedir qualquer coisa. */
let antes: Record<string, string>;

beforeAll(async () => {
  mundo = await montarMundo();
  const dados = await dadosDaAna(mundo);
  meus = await meusDe(mundo, mundo.bruno);
  daDona = await meusDe(mundo, mundo.ana);
  ana = { ...dados, pergunta: await mundo.perguntar(mundo.ana, daDona.pedido) };
  antes = await lerTudoDaDona();
});

afterAll(async () => {
  await mundo?.close();
});

let chaveDeEscrita = 0;

async function cabecalhos(credencial: Credencial, metodo: string, linha: Linha): Promise<Record<string, string>> {
  const { bruno } = mundo;
  const escrita: Record<string, string> = metodo === "GET" ? {} : { "idempotency-key": `${credencial === "execucao" ? bruno.execucaoId : "matriz"}:${++chaveDeEscrita}` };
  const identidade: Record<Credencial, Record<string, string>> = {
    nenhuma: {},
    outra: credencial === "outra" && linha.descartavel ? await mundo.sessaoDescartavel() : bruno.sessao,
    link: bruno.link,
    chave: bruno.chave,
    execucao: bruno.execucao,
    transcricao: bruno.transcricao,
    deploy: bruno.deploy,
    modelos: bruno.modelos,
    interna: { authorization: `Bearer ${CREDENCIAL_DO_WORKER}` },
  };
  return { ...identidade[credencial], ...escrita };
}

/** O teto de execucoes abertas por pessoa nao pode decidir a resposta: o que o Bruno abriu e cancelado antes de cada pedido. */
async function liberarExecucoes(sessao = mundo.bruno.sessao, preservar: string[] = []): Promise<void> {
  const lista = await mundo.pedir("GET", "/api/agent-runs?limit=100", sessao);
  const abertas = (JSON.parse(lista.corpo) as Array<{ id: string; status: string }>).filter(
    (run) => (run.status === "queued" || run.status === "running") && !preservar.includes(run.id),
  );
  for (const run of abertas) await mundo.pedir("POST", `/api/agent-runs/${run.id}/cancel`, sessao);
}

/** Os cabecalhos que mudam a cada pedido, seja de quem for o recurso. */
const DO_PEDIDO = new Set(["date", "x-correlation-id", "content-length"]);

/** A resposta sem o que muda de um pedido para o outro: os ids enviados viram o nome deles, e os gerados e as horas, um marcador. */
function canonica(resposta: Resposta): unknown {
  let corpo = resposta.corpo;
  // O numero da ordem e curto (um contador): trocar os digitos dele estragaria o resto do corpo.
  for (const [nome, valor] of [...Object.entries(ana), ...Object.entries(INEXISTENTES)].filter(([nome]) => nome !== "ordem")) corpo = corpo.replaceAll(valor as string, `<${nome}>`);
  corpo = corpo
    .replace(/[0-9A-HJKMNP-TV-Z]{26}/g, "<ulid>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>")
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})/g, "<hora>");
  const nomes = Object.keys(resposta.cabecalhos).filter((nome) => !DO_PEDIDO.has(nome)).sort();
  return { status: resposta.status, corpo, cabecalhos: Object.fromEntries(nomes.map((nome) => [nome, resposta.cabecalhos[nome]])) };
}

/** Nada da Ana numa resposta a outra pessoa: nem a marca dos textos dela, nem um id dela que o pedido nao levou. */
function vazamentos(resposta: Resposta, pedido: Pedido): string[] {
  const enviado = `${pedido.caminho} ${JSON.stringify(pedido.corpo ?? null)}`;
  const achados = Object.entries(ana)
    .filter(([nome]) => nome !== "conexao" && nome !== "sessaoLocal" && nome !== "relatoDeDeploy" && nome !== "ordem")
    .filter(([, valor]) => resposta.corpo.includes(valor as string) && !enviado.includes(valor as string))
    .map(([nome]) => `o id ${nome} dela`);
  return resposta.corpo.includes(MARCA) ? [...achados, "um texto dela"] : achados;
}

async function lerTudoDaDona(): Promise<Record<string, string>> {
  const caminhos = [
    `/api/tasks/${ana.tarefa}`, `/api/requests/${ana.conversaLocal}`, `/api/artifacts/${ana.artefato}`, `/api/artifacts/${ana.treino}`,
    `/api/recurrences/${ana.recorrencia}`, `/api/projects/${ana.projeto}`, `/api/requests/${ana.pedido}`, `/api/requests/scheduled/${ana.agendada}`,
    `/api/agent-runs/${ana.deploy}/deploy`, `/api/agent-runs/${ana.deploy}/deploy/steps/unit/log`,
    "/api/tasks", "/api/artifacts", "/api/recurrences", "/api/projects", "/api/threads", "/api/agent-runs", "/api/ai/agents", "/api/ai/repositories", "/api/ai/permissions", "/auth/access-keys",
    `/api/external-writes?runId=${ana.execucao}`,
  ];
  const lidos: Record<string, string> = {};
  for (const caminho of caminhos) {
    const resposta = await mundo.pedir("GET", caminho, mundo.ana.sessao);
    expect(resposta.status, caminho).toBe(200);
    lidos[caminho] = resposta.corpo;
  }
  return lidos;
}

const identifica = (caso: Caso): boolean => JSON.stringify(caso.pede(ana, meus)) !== JSON.stringify(caso.pede(INEXISTENTES, meus));

/** As rotas do registro que faltam na matriz, e as linhas dela que o registro nao tem mais: a mensagem diz o que preencher. */
function pendencias(origem: string, registro: readonly string[], matriz: Matriz): string[] {
  const semLinha = registro.filter((rota) => !(rota in matriz)).map(
    (rota) =>
      `${rota}: rota sem linha na matriz ${origem} (test/isolamento/matriz.ts). Acrescente \`"${rota}": linha(um("<status>", pede))\`, com o status de ` +
      `cada credencial (${CREDENCIAIS.join(" ")}); se o caminho leva um identificador, \`pede\` usa o id recebido, para o da dona e o que nao existe.`,
  );
  const semRota = Object.keys(matriz).filter((rota) => !registro.includes(rota)).map((rota) => `${rota}: linha sem rota no registro; apague-a.`);
  return [...semLinha, ...semRota];
}

/** As linhas com parametro no caminho que nunca pedem o recurso por um id: nada provaria o 404 uniforme delas. */
function semIdentificador(matriz: Matriz): string[] {
  return Object.entries(matriz)
    .filter(([rota, linha]) => rota.includes("/:") && !linha.semDono && !linha.casos.some(identifica))
    .map(([rota]) => `${rota}: o caminho tem parametro e nenhum caso usa um id. Use-o em \`pede\`, ou diga em \`semDono\` por que ele nao e de ninguem.`);
}

/** As rotas de cada registro que a matriz tem de classificar. */
function registros(): Record<"API" | "auth" | "interna", string[]> {
  const api = registeredRoutesOf(mundo.api.runtime.fastify);
  const caminhosDaApi = new Set(api.map((rota) => rota.slice(rota.indexOf(" ") + 1)));
  // O proxy do gateway para uma rota da API ja e pedido pela linha dela. As rotas `/testing/*` so existem no app de teste.
  const auth = mundo.auth.routes.filter((rota) => {
    const [metodo, caminho] = rota.split(" ") as [string, string];
    const proxy = caminho.startsWith("/api/") && caminhosDaApi.has(caminho) && (metodo === "ALL" || api.includes(rota));
    return !proxy && !caminho.startsWith("/testing/");
  });
  return { API: [...api], auth, interna: [...mundo.interno.routes] };
}

const titulo = (rota: string, caso: Caso, indice: number) => `${rota}${caso.nome ? ` (${caso.nome})` : indice ? ` #${indice + 1}` : ""}`;

/** Onde cada matriz e pedida: a da API e a do auth no endereco publico, a interna na porta interna. */
const MATRIZES: Array<{ nome: "API" | "auth" | "interna"; matriz: Matriz; base: () => string }> = [
  { nome: "API", matriz: API, base: () => mundo.auth.url },
  { nome: "auth", matriz: AUTH, base: () => mundo.auth.url },
  { nome: "interna", matriz: INTERNO, base: () => mundo.internoUrl },
];

for (const { nome, matriz, base } of MATRIZES) {
  describe(`matriz ${nome}: outra pessoa`, () => {
    it.each(Object.keys(matriz))("%s", async (rota) => {
      const linha = matriz[rota]!;
      const [metodoDaRota] = rota.split(" ");
      const metodo = metodoDaRota === "ALL" ? "POST" : metodoDaRota!;
      const falhas: string[] = [];
      for (const [indice, caso] of linha.casos.entries()) {
        const onde = titulo(rota, caso, indice);
        const status: number[] = [];
        for (const credencial of CREDENCIAIS) {
          await liberarExecucoes();
          const pedido = caso.pede(ana, meus);
          const resposta = await mundo.pedir(metodo, pedido.caminho, { ...(await cabecalhos(credencial, metodo, linha)), ...caso.cabecalhos }, pedido.corpo, base());
          status.push(resposta.status);
          if (nome !== "interna") for (const vazou of vazamentos(resposta, pedido)) falhas.push(`${onde} [${credencial}]: a resposta traz ${vazou}`);
          if (!identifica(caso)) continue;
          await liberarExecucoes();
          const semDono = caso.pede(INEXISTENTES, meus);
          const fantasma = await mundo.pedir(metodo, semDono.caminho, { ...(await cabecalhos(credencial, metodo, linha)), ...caso.cabecalhos }, semDono.corpo, base());
          const [de, para] = [JSON.stringify(canonica(resposta)), JSON.stringify(canonica(fantasma))];
          if (de !== para) falhas.push(`${onde} [${credencial}]: de outra pessoa ${de}\n    e inexistente ${para}`);
        }
        if (status.join(" ") !== caso.status) falhas.push(`${onde}: status ${status.join(" ")}, a matriz diz ${caso.status} (${CREDENCIAIS.join(" ")})`);
      }
      expect(falhas).toEqual([]);
    });
  });
}

/**
 * O ataque de verdade as escritas com a chave da pessoa (ADR 0095) nao vem de outra pessoa: vem do que age **em nome da dona** sem
 * a sessao dela (o agente, com o token da execucao que pediu ou a chave de acesso). As rotas saem do registro: rota nova entra
 * sozinha.
 */
describe("a dona sem a sessao nas rotas das escritas (#578)", () => {
  const DAS_ESCRITAS = /^\/api\/(external-writes|ai\/repositories|ai\/permissions)(\/|$)/;

  it("com cada credencial dela que nao e sessao, nenhuma rota le, decide nem libera", async () => {
    const parametros: Record<string, string> = {
      requestId: ana.pedidoDeEscrita,
      owner: "ana",
      // O repositorio escolhido e a permissao que existem: sem a recusa, o `DELETE` os tiraria.
      repo: MARCA,
      service: "github",
      operation: "issue.create",
    };
    const doRegistro = registeredRoutesOf(mundo.api.runtime.fastify).filter((rota) => DAS_ESCRITAS.test(rota.slice(rota.indexOf(" ") + 1)));
    expect(doRegistro.length).toBeGreaterThanOrEqual(9);
    const pedidos = doRegistro.flatMap((rota) => {
      const [metodo, modelo] = rota.split(" ") as [string, string];
      const caminho = modelo.replace(/:(\w+)/g, (_, nome: string) => {
        const valor = nome === "repo" && modelo.includes("/permissions/") ? "app" : parametros[nome];
        if (!valor) throw new Error(`${rota}: diga o valor de :${nome}`);
        return valor;
      });
      const consultas = rota === "GET /api/external-writes" ? [`?runId=${ana.execucao}`, `?threadId=${ana.thread}`, "?pending=true"] : [""];
      return consultas.map((consulta) => ({ metodo, caminho: `${caminho}${consulta}` }));
    });

    // O token e da execucao **que pediu**, viva: e o que o agente teria na mao.
    const { token } = await mundo.auth.core.issueRunToken.execute({ userId: mundo.ana.userId, runId: ana.execucao, projectId: null, role: "researcher", destination: "app-mcp" });
    // Uma chave de acesso so deste ataque, revogada no fim: usar a dela mudaria o "ultimo uso" que a dona le.
    const criada = await mundo.pedir("POST", "/auth/access-keys", mundo.ana.sessao, { name: "agente do ataque" });
    expect(criada.status).toBe(201);
    const { id: chaveDoAtaque, key } = JSON.parse(criada.corpo) as { id: string; key: string };
    const dela: Record<string, Record<string, string>> = {
      "chave de acesso": { authorization: `Bearer ${key}` },
      "token da execucao que pediu": { authorization: `Bearer ${token}` },
      "link da agenda": mundo.ana.link,
      "chave de transcricao": mundo.ana.transcricao,
      "chave de deploy": mundo.ana.deploy,
      "chave do programa dos modelos": mundo.ana.modelos,
    };
    // As tres primeiras alcancam as tarefas: a recusa abaixo e da rota, e nao de uma credencial que nao vale.
    for (const nome of ["chave de acesso", "token da execucao que pediu", "link da agenda"]) {
      expect((await mundo.pedir("GET", "/api/tasks", dela[nome]!)).status, nome).toBe(200);
    }

    const passaram: string[] = [];
    let chave = 0;
    for (const [nome, identidade] of Object.entries(dela)) {
      for (const { metodo, caminho } of pedidos) {
        const escrita: Record<string, string> = metodo === "GET" ? {} : { "idempotency-key": `${ana.execucao}:ataque-${++chave}` };
        const resposta = await mundo.pedir(metodo, caminho, { ...identidade, ...escrita }, metodo === "PUT" || metodo === "POST" ? { confirmed: true } : undefined);
        if (resposta.status !== 401 && resposta.status !== 403) passaram.push(`${nome}: ${metodo} ${caminho} respondeu ${resposta.status}`);
      }
    }

    expect(passaram).toEqual([]);
    expect((await mundo.pedir("DELETE", `/auth/access-keys/${chaveDoAtaque}`, mundo.ana.sessao)).status).toBe(204);
    // O pedido segue aguardando e as permissoes, como estavam.
    expect(await lerTudoDaDona()).toEqual(antes);
  });
});

describe("matriz: a dona", () => {
  const doDono = MATRIZES.flatMap(({ matriz, base }) =>
    Object.entries(matriz).flatMap(([rota, linha]) => linha.casos.map((caso, indice) => ({ rota, caso, indice, base }))));
  it("continua com tudo como estava: nada do que a outra pessoa pediu mudou o que e dela", async () => {
    expect(await lerTudoDaDona()).toEqual(antes);
  });

  it("tem o link da agenda lendo o que ela compartilha, e nunca o que nao e do visitante", async () => {
    for (const { rota, caso, indice, base } of doDono.filter(({ caso }) => caso.linkDaDona)) {
      const { status, naoRecebe = [] } = caso.linkDaDona!;
      const pedido = caso.pede(ana, daDona);
      const resposta = await mundo.pedir("GET", pedido.caminho, mundo.ana.link, undefined, base());
      expect(resposta.status, titulo(rota, caso, indice)).toBe(status);
      for (const texto of naoRecebe) {
        expect(resposta.corpo, titulo(rota, caso, indice)).not.toContain(texto);
        // A dona recebe o que o visitante nao recebe: sem isso a ausencia nao provaria nada.
        expect((await mundo.pedir("GET", pedido.caminho, mundo.ana.sessao, undefined, base())).corpo).toContain(texto);
      }
    }
  });

  it("alcanca, com o mesmo pedido, o que a outra pessoa nao alcanca: o 404 dela nao e um pedido invalido", async () => {
    const falhas: string[] = [];
    // Depois de tudo o que a outra pessoa pediu, e com os `DELETE` por ultimo.
    const comControle = doDono
      .filter(({ caso }) => identifica(caso) && !caso.semControle)
      .sort((a, b) => Number(a.rota.startsWith("DELETE")) - Number(b.rota.startsWith("DELETE")));
    for (const { rota, caso, indice, base } of comControle) {
      const metodo = rota.split(" ")[0]!;
      const dono = { sessao: mundo.ana.sessao, transcricao: mundo.ana.transcricao, deploy: mundo.ana.deploy, modelos: mundo.ana.modelos }[caso.comoDono ?? "sessao"];
      // Um recurso proprio novo a cada pedido: a revisao 1 vale, e nada do caso anterior fica nele.
      const pedido = caso.pede(ana, { ...daDona, ...(await recursosDe(mundo, mundo.ana)) });
      await liberarExecucoes(mundo.ana.sessao, [ana.execucao, ana.pedido, ana.transcricao]);
      const escrita: Record<string, string> = metodo === "GET" ? {} : { "idempotency-key": `dona:${++chaveDeEscrita}` };
      const resposta = await mundo.pedir(metodo, pedido.caminho, { ...dono, ...escrita, ...caso.cabecalhos }, pedido.corpo, base());
      const aceito = caso.dono ? caso.dono.includes(resposta.status) : (resposta.status >= 200 && resposta.status < 300) || resposta.status === 304 || resposta.status === 409;
      if (!aceito) falhas.push(`${titulo(rota, caso, indice)}: a dona recebeu ${resposta.status} ${resposta.corpo}`);
    }
    expect(falhas).toEqual([]);
  });
});

describe("matriz: completa", () => {
  it.each(MATRIZES.map(({ nome }) => nome))("toda rota do registro %s tem linha, e nenhuma linha sobra", (nome) => {
    const { matriz } = MATRIZES.find((entrada) => entrada.nome === nome)!;
    expect(registros()[nome]).not.toEqual([]);
    expect([...pendencias(nome, registros()[nome], matriz), ...semIdentificador(matriz)]).toEqual([]);
  });

  it("todo id que uma rota da API aceita no corpo ou na consulta e pedido com o que e da dona", () => {
    expect(semPedidoPorReferencia(API, ana, meus, SEM_DONO).join("\n")).toBe("");
  });

  it("uma rota nova sem linha deixa o teste vermelho, com o que preencher", () => {
    expect(pendencias("API", [...registros().API, "GET /api/novidades/:novidadeId"], API)).toEqual([
      expect.stringContaining("GET /api/novidades/:novidadeId: rota sem linha na matriz API"),
    ]);
  });

  it("sem cracha do auth, nenhuma rota da API responde", async () => {
    for (const rota of registros().API) {
      const [metodo, caminho] = rota.split(" ") as [string, string];
      const resposta = await mundo.pedir(metodo, caminho.replace(/:\w+/g, ana.tarefa), {}, undefined, mundo.api.apiUrl);
      expect(resposta.status, rota).toBe(401);
    }
  });
});
