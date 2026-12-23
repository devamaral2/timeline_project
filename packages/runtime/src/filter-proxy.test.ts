import { createServer, request, type Server } from "node:http";
import { type AddressInfo, connect, createServer as createNetServer, type Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { allowedDestinations, type FilterProxy, parseAllowedHosts, publicDestinations, startFilterProxy } from "./filter-proxy";

/**
 * O proxy que filtra por onde o navegador sai: nada de interno, de loopback, link-local ou de metadados, nem pelo nome. A internet e
 * de mentira: `*.test` resolve para um endereco publico, e o `dial` entrega essa conexao ao servidor local.
 */

const PUBLIC = "93.184.216.34";
const DNS: Record<string, string[]> = { "pagina.test": [PUBLIC], "interno.test": ["10.0.0.7"], "misturado.test": [PUBLIC, "127.0.0.1"], "meu.test": ["2606:2800:220:1::5"] };
const lookup = async (host: string) => DNS[host] ?? [];

let server: Server;
let port: number;
const seen: { url: string; host: string | undefined; headers: Record<string, unknown> }[] = [];
const refused: string[] = [];
const proxies: FilterProxy[] = [];

async function start(options: Parameters<typeof startFilterProxy>[0] = {}): Promise<FilterProxy> {
  const proxy = await startFilterProxy({
    policy: publicDestinations({ lookup }),
    dial: (address, target) => connect({ host: address === PUBLIC ? "127.0.0.1" : address, port: target }),
    onRefused: ({ host }) => refused.push(host),
    ...options,
  });
  proxies.push(proxy);
  return proxy;
}

beforeEach(async () => {
  seen.length = 0;
  refused.length = 0;
  server = createServer((incoming, response) => {
    seen.push({ url: incoming.url ?? "", host: incoming.headers.host, headers: incoming.headers });
    response.writeHead(200, { "content-type": "text/plain", "x-do-destino": "1" }).end("ola do destino");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  for (const proxy of proxies.splice(0)) await proxy.close();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Um pedido `http` como o navegador o manda a um proxy: a URL inteira na linha do pedido. */
function through(proxy: FilterProxy, url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const sent = request({ host: "127.0.0.1", port: proxy.port, path: url, headers, agent: false }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body, headers: response.headers }));
    });
    sent.on("error", reject);
    sent.end();
  });
}

/** `CONNECT` cru: a linha de status que o proxy devolve e o tunel, se abrir. */
function tunnel(proxy: FilterProxy, authority: string): Promise<{ status: string; socket: Socket }> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port: proxy.port });
    socket.on("error", reject);
    socket.once("data", (data) => resolve({ status: data.toString().split("\r\n")[0] as string, socket }));
    socket.on("connect", () => socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`));
  });
}

describe("o proxy que filtra", () => {
  it("leva o pedido de um host publico, pelo endereco que conferiu, sem os cabecalhos do proxy", async () => {
    const proxy = await start();

    const answer = await through(proxy, `http://pagina.test:${port}/a?b=1`, { "proxy-connection": "keep-alive", "x-meu": "1" });

    expect(answer).toMatchObject({ status: 200, body: "ola do destino" });
    expect(answer.headers["x-do-destino"]).toBe("1");
    expect(seen).toEqual([expect.objectContaining({ url: "/a?b=1", host: `pagina.test:${port}` })]);
    expect(seen[0]?.headers).not.toHaveProperty("proxy-connection");
    expect(seen[0]?.headers["x-meu"]).toBe("1");
  });

  it.each(["127.0.0.1", "127.1", "2130706433", "[::1]", "[::ffff:127.0.0.1]", "[::127.0.0.1]", "0.0.0.0", "localhost", "app.localhost", "169.254.169.254", "10.0.0.7", "192.168.1.1", "[fd00:ec2::254]", "[fe80::1]", "interno.test", "misturado.test", "metadata.google.internal"])(
    "recusa %s, no pedido e no tunel",
    async (host) => {
      const proxy = await start();

      const answer = await through(proxy, `http://${host}:${port}/`);
      const { status, socket } = await tunnel(proxy, `${host}:${port}`);
      socket.destroy();

      expect(answer.status).toBe(403);
      expect(status).toBe("HTTP/1.1 403 Forbidden");
      expect(seen).toEqual([]);
      expect(refused).toHaveLength(2);
    },
  );

  it("abre o tunel para um host publico e passa os bytes nos dois sentidos", async () => {
    const proxy = await start();

    const { status, socket } = await tunnel(proxy, `pagina.test:${port}`);
    const reply = new Promise<string>((resolve) => socket.once("data", (data) => resolve(data.toString())));
    socket.write("GET /pelo-tunel HTTP/1.1\r\nHost: pagina.test\r\nConnection: close\r\n\r\n");

    expect(status).toBe("HTTP/1.1 200 Connection Established");
    expect(await reply).toContain("HTTP/1.1 200 OK");
    expect(seen.map((entry) => entry.url)).toEqual(["/pelo-tunel"]);
    socket.destroy();
  });

  it("recusa um endereco da propria maquina, mesmo sendo publico", async () => {
    const proxy = await start({
      policy: publicDestinations({
        lookup,
        interfaces: () => ({ eth0: [{ address: "2606:2800:220:1::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", mac: "00:00:00:00:00:00", internal: false, cidr: "2606:2800:220:1::1/64", scopeid: 0 }], eth1: [{ address: PUBLIC, netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: `${PUBLIC}/24` }] }),
      }),
    });

    // O endereco proprio, e um vizinho da rede local em IPv6 (que e publico, mas esta na rede de casa).
    expect((await through(proxy, `http://pagina.test:${port}/`)).status).toBe(403);
    expect((await through(proxy, `http://meu.test:${port}/`)).status).toBe(403);
    expect(seen).toEqual([]);
  });

  it("um pedido sem a URL inteira nao e de proxy: 400", async () => {
    const proxy = await start();

    expect((await through(proxy, "/etc")).status).toBe(400);
  });

  it("tenta o endereco seguinte quando o primeiro nao atende, e diz 502 quando nenhum atende", async () => {
    const spare = createNetServer();
    await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
    const closed = (spare.address() as AddressInfo).port;
    await new Promise<void>((resolve) => spare.close(() => resolve()));
    const proxy = await start({
      policy: async () => ["192.0.2.1", PUBLIC],
      dial: (address, target) => connect({ host: "127.0.0.1", port: address === PUBLIC ? target : closed }),
    });

    expect((await through(proxy, `http://pagina.test:${port}/`)).status).toBe(200);
    expect((await through(proxy, `http://pagina.test:${closed}/`)).status).toBe(502);
  });

  it("o fechamento derruba os tuneis abertos", async () => {
    const proxy = await start();
    const { socket } = await tunnel(proxy, `pagina.test:${port}`);
    const ended = new Promise<void>((resolve) => socket.once("close", () => resolve()));

    await proxies.splice(0)[0]?.close();

    await ended;
  });
});

describe("a lista de destinos de saida", () => {
  const asked: string[] = [];
  const names: Record<string, string[]> = { "registro.test": [PUBLIC], "raw.conteudo.test": [PUBLIC], "conteudo.test": [PUBLIC], "malconteudo.test": [PUBLIC], "dentro.test": ["10.43.0.9"] };
  const counted = async (host: string) => {
    asked.push(host);
    return names[host] ?? [];
  };
  const listed = () =>
    start({
      policy: allowedDestinations({ allow: parseAllowedHosts("registro.test, .conteudo.test\n dentro.test"), where: "EGRESS_ALLOWED_HOSTS, no manifesto", lookup: counted }),
      dial: () => connect({ host: "127.0.0.1", port }),
    });
  const open = async (proxy: FilterProxy, authority: string) => {
    const socket = connect({ host: "127.0.0.1", port: proxy.port });
    const answer = await new Promise<string>((resolve, reject) => {
      let text = "";
      socket.on("error", reject);
      socket.on("data", (data) => {
        text += data.toString();
        // Um tunel aberto nao fecha sozinho; a recusa vem inteira, com o fechamento.
        if (text.startsWith("HTTP/1.1 200")) resolve(text);
      });
      socket.on("end", () => resolve(text));
      socket.on("connect", () => socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`));
    });
    socket.destroy();
    return { status: answer.split("\r\n")[0] as string, body: answer.split("\r\n\r\n")[1] ?? "" };
  };

  beforeEach(() => {
    asked.length = 0;
  });

  it("abre o tunel para um nome da lista e para um subdominio de um sufixo, sem ligar para maiusculas nem ponto final", async () => {
    const proxy = await listed();

    for (const authority of ["registro.test:443", "Registro.TEST.:443", "raw.conteudo.test:443"]) {
      expect((await open(proxy, authority)).status).toBe("HTTP/1.1 200 Connection Established");
    }
  });

  it.each(["fora.test", "conteudo.test", "malconteudo.test", "registro.test.fora.test", "sub.registro.test", "93.184.216.34", "[2606:2800:220:1::5]", "10.0.0.1"])(
    "recusa %s, dizendo o nome e onde mudar a lista, sem sequer resolver o nome",
    async (host) => {
      const proxy = await listed();

      const { status, body } = await open(proxy, `${host}:443`);

      const name = host.replace(/^\[|\]$/g, "");
      expect(status).toMatch(/^HTTP\/1\.1 403 /);
      expect(status).toContain(name);
      expect(status).toContain("EGRESS_ALLOWED_HOSTS");
      expect(body).toContain(name);
      expect(body).toContain("EGRESS_ALLOWED_HOSTS, no manifesto");
      // Um nome consultado tambem e uma saida: o de fora da lista nunca chega ao DNS.
      expect(asked).toEqual([]);
      expect(seen).toEqual([]);
    },
  );

  it("recusa um nome da lista que resolve para um endereco interno", async () => {
    const proxy = await listed();

    const { status, body } = await open(proxy, "dentro.test:443");

    expect(status).toMatch(/^HTTP\/1\.1 403 /);
    expect(body).toContain("10.43.0.9");
    expect(asked).toEqual(["dentro.test"]);
  });

  it("so passa CONNECT na porta 443: nem outra porta, nem um pedido http comum", async () => {
    const proxy = await listed();

    for (const authority of ["registro.test:80", "registro.test:22", "registro.test:8443"]) {
      const { status, body } = await open(proxy, authority);
      expect(status).toMatch(/^HTTP\/1\.1 403 /);
      expect(body).toContain("443");
    }
    const plain = await through(proxy, "http://registro.test/");
    expect(plain.status).toBe(403);
    expect(plain.body).toContain("CONNECT");
    expect((await through(proxy, "http://registro.test:443/")).status).toBe(403);
    expect(seen).toEqual([]);
  });

  it.each(["", " , ", "*", "*.conteudo.test", "registro.*", "https://registro.test", "registro.test:443", "registro.test/x", "10.0.0.1", "::1", ".test", "test", "registro.test *", "..conteudo.test"])(
    "a lista %j nao e aceita",
    (text) => {
      expect(() => parseAllowedHosts(text)).toThrow();
    },
  );
});

describe("o filtro encadeado num proxy adiante (o navegador do box na nuvem)", () => {
  const asked: string[] = [];
  const adiante: string[] = [];
  const chain = async () => {
    const egress = await start({
      policy: allowedDestinations({ allow: parseAllowedHosts("registro.test"), where: "EGRESS_ALLOWED_HOSTS", lookup: async (host) => (host === "registro.test" ? [PUBLIC] : []) }),
      dial: () => connect({ host: "127.0.0.1", port }),
      onRefused: ({ host }) => adiante.push(host),
    });
    // Sem `lookup` nem `dial`: o filtro do box nao resolve nome nenhum, so passa ao proxy adiante.
    const local = await startFilterProxy({ upstream: egress.url, onRefused: ({ host }) => asked.push(host) });
    proxies.push(local);
    return { egress, local };
  };

  beforeEach(() => {
    asked.length = 0;
    adiante.length = 0;
  });

  it("abre o tunel pelo proxy adiante, com os bytes nos dois sentidos, sem resolver o nome aqui", async () => {
    const { local } = await chain();

    const socket = connect({ host: "127.0.0.1", port: local.port });
    let text = "";
    const answered = new Promise<void>((resolve) =>
      socket.on("data", (data) => {
        text += data.toString();
        if (text.startsWith("HTTP/1.1 200") && text.endsWith("\r\n\r\n") && !text.includes("ola")) socket.write("GET /encadeado HTTP/1.1\r\nHost: registro.test\r\nConnection: close\r\n\r\n");
        if (text.includes("ola do destino")) resolve();
      }),
    );
    socket.on("connect", () => socket.write("CONNECT registro.test:443 HTTP/1.1\r\nHost: registro.test:443\r\n\r\n"));
    await answered;
    socket.destroy();

    expect(text).toContain("HTTP/1.1 200 Connection Established");
    expect(seen.map((entry) => entry.url)).toEqual(["/encadeado"]);
    expect(asked).toEqual([]);
  });

  it("devolve a recusa do proxy adiante como veio, e a registra", async () => {
    const { local } = await chain();

    const socket = connect({ host: "127.0.0.1", port: local.port });
    const answer = await new Promise<string>((resolve) => {
      let text = "";
      socket.on("data", (data) => (text += data.toString()));
      socket.on("end", () => resolve(text));
      socket.on("connect", () => socket.write("CONNECT fora.test:443 HTTP/1.1\r\nHost: fora.test:443\r\n\r\n"));
    });
    socket.destroy();

    expect(answer).toMatch(/^HTTP\/1\.1 403 Fora da lista: fora\.test/);
    expect(answer).toContain("EGRESS_ALLOWED_HOSTS");
    expect(asked).toEqual(["fora.test"]);
    expect(adiante).toEqual(["fora.test"]);
  });

  it("um pedido http comum vai adiante com a URL inteira, e a recusa volta", async () => {
    const { local } = await chain();

    const answer = await through(local, "http://registro.test/a?b=1");

    expect(answer.status).toBe(403);
    expect(answer.body).toContain("CONNECT na porta 443");
    expect(adiante).toEqual(["registro.test"]);
  });

  it.each(["127.0.0.1", "localhost", "[::1]", "10.0.0.7", "169.254.169.254", "servico", "api.braid.svc.cluster.local"])("recusa %s aqui mesmo, sem passar adiante", async (host) => {
    const { local } = await chain();

    const { status, socket } = await tunnel(local, `${host}:443`);
    socket.destroy();

    expect(status).toBe("HTTP/1.1 403 Forbidden");
    expect((await through(local, `http://${host}/`)).status).toBe(403);
    expect(adiante).toEqual([]);
  });

  it("502 quando o proxy adiante nao atende", async () => {
    const { egress, local } = await chain();
    await egress.close();

    const { status, socket } = await tunnel(local, "registro.test:443");
    socket.destroy();

    expect(status).toBe("HTTP/1.1 502 Bad Gateway");
  });
});
