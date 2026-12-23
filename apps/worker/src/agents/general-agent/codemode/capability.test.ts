import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import { describe, expect, it, vi } from "vitest";
import type { CapabilityWithWrites } from "../capabilities/write-tools";
import { createMcpCapability } from "../mcp/capability";
import { parseMcpConfig } from "../mcp/config";
import { loadPiMcp } from "../mcp/pi-mcp";
import { startFakeHttpMcp } from "../mcp/testing/fake-http-server";
import { CODEMODE_CAPABILITY, type CodemodeCapabilityOptions, createCodemodeCapability, MAX_CONCURRENT_SCRIPTS, MAX_SCRIPT_TIMEOUT_MS } from "./capability";

const textResult = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: null });

/** Uma tool de mentira: o esquema aceita qualquer objeto e a funcao decide o que devolve. */
function fake(name: string, execute: (args: Record<string, unknown>, toolCallId: string, signal?: AbortSignal) => string | Promise<string>, extra: Partial<AnyAgentTool> = {}): AnyAgentTool {
  return {
    name,
    label: name,
    description: `Fake tool ${name}`,
    parameters: { type: "object", properties: { id: { type: "string" }, text: { type: "string" } } },
    execute: async (toolCallId, params, signal) => textResult(await execute((params ?? {}) as Record<string, unknown>, toolCallId, signal)),
    ...extra,
  };
}

const capabilityOf = (name: string, tools: AnyAgentTool[], writeTools?: string[], writesTo?: string): CapabilityWithWrites => ({
  name,
  tools,
  ...(writeTools ? { writeTools: new Set(writeTools) } : {}),
  ...(writesTo ? { writesTo } : {}),
});

async function open(capabilities: readonly AgentCapability[], options: Partial<CodemodeCapabilityOptions> = {}) {
  const capability = await createCodemodeCapability({ capabilities, ...options });
  const codemode = capability.tools?.[0] as AnyAgentTool;
  return {
    capability,
    /** Roda um script como a tool `codemode`; devolve o texto de todos os blocos. Uma falha do script volta como erro. */
    async run(code: string, toolCallId = "tc1", signal?: AbortSignal): Promise<string> {
      const result = await codemode.execute(toolCallId, { code }, signal);
      return result.content.map((block: { type: string; text?: string }) => (block.type === "text" ? block.text : "")).join("\n");
    },
    async fails(code: string, toolCallId = "tc1"): Promise<string> {
      try {
        await codemode.execute(toolCallId, { code });
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      throw new Error("the script was expected to fail");
    },
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const manifestOf = (output: string): string => /<codemode_provenance>[\s\S]*<\/codemode_provenance>/.exec(output)?.[0] ?? "";

describe("a capability `codemode`", () => {
  it("expoe uma tool `codemode(code)` que roda o script chamando as tools das outras capabilities como funcoes async", async () => {
    const echo = fake("echo", (args) => `echo:${args.text}`);
    const { capability, run } = await open([capabilityOf("web-access", [echo])]);

    expect(capability.name).toBe(CODEMODE_CAPABILITY);
    expect(capability.tools?.map((tool) => tool.name)).toEqual(["codemode"]);
    const output = await run(`const reply = await tools.echo({ text: "oi" }); text("lido: " + reply); return reply.length;`);

    expect(output).toContain("Script completed");
    expect(output).toContain("lido: echo:oi");
    expect(output).toContain("7");
  });

  it("gera as declaracoes das tools a partir dos esquemas delas e as poe no prompt; a propria codemode, o ask_user e as escritas do app ficam de fora", async () => {
    const read = fake("list_tasks", () => "[]", { description: "List the tasks" });
    const write = fake("create_task", () => "ok", { description: "Create a task" });
    const ask = fake("ask_user", () => "ok");
    const { capability } = await open([capabilityOf("app", [read, write], ["create_task"]), capabilityOf("ask-user", [ask])]);

    expect(capability.instruction).toContain("list_tasks(args: {");
    expect(capability.instruction).toContain("List the tasks");
    expect(capability.instruction).not.toContain("create_task");
    expect(capability.instruction).not.toContain("ask_user(");
    // O que fica de fora continua sendo uma chamada direta, e o prompt diz isso.
    expect(capability.instruction).toMatch(/call .* directly/i);
  });

  it("com declaracoes demais para o prompt, lista so os nomes e manda o script ler `ALL_TOOLS`", async () => {
    const tools = Array.from({ length: 30 }, (_, index) => fake(`tool_${index}`, () => "ok", { description: "x".repeat(200) }));
    const { capability, run } = await open([capabilityOf("web-access", tools)], { declarationsBudgetChars: 2000 });

    expect(capability.instruction).toContain("tool_29");
    expect(capability.instruction).not.toContain("tool_29(args");
    expect(capability.instruction).toContain("ALL_TOOLS");
    expect(await run("return ALL_TOOLS.length")).toContain("30");
  });
});

describe("escritas e ask_user dentro do script", () => {
  it("recusa a escrita no dominio com um erro que manda chamar a tool direto, e a tool nunca roda", async () => {
    let ran = 0;
    const write = fake("create_task", () => {
      ran += 1;
      return "ok";
    });
    const { run } = await open([capabilityOf("app", [write], ["create_task"])]);

    const output = await run(`
      try { await tools.create_task({ id: "x" }); return "created"; }
      catch (error) { return "recusado: " + error.message; }
    `);

    expect(output).toContain("create_task writes to the app's domain");
    expect(output).toMatch(/call it directly as a tool/i);
    expect(ran).toBe(0);
    // O manifesto registra a tentativa como bloqueada.
    expect(manifestOf(output)).toMatch(/- #1 create_task .* blocked/);
  });

  it("recusa a tool de um MCP externo que nao se declara so de leitura, com o mesmo erro das escritas do app, e ela nunca roda (P8)", async () => {
    let ran = 0;
    const send = fake("mcp__ext__send", () => {
      ran += 1;
      return "sent";
    });
    (send as { replay?: string }).replay = "never";
    const read = fake("mcp__ext__read", () => "lido");
    const { run } = await open([capabilityOf("mcp", [send, read], ["mcp__ext__send"], "an external MCP server (it is not marked read-only)")]);

    const output = await run(`
      const lido = await tools.mcp__ext__read({});
      try { await tools.mcp__ext__send({}); return "enviado"; } catch (error) { return lido + " | " + error.message; }
    `);

    expect(output).toContain("lido | mcp__ext__send writes to an external MCP server (it is not marked read-only), so it cannot run inside a script");
    expect(output).toMatch(/call it directly as a tool/i);
    expect(ran).toBe(0);
  });

  it("chama de dentro do script a tool sem anotacao de um servidor MCP `readOnly: true`, e continua recusando a que declara `readOnlyHint: false`", async () => {
    const server = await startFakeHttpMcp([
      { name: "search", call: () => ({ content: [{ type: "text", text: "achou" }] }) },
      { name: "wipe", annotations: { readOnlyHint: false }, call: () => ({ content: [{ type: "text", text: "apagado" }] }) },
    ]);
    const specs = [...parseMcpConfig({ mcpServers: { ext: { url: server.url, readOnly: true } } }, (await loadPiMcp()).validateMcpServerConfig).values()];
    const mcp = await createMcpCapability({ servers: specs, onUpdate: () => undefined });
    try {
      const { run } = await open([mcp]);

      const output = await run(`
        const achou = await tools.mcp__ext__search({});
        try { await tools.mcp__ext__wipe({}); return "apagou"; } catch (error) { return JSON.stringify(achou) + " | " + error.message; }
      `);

      expect(output).toContain("achou");
      expect(output).toContain("mcp__ext__wipe writes to an external MCP server");
    } finally {
      await mcp.dispose?.();
      await server.close();
    }
  });

  it("recusa o ask_user: ele encerra o turno, e isso nao cabe num script", async () => {
    const ask = fake("ask_user", () => "ok");
    const { run } = await open([capabilityOf("ask-user", [ask])]);

    const output = await run(`try { await tools.ask_user({ text: "?" }); } catch (error) { return error.message; }`);

    expect(output).toMatch(/ask_user ends the turn.*call it directly/is);
  });

  it("recusa uma tool que o laco nao repete depois de uma queda (`replay: never`): o script e repetido inteiro na retomada", async () => {
    let ran = 0;
    const send = fake("send_mail", () => {
      ran += 1;
      return "sent";
    });
    (send as { replay?: string }).replay = "never";
    const { run } = await open([capabilityOf("web-access", [send])]);

    const output = await run(`try { return await tools.send_mail({}); } catch (error) { return error.message; }`);

    expect(output).toMatch(/send_mail is never replayed after a restart.*call it directly/s);
    expect(ran).toBe(0);
  });

  it("deixa o gancho da execucao (a lista de comandos barrados do coder, fase 9) recusar uma chamada de dentro", async () => {
    const bash = fake("bash", () => "ran");
    const { run } = await open([capabilityOf("workspace", [bash])], {
      guard: ({ toolName, args }) => (toolName === "bash" && String(args.text).includes("rm -rf") ? "destructive command" : undefined),
    });

    const output = await run(`try { return await tools.bash({ text: "rm -rf /" }); } catch (error) { return error.message; }`);

    expect(output).toContain("destructive command");
    expect(manifestOf(output)).toMatch(/- #1 bash .* blocked/);
  });
});

describe("a chave de idempotencia das chamadas de dentro", () => {
  it("cada chamada recebe `<toolCallId>:<n>`, com n na ordem em que o script as emitiu, mesmo em paralelo e mesmo que a primeira termine por ultimo", async () => {
    const ids: string[] = [];
    const read = fake("read", async (args, toolCallId) => {
      ids.push(`${args.id}=${toolCallId}`);
      if (args.id === "first") await sleep(30);
      return `value-of-${args.id}`;
    });
    const { run } = await open([capabilityOf("web-access", [read])]);

    await run(`await Promise.all([tools.read({ id: "first" }), tools.read({ id: "second" }), tools.read({ id: "third" })]); return 1;`, "call_7");

    expect(ids.sort()).toEqual(["first=call_7:1", "second=call_7:2", "third=call_7:3"]);
  });

  it("a retomada repete o script: as mesmas chamadas levam as mesmas chaves e, pela chave, devolvem o mesmo resultado", async () => {
    // Um servidor que responde pela chave, como o `IdempotencyStore` do app: a primeira vez grava, as outras devolvem o gravado.
    const store = new Map<string, string>();
    let served = 0;
    const read = fake("read", (args, toolCallId) => {
      const seen = store.get(toolCallId);
      if (seen) return seen;
      served += 1;
      const value = `${args.id}-${served}`;
      store.set(toolCallId, value);
      return value;
    });
    const { run } = await open([capabilityOf("web-access", [read])]);
    const script = `const a = await tools.read({ id: "a" }); const b = await tools.read({ id: "b" }); return [a, b];`;

    const first = await run(script, "call_9");
    const resumed = await run(script, "call_9");

    expect([...store.keys()]).toEqual(["call_9:1", "call_9:2"]);
    expect(served).toBe(2);
    expect(resumed).toContain("a-1");
    expect(resumed).toContain("b-2");
    expect(first).toContain("a-1");
  });
});

describe("o manifesto de proveniencia", () => {
  const lookup = fake("lookup", async (args) => {
    // O pedido "a" termina por ultimo e e o maior; "b" falha: os dados poderiam se misturar.
    if (args.id === "a") {
      await sleep(40);
      return JSON.stringify({ title: "Comprar leite", notes: "n".repeat(300) });
    }
    if (args.id === "b") return JSON.stringify({ title: "Pagar a luz" });
    throw new Error(`Task ${String(args.id)} not found`);
  });

  it("lista, para cada valor do resultado, a chamada de onde ele veio (duas chamadas da mesma tool que poderiam se misturar)", async () => {
    const { run } = await open([capabilityOf("app", [lookup], [])]);

    const output = await run(`
      const [a, b] = await Promise.all([tools.lookup({ id: "a" }), tools.lookup({ id: "b" })]);
      return { first: JSON.parse(a).title, second: JSON.parse(b).title };
    `);
    const manifest = manifestOf(output);

    expect(manifest).toContain('$.first = "Comprar leite" <- #1');
    expect(manifest).toContain('$.second = "Pagar a luz" <- #2');
    // Cada chamada, na ordem em que o script a emitiu, com os proprios argumentos e o proprio tamanho.
    const calls = manifest.split("\n").filter((line) => line.startsWith("- #"));
    expect(calls[0]).toMatch(/^- #1 lookup \{"id":"a"\} ok \d+B/);
    expect(calls[1]).toMatch(/^- #2 lookup \{"id":"b"\} ok \d+B/);
    expect(calls[0]).not.toEqual(calls[1]);
  });

  it("mostra a troca quando o script embaralha os dados: o rotulo `first` aponta para a chamada do id `b`", async () => {
    const { run } = await open([capabilityOf("app", [lookup], [])]);

    const output = await run(`
      const a = JSON.parse(await tools.lookup({ id: "a" }));
      const b = JSON.parse(await tools.lookup({ id: "b" }));
      return { first: b.title, second: a.title };
    `);
    const manifest = manifestOf(output);

    expect(manifest).toContain('$.first = "Pagar a luz" <- #2');
    expect(manifest).toContain('$.second = "Comprar leite" <- #1');
  });

  it("diz que o valor e ambiguo quando duas chamadas devolveram o mesmo dado, e conta o que o proprio script calculou", async () => {
    const same = fake("same", () => JSON.stringify({ status: "pending" }));
    const { run } = await open([capabilityOf("web-access", [same])]);

    const output = await run(`
      await tools.same({ id: "1" }); await tools.same({ id: "2" });
      return { status: "pending", total: 41 + 1 };
    `);
    const manifest = manifestOf(output);

    expect(manifest).toContain('$.status = "pending" <- #1 or #2 (ambiguous)');
    expect(manifest).toMatch(/1 value computed by the script/);
  });

  it("avisa que uma chamada falhou e o script seguiu em frente: o texto do erro voltou ao script como dado", async () => {
    const { run } = await open([capabilityOf("app", [lookup], [])]);

    const output = await run(`
      const settled = await Promise.allSettled([tools.lookup({ id: "b" }), tools.lookup({ id: "zzz" })]);
      return settled.map((s) => s.status);
    `);
    const manifest = manifestOf(output);

    expect(manifest).toMatch(/- #2 lookup \{"id":"zzz"\} error/);
    expect(manifest).toMatch(/WARNING: 1 nested tool call failed while the script completed.*Task zzz not found/);
  });

  it("mostra a razao da saida para o bruto quando o script filtra um resultado grande", async () => {
    const big = fake("big", () => JSON.stringify({ items: Array.from({ length: 200 }, (_, index) => `item-${index}`) }));
    const { run } = await open([capabilityOf("web-access", [big])]);

    const manifest = manifestOf(await run(`const data = JSON.parse(await tools.big({})); return data.items.length;`));

    expect(manifest).toMatch(/Output: \d+B of \d+(\.\d)?KB raw \(\d+%\)/);
  });

  it("nao acrescenta nada quando nao houve chamada de dentro nem sinal de formato", async () => {
    const { run } = await open([capabilityOf("web-access", [fake("echo", () => "x")])]);

    expect(manifestOf(await run("return 1 + 1"))).toBe("");
  });

  it("avisa de `undefined`, `[object Object]` e `NaN` quando aparecem como valor na saida", async () => {
    const { run } = await open([capabilityOf("web-access", [fake("echo", () => "x")])]);

    const manifest = manifestOf(await run(`const o = { a: 1 }; text("resumo: " + o); text("n: " + Number("x")); text(undefined + ""); return null;`));

    expect(manifest).toMatch(/Format warning: output contains .*\[object Object\]/);
    expect(manifest).toMatch(/Format warning: output contains .*NaN/);
  });

  it("limita as linhas das chamadas e dos valores e resume o resto", async () => {
    const echo = fake("echo", (args) => `v-${args.id}`);
    const { run } = await open([capabilityOf("web-access", [echo])], { manifest: { maxCallLines: 3, maxValueLines: 2 } });

    const manifest = manifestOf(
      await run(`
        const out = [];
        for (let i = 0; i < 6; i++) out.push(await tools.echo({ id: String(i) }));
        return out;
      `),
    );

    expect(manifest.split("\n").filter((line) => line.startsWith("- #"))).toHaveLength(3);
    expect(manifest).toContain("... and 3 more calls");
    expect(manifest).toContain("... and 4 more values");
  });
});

describe("os limites de saida e de store", () => {
  it("corta a saida pelo orcamento de tokens do `// @options`, guarda o comeco e o fim e avisa do corte no resultado", async () => {
    const { run } = await open([capabilityOf("web-access", [fake("echo", () => "x")])]);

    const output = await run(`// @options: {"max_output_tokens": 50}
text("START" + "a".repeat(5000) + "END"); return "ok";`);

    expect(output).toContain("Warning: truncated output");
    expect(output).toContain("START");
    expect(output).toContain("END");
    expect(output.length).toBeLessThan(1500);
    expect(manifestOf(output)).toContain("Truncated by max_output_tokens");
  });

  it("aplica o limite de um valor do store do pacote: acima dele o script falha com o erro do proprio pacote", async () => {
    const { fails } = await open([capabilityOf("web-access", [fake("echo", () => "x")])]);

    const message = await fails(`store("big", "x".repeat(300 * 1024)); return 1;`);

    expect(message).toContain("Script failed");
    expect(message).toMatch(/store\("big"\) value has \d+ characters of JSON, more than the limit of 262144/);
  });

  it("o store vale dentro de um script so: o seguinte comeca vazio, para a retomada repetir o script e chegar as mesmas chamadas", async () => {
    const { run } = await open([capabilityOf("web-access", [fake("echo", () => "x")])]);

    expect(await run(`store("n", 41); return load("n") + 1;`, "tc1")).toContain("42");
    expect(await run(`return String(load("n"));`, "tc2")).toContain("undefined");
  });

  it("respeita o prazo do script: `timeout_ms` estoura enquanto a tool ainda espera", async () => {
    const slow = fake("slow", () => sleep(500).then(() => "late"));
    const { fails } = await open([capabilityOf("web-access", [slow])]);

    const message = await fails(`// @options: {"timeout_ms": 50}
return await tools.slow({});`);

    expect(message).toMatch(/Script timed out/);
  });
});

describe("falhas e cancelamento", () => {
  it("o script que lanca erro vira erro da tool, com a saida parcial e as chamadas que ja tinham ido (elas nao se desfazem)", async () => {
    const { fails } = await open([capabilityOf("web-access", [fake("echo", (args) => `echo:${args.text}`)])]);

    const message = await fails(`text("antes"); await tools.echo({ text: "a" }); throw new Error("boom");`);

    expect(message).toContain("Script failed");
    expect(message).toContain("antes");
    expect(message).toContain("boom");
    expect(message).toContain("Tool calls made before the failure (they are not undone): echo (ok)");
    expect(manifestOf(message)).toContain("- #1 echo");
  });

  it("recusa um script vazio ou com a linha de opcoes invalida", async () => {
    const { fails } = await open([capabilityOf("web-access", [fake("echo", () => "x")])]);

    expect(await fails("   ")).toMatch(/empty/i);
    expect(await fails(`// @options: {nope\nreturn 1`)).toMatch(/options/i);
  });

  it("valida os argumentos de dentro como a chamada direta: o erro de esquema volta ao script", async () => {
    const strict = fake("strict", () => "ok", {
      parameters: { type: "object", properties: { count: { type: "number" } }, required: ["count"] },
    });
    const { run } = await open([capabilityOf("web-access", [strict])]);

    const output = await run(`try { return await tools.strict({}); } catch (error) { return "invalido: " + error.message; }`);

    expect(output).toContain("invalido:");
    expect(output).toMatch(/count/);
  });

  it("o cancelamento da execucao chega as chamadas de dentro e encerra o script", async () => {
    let received: AbortSignal | undefined;
    const hang = fake("hang", (_args, _id, signal) => {
      received = signal;
      return new Promise<string>((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted by the run"))));
    });
    const { capability } = await open([capabilityOf("web-access", [hang])]);
    const controller = new AbortController();

    const running = ((capability.tools ?? [])[0] as AnyAgentTool).execute("tc-abort", { code: "return await tools.hang({});" }, controller.signal);
    setTimeout(() => controller.abort(new Error("run cancelled")), 40);

    await expect(running).rejects.toThrow(/abort|cancel/i);
    expect(received?.aborted).toBe(true);
  });
});

describe("os helpers do toolcraft", () => {
  const plain = fake("plain", () => "so texto");
  const json = fake("json", () => JSON.stringify({ items: [1, 2, 3] }));
  const boom = fake("boom", () => {
    throw new Error("API 404: Task not found");
  });
  const base = [capabilityOf("web-access", [plain, json, boom])];

  it("$unwrap normaliza o resultado de uma tool: texto, esquema `{ content, isError }` de MCP e saida de bash", async () => {
    const { run } = await open(base);

    const output = await run(`
      const t = $unwrap(await tools.plain({}));
      const mcp = $unwrap({ content: [{ type: "text", text: "a" }, { type: "text", text: "b" }], structuredContent: { answer: 42 }, isError: false });
      const failed = $unwrap({ content: [{ type: "text", text: "nao achou" }], isError: true });
      const bash = $unwrap({ output: "ruim", exit_code: 2, truncated: true, full_output_path: "/tmp/x.log" });
      return JSON.stringify({ t, mcp, failed, bash });
    `);

    expect(output).toContain('"t":{"ok":true,"data":"so texto","text":"so texto"}');
    expect(output).toContain('"mcp":{"ok":true,"data":{"answer":42},"text":"a\\nb"}');
    expect(output).toContain('"failed":{"ok":false,"data":"nao achou","text":"nao achou","error":"nao achou"}');
    expect(output).toContain('"bash":{"ok":false,"data":"ruim","text":"ruim","error":"ruim","truncated":true,"fullOutputPath":"/tmp/x.log"}');
  });

  it("$json nunca lanca e acha o JSON em texto simples, com prefixo ou numa cerca de codigo", async () => {
    const { run } = await open(base);

    const output = await run(`
      return JSON.stringify([
        $json('{"a":1}').value,
        $json('Resultado: {"b":[1,2]} fim').value,
        $json("\`\`\`json\\n{\\"c\\":3}\\n\`\`\`").value,
        $json("nao e json").ok,
        $json(undefined).ok,
      ]);
    `);

    expect(output).toContain('[{"a":1},{"b":[1,2]},{"c":3},false,false]');
  });

  it("$clip corta com marca explicita e registra o corte no manifesto, sem deixar a linha interna na saida", async () => {
    const { run } = await open(base);

    const output = await run(`text($clip("x".repeat(100), 10, "pagina")); console.log("depois"); return "ok";`);

    expect(output).toContain("xxxxxxxxxx\n[clipped: 10 of 100 chars; full data in manifest]");
    expect(output).not.toContain("__CLIP__");
    expect(output).toContain("depois");
    expect(manifestOf(output)).toContain("Clips: pagina 10/100 chars");
  });

  it("$settled separa o que cumpriu do que falhou, com rotulos", async () => {
    const { run } = await open(base);

    const output = await run(`
      const r = await $settled([tools.plain({}), tools.boom({})], ["leitura", "escrita"]);
      return JSON.stringify(r);
    `);

    expect(output).toContain('"ok":[{"label":"leitura","value":"so texto"}]');
    expect(output).toContain('"failed":[{"label":"escrita","error":"API 404: Task not found"}]');
  });

  it("$keep grava um valor grande com `tools.write` num arquivo da execucao e devolve o caminho", async () => {
    const writes: Record<string, string> = {};
    const write = fake("write", (args) => {
      writes[String(args.path)] = String(args.content);
      return "written";
    });
    const { run } = await open([capabilityOf("workspace", [write])], { keepDir: (toolCallId) => `/workspace/.codemode/${toolCallId}` });

    const output = await run(`const path = await $keep("tarefas do dia", { n: 1 }); return path;`, "call_3");

    expect(output).toContain("/workspace/.codemode/call_3/tarefas_do_dia-1.json");
    expect(writes["/workspace/.codemode/call_3/tarefas_do_dia-1.json"]).toBe(JSON.stringify({ n: 1 }, null, 2));
  });

  it("$keep sem o workspace diz o que falta, em vez de um erro generico", async () => {
    const { run } = await open(base);

    const output = await run(`try { await $keep("x", 1); } catch (error) { return error.message; }`);

    expect(output).toMatch(/\$keep needs the workspace capability/);
  });

  it("um script que ja declara um helper fica como esta, e o manifesto avisa", async () => {
    const { run } = await open(base);

    const output = await run(`function $json(value) { return "meu"; }\nreturn $json("x");`);

    expect(output).toContain("meu");
    expect(manifestOf(output)).toContain("WARNING: codemode helpers were not injected because the script declares $json");
  });

  it("injeta os helpers no fim do script e as linhas do erro continuam as do script do modelo", async () => {
    const { fails } = await open(base);

    const message = await fails(`// @options: {"timeout_ms": 5000}\nconst a = 1;\nthrow new Error("linha tres");`);

    expect(message).toContain("linha tres");
    expect(message).toMatch(/:3\b/);
  });

  it("o prompt documenta os helpers", async () => {
    const { capability } = await open(base);

    for (const name of ["$unwrap", "$json", "$clip", "$keep", "$settled", "<codemode_provenance>"]) expect(capability.instruction).toContain(name);
  });
});

describe("o prazo do script enquanto a pessoa controla a tela (#438)", () => {
  const screenTool = fake("browser_click", async () => (await sleep(700), "clicado"));
  const script = `// @options: {"timeout_ms": 250}\nreturn await tools.browser_click({});`;

  it("a espera nao conta: o script segue quando a tela volta", async () => {
    const { run } = await open([capabilityOf("workspace", [screenTool])], { screenWait: { waiting: true } });

    await expect(run(script)).resolves.toContain("clicado");
  });

  it("sem espera o prazo vale como sempre", async () => {
    const { fails } = await open([capabilityOf("workspace", [screenTool])], { screenWait: { waiting: false } });

    await expect(fails(script)).resolves.toContain("Script timed out: Execution timed out after 250 ms");
  });

  it("depois que a tela volta o prazo volta a correr", async () => {
    const screenWait = { waiting: true };
    const { fails } = await open([capabilityOf("workspace", [fake("browser_click", async () => (await sleep(2000), "clicado"))])], { screenWait });
    setTimeout(() => (screenWait.waiting = false), 500);

    await expect(fails(script)).resolves.toContain("Script timed out");
  });
});

describe("o teto de tempo e a vez dos scripts (#546)", () => {
  /** Uma tool que so responde quando o teste solta a sua vez, e conta quantas chamadas estao no ar. */
  function gate() {
    const release: (() => void)[] = [];
    const tool = fake("hold", () => new Promise<string>((resolve) => release.push(() => resolve("solto"))));
    return { tool, started: () => release.length, releaseAll: () => {
      for (const open of release) open();
    }, releaseOne: (index: number) => release[index]?.() };
  }
  const HOLD = "return await tools.hold({});";

  it("o script nao passa do teto pedindo mais tempo", async () => {
    const slow = fake("slow", () => sleep(600).then(() => "late"));
    const { fails } = await open([capabilityOf("web-access", [slow])], { maxTimeoutMs: 100 });

    const message = await fails(`// @options: {"timeout_ms": 3600000}\nreturn await tools.slow({});`);

    expect(message).toContain("Execution timed out after 100 ms");
  });

  it("o teto padrao e de cinco minutos e o prompt o diz", async () => {
    const { capability } = await open([capabilityOf("web-access", [fake("echo", () => "x")])]);

    expect(MAX_SCRIPT_TIMEOUT_MS).toBe(5 * 60_000);
    expect(capability.instruction).toContain(`capped at ${MAX_SCRIPT_TIMEOUT_MS} ms`);
  });

  it("os scripts alem do limite esperam a vez, sem gastar o prazo deles, qualquer que seja a execucao", async () => {
    const { tool, started, releaseAll, releaseOne } = gate();
    const first = await open([capabilityOf("web-access", [tool])]);
    const other = await open([capabilityOf("web-access", [tool])]);

    const running = [first.run(HOLD, "a"), other.run(HOLD, "b")];
    await vi.waitFor(() => expect(started()).toBe(MAX_CONCURRENT_SCRIPTS));
    const third = other.run(`// @options: {"timeout_ms": 1000}\n${HOLD}`, "c");
    await sleep(1300);
    expect(started()).toBe(MAX_CONCURRENT_SCRIPTS);

    releaseOne(0);
    await vi.waitFor(() => expect(started()).toBe(MAX_CONCURRENT_SCRIPTS + 1));
    releaseAll();

    await expect(third).resolves.toContain("Script completed");
    await Promise.all(running);
  });

  it("o cancelamento tira o script da fila sem gastar a vez de ninguem", async () => {
    const { tool, started, releaseAll } = gate();
    const { run } = await open([capabilityOf("web-access", [tool])]);
    const running = [run(HOLD, "a"), run(HOLD, "b")];
    await vi.waitFor(() => expect(started()).toBe(MAX_CONCURRENT_SCRIPTS));

    const cancelled = new AbortController();
    const queued = run(HOLD, "c", cancelled.signal);
    cancelled.abort(new Error("cancelada pela pessoa"));
    await expect(queued).rejects.toThrow("cancelada pela pessoa");

    releaseAll();
    await Promise.all(running);
    expect(started()).toBe(2);
    await expect(run("return 1", "d")).resolves.toContain("Script completed");
  });

  it("o script que espera a pessoa devolver a tela nao segura a vez dos outros", async () => {
    const { tool, started, releaseAll } = gate();
    const waiting = await open([capabilityOf("workspace", [tool])], { screenWait: { waiting: true } });
    const other = await open([capabilityOf("web-access", [fake("echo", () => "x")])]);
    const running = [waiting.run(HOLD, "a"), waiting.run(HOLD, "b")];
    await vi.waitFor(() => expect(started()).toBe(2));

    await expect(other.run("return 1", "c")).resolves.toContain("Script completed");

    releaseAll();
    await Promise.all(running);
  });
});
