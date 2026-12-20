"""Servidor do Bonsai 2 Ternary 9B (GGUF Q2_0) para o worker do Braid: a roteadora e o caminho rapido do banco.

Uma rota so, `POST /v1/complete`, com o texto de sistema (`system`) e o do usuario (`user`) no formato de chat do Qwen,
sem pensar, temperatura 0, e a resposta presa por uma das tres formas: `choices` (uma das opcoes, exata), `grammar`
(GBNF) ou `json_schema`. O modelo tem atencao linear (recorrente): o llama.cpp nao reaproveita um prefixo sozinho, entao o
estado depois do texto de sistema e salvo aqui (LRU) e cada pedido com o mesmo sistema so processa o texto do usuario.

Ambiente: BONSAI_MODEL_PATH (obrigatorio), BONSAI_HOST (127.0.0.1), BONSAI_PORT (8089), BONSAI_THREADS (os nucleos),
BONSAI_CTX (8192), BONSAI_TOKEN (opcional: exige `Authorization: Bearer`), BONSAI_PREFIX_CACHE (8 estados).
Uso: python -I server.py   (llama-cpp-python 0.3.38, que traz o suporte da PrismML ao Q2_0)
"""
import hashlib, hmac, json, os, threading, time
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from llama_cpp import Llama, LlamaGrammar

MODEL_PATH = os.environ["BONSAI_MODEL_PATH"]
MODEL_NAME = os.environ.get("BONSAI_MODEL_NAME", "bonsai/" + os.path.basename(MODEL_PATH).removesuffix(".gguf"))
TOKEN = os.environ.get("BONSAI_TOKEN", "")
CACHE_SIZE = int(os.environ.get("BONSAI_PREFIX_CACHE", "8"))
MAX_TOKENS = 1024

llm = Llama(model_path=MODEL_PATH, n_ctx=int(os.environ.get("BONSAI_CTX", "8192")),
            n_threads=int(os.environ.get("BONSAI_THREADS", str(os.cpu_count() or 4))), n_batch=512, verbose=False)
STOP = {llm.token_eos(), *llm.tokenize(b"<|im_end|>", add_bos=False, special=True)}
lock = threading.Lock()
prefixes: "OrderedDict[str, tuple[list[int], object]]" = OrderedDict()


def head(system: str) -> str:
    return f"<|im_start|>system\n{system}<|im_end|>\n<|im_start|>user\n"


def tail(user: str) -> str:
    # Sem pensar: o bloco de raciocinio vem vazio, como o modelo espera.
    return f"{user}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n"


def prefix_state(system: str):
    """O estado do modelo depois do texto de sistema: calculado uma vez por sistema e guardado (LRU)."""
    key = hashlib.sha256(system.encode()).hexdigest()
    hit = prefixes.get(key)
    if hit:
        prefixes.move_to_end(key)
        return hit, True
    tokens = llm.tokenize(head(system).encode(), special=True)
    llm.reset()
    llm.eval(tokens)
    entry = (tokens, llm.save_state())
    prefixes[key] = entry
    if len(prefixes) > CACHE_SIZE:
        prefixes.popitem(last=False)
    return entry, False


def grammar_of(body: dict):
    if body.get("choices"):
        choices = [str(c) for c in body["choices"]]
        return LlamaGrammar.from_string("root ::= " + " | ".join(json.dumps(c) for c in choices), verbose=False)
    if body.get("grammar"):
        return LlamaGrammar.from_string(body["grammar"], verbose=False)
    if body.get("json_schema"):
        return LlamaGrammar.from_json_schema(json.dumps(body["json_schema"]), verbose=False)
    return None


def complete(body: dict) -> dict:
    system, user = str(body.get("system", "")), str(body.get("user", ""))
    max_tokens = min(int(body.get("max_tokens", 256)), MAX_TOKENS)
    grammar = grammar_of(body)
    started = time.perf_counter()
    with lock:
        (prefix, state), cached = prefix_state(system)
        full = llm.tokenize((head(system) + tail(user)).encode(), special=True)
        if full[: len(prefix)] != prefix:
            raise ValueError("the system text does not tokenize as a prefix of the prompt")
        llm.load_state(state)
        suffix = full[len(prefix):]
        out: list[int] = []
        first_ms = None
        for token in llm.generate(suffix, reset=False, temp=0, grammar=grammar):
            if first_ms is None:
                first_ms = round((time.perf_counter() - started) * 1000)
            if token in STOP or len(out) >= max_tokens:
                break
            out.append(token)
        text = llm.detokenize(out).decode("utf-8", errors="replace").strip()
    return {"text": text, "model": MODEL_NAME, "ms": round((time.perf_counter() - started) * 1000), "first_token_ms": first_ms,
            "prompt_tokens": len(suffix), "completion_tokens": len(out), "prefix_cached": cached}


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, payload: dict):
        data = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"ok": True, "model": MODEL_NAME})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/v1/complete":
            return self._send(404, {"error": "not found"})
        if TOKEN and not hmac.compare_digest(self.headers.get("Authorization", ""), f"Bearer {TOKEN}"):
            return self._send(401, {"error": "unauthorized"})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))) or b"{}")
            self._send(200, complete(body))
        except (ValueError, KeyError, TypeError) as error:
            self._send(400, {"error": str(error)})

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    host, port = os.environ.get("BONSAI_HOST", "127.0.0.1"), int(os.environ.get("BONSAI_PORT", "8089"))
    print(f"bonsai: {MODEL_NAME} em http://{host}:{port}", flush=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()
