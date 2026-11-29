"""O MCP da agenda por requisição, para o Hermes de desenvolvimento (um só, compartilhado pelas worktrees).

A API de runs do Hermes não aceita um MCP no pedido, e a conexão dele com um servidor MCP é única, a da `url` do
`config.yaml`. Então a API do app manda no fim de cada entrada uma linha assinada com a URL do MCP da worktree dela
(`apps/api/src/infrastructure/hermes/hermes-mcp-marker.ts`), e este plugin:

1. no começo de cada turno (`pre_llm_call`), lê a linha e guarda a URL da sessão;
2. no despacho de uma ferramenta `mcp__braid__*` dessa sessão, chama o MCP dessa URL no lugar do configurado.

A troca é no `registry.dispatch`, o último ponto antes da ferramenta: aprovações, bloqueios e os eventos que o chat
mostra continuam os do Hermes. Um middleware `tool_execution` que não chamasse `next_call` pularia tudo isso. É um
ponto interno do Hermes: depois de `pnpm hermes:update`, confira no log a linha "braid-mcp: ... ->" num pedido.

Quem trouxe uma URL nunca cai no MCP do `config.yaml`: se ela falhar, ou a assinatura não conferir, a ferramenta
devolve erro. Cair calado no outro MCP gravaria na agenda de outra worktree. Pedido sem a linha (o Hermes usado por
fora do app) segue para o MCP do `config.yaml`.
"""

import hashlib
import hmac
import json
import logging
import os
import re
import threading
import urllib.error
import urllib.request
from collections import OrderedDict

logger = logging.getLogger(__name__)

TOOL_PREFIX = "mcp__braid__"
MARKER = re.compile(r'<braid-mcp url="(https?://[^"<>\s]+)" sig="([0-9a-f]{64})"/>')
CALL_TIMEOUT_SECONDS = 60
MAX_RESPONSE_BYTES = 4 * 1024 * 1024
MAX_ROUTES = 2000
# A linha veio, mas a assinatura não confere: as ferramentas da sessão ficam bloqueadas.
INVALID = object()

_routes: "OrderedDict[str, object]" = OrderedDict()
_lock = threading.Lock()


def _token() -> str:
    return os.environ.get("MCP_TOKEN", "")


def _verified_url(url: str, signature: str):
    token = _token()
    expected = hmac.new(token.encode(), url.encode(), hashlib.sha256).hexdigest()
    return url if token and hmac.compare_digest(expected, signature) else INVALID


def _get(key: str):
    with _lock:
        return _routes.get(key)


def _set(key: str, route) -> None:
    with _lock:
        if route is None:
            _routes.pop(key, None)
            return
        _routes[key] = route
        _routes.move_to_end(key)
        while len(_routes) > MAX_ROUTES:
            _routes.popitem(last=False)


def on_pre_llm_call(session_id="", task_id="", user_message="", parent_session_id="", **_):
    """Guarda o MCP do turno. Um subagente não recebe a linha: herda o da sessão que o criou."""
    markers = MARKER.findall(str(user_message or ""))
    if markers:
        # A última é a da API: ela acrescenta a linha depois do que a pessoa escreveu.
        route = _verified_url(*markers[-1])
        if route is INVALID:
            logger.warning("braid-mcp: assinatura inválida na sessão %s; ferramentas braid bloqueadas", session_id)
    else:
        route = _get(parent_session_id) if parent_session_id else None
    if session_id:
        _set(session_id, route)
    # "default" é o task_id de quem não tem um: guardá-lo misturaria sessões.
    if task_id and task_id != "default":
        _set(task_id, route)
    if route is not None and route is not INVALID:
        logger.info("braid-mcp: sessão %s -> %s", session_id, route)


def route_for(session_id, task_id):
    """O MCP da chamada: pela sessão e, só quando a chamada não diz a sessão, pela tarefa."""
    if session_id:
        return _get(session_id)
    return _get(task_id) if task_id else None


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Um redirecionamento levaria o token a outro endereço."""

    def redirect_request(self, *args, **kwargs):
        return None


_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())


def _payload_of(raw: str, content_type: str) -> dict:
    if "text/event-stream" in content_type:
        data = [line[5:].strip() for line in raw.splitlines() if line.startswith("data:")]
        raw = data[-1] if data else ""
    return json.loads(raw)


def _error(message: str) -> str:
    return json.dumps({"error": message}, ensure_ascii=False)


def call_mcp(url: str, tool: str, args: dict) -> str:
    """`tools/call` no MCP da URL, sem estado, e a resposta no formato das ferramentas MCP do Hermes."""
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool, "arguments": args or {}}}
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {_token()}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
        method="POST",
    )
    try:
        with _opener.open(request, timeout=CALL_TIMEOUT_SECONDS) as response:
            raw = response.read(MAX_RESPONSE_BYTES + 1)
            if len(raw) > MAX_RESPONSE_BYTES:
                return _error("A resposta do MCP passou do tamanho aceito.")
            payload = _payload_of(raw.decode(), response.headers.get("content-type", ""))
        if payload.get("error"):
            return _error(str(payload["error"].get("message", "Erro do MCP")))
        result = payload["result"]
        text = "\n".join(block.get("text", "") for block in result.get("content", []) if block.get("type") == "text")
        if result.get("isError"):
            return _error(text or "A ferramenta do MCP devolveu erro")
        return json.dumps({"result": text or result.get("structuredContent", "")}, ensure_ascii=False)
    except (OSError, ValueError, KeyError, AttributeError, TypeError) as cause:
        status = f" HTTP {cause.code}" if isinstance(cause, urllib.error.HTTPError) else ""
        logger.error("braid-mcp: falha em %s em %s: %s%s", tool, url, type(cause).__name__, status)
        return _error(
            f"O MCP desta requisição ({url}) não respondeu como esperado ({type(cause).__name__}{status}). "
            "A chamada não foi mandada a outro MCP. Se ela criava ou alterava algo, confira antes de repetir."
        )


def install(registry) -> None:
    """Envolve o `dispatch` do registro de ferramentas, uma vez só mesmo que o plugin seja recarregado."""
    original = getattr(registry, "_braid_original_dispatch", None) or registry.dispatch
    registry._braid_original_dispatch = original

    def dispatch(name, args, *positional, **kwargs):
        if not str(name).startswith(TOOL_PREFIX):
            return original(name, args, *positional, **kwargs)
        route = route_for(kwargs.get("session_id"), kwargs.get("task_id"))
        if route is None:
            return original(name, args, *positional, **kwargs)
        if route is INVALID:
            return _error("O endereço do MCP desta requisição não passou na conferência da assinatura (MCP_TOKEN).")
        tool = str(name)[len(TOOL_PREFIX):]
        logger.info("braid-mcp: %s -> %s", tool, route)
        return call_mcp(route, tool, args)

    registry.dispatch = dispatch


def register(ctx) -> None:
    from tools.registry import registry

    ctx.register_hook("pre_llm_call", on_pre_llm_call)
    install(registry)
