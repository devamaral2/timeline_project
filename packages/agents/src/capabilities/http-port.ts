import type { LookupAddress } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/** Um GET que o guard ja autorizou. A porta nao segue redirecionamento: quem o segue e a capability, saltando pelo guard. */
export interface HttpRequest {
  url: URL;
  /** O endereco que o guard validou: a conexao vai a ele. */
  address: string;
  headers?: Record<string, string>;
  /** Corta o corpo neste tamanho (em bytes) e marca `truncated`. */
  maxBytes: number;
  signal?: AbortSignal;
}

export interface HttpResponse {
  status: number;
  /** Nomes em minusculas. */
  headers: Record<string, string>;
  body: string;
  truncated: boolean;
}

export interface HttpPort {
  get(request: HttpRequest): Promise<HttpResponse>;
}

/**
 * A porta de verdade, sobre `node:http` e `node:https`: conecta ao endereco que o guard validou (o nome so vai no
 * cabecalho `Host` e no SNI), nao segue redirecionamento e corta o corpo no limite.
 */
export function createNodeHttpPort(): HttpPort {
  return {
    get({ url, address, headers, maxBytes, signal }) {
      return new Promise<HttpResponse>((resolve, reject) => {
        const send = url.protocol === "https:" ? httpsRequest : httpRequest;
        const request = send(
          url,
          {
            method: "GET",
            headers: { "user-agent": "braid-agent/1", accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5", ...headers },
            servername: url.hostname,
            signal,
            // O destino ja foi resolvido e conferido pelo guard.
            lookup: (_hostname, options, callback) => {
              const family = address.includes(":") ? 6 : 4;
              // Com `all: true` o node pede a lista; sem ele, um endereco so.
              if ((options as { all?: boolean }).all) {
                (callback as (error: Error | null, addresses: LookupAddress[]) => void)(null, [{ address, family }]);
              } else {
                (callback as (error: Error | null, address: string, family: number) => void)(null, address, family);
              }
            },
          },
          (response) => {
            const chunks: Buffer[] = [];
            let size = 0;
            let truncated = false;
            response.on("data", (chunk: Buffer) => {
              if (truncated) return;
              size += chunk.length;
              chunks.push(chunk);
              if (size >= maxBytes) {
                truncated = true;
                response.destroy();
                finish();
              }
            });
            const finish = () => {
              const body = Buffer.concat(chunks).subarray(0, maxBytes).toString("utf8");
              const flat: Record<string, string> = {};
              for (const [name, value] of Object.entries(response.headers)) {
                if (value !== undefined) flat[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value;
              }
              resolve({ status: response.statusCode ?? 0, headers: flat, body, truncated });
            };
            response.on("end", finish);
            response.on("close", finish);
            response.on("error", (error) => (truncated ? undefined : reject(error)));
          },
        );
        request.on("error", reject);
        request.end();
      });
    },
  };
}
