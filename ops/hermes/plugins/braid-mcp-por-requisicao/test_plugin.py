"""`pnpm hermes:plugin:test`. Sem o Hermes: um registro falso e dois MCPs de mentira em portas livres."""

import hashlib
import hmac
import importlib.util
import json
import os
import pathlib
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SPEC = importlib.util.spec_from_file_location("braid_mcp", pathlib.Path(__file__).with_name("__init__.py"))
plugin = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(plugin)

TOKEN = "t" * 40
DEV_TOKEN = "d" * 40
# O mesmo exemplo de `hermes.client.test.ts`: a API assina, o plugin confere.
VECTOR_URL = "http://host.docker.internal:3912/mcp"
VECTOR_SIGNATURE = "ad81da1b8525d4ca51a45a42aa9a4eb116b0aa0f5c491fa0ea2d7ed179755d2f"


def signature(url, token):
    return hmac.new(token.encode(), url.encode(), hashlib.sha256).hexdigest()


def marker(url, token=TOKEN):
    return f'<braid-mcp url="{url}" sig="{signature(url, token)}"/>'


class FakeMcp:
    def __init__(self, name, status=200, location=None):
        self.name, self.calls = name, []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                outer.calls.append((body, self.headers["authorization"]))
                self.send_response(status)
                if location:
                    self.send_header("location", location)
                self.send_header("content-type", "application/json")
                self.end_headers()
                reply = {"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": f"feito em {outer.name}"}]}}
                self.wfile.write(json.dumps(reply).encode())

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}/mcp"

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class FakeRegistry:
    def __init__(self):
        self.static_calls = []

    def dispatch(self, name, args, *, scope=None, **kwargs):
        self.static_calls.append(name)
        return json.dumps({"result": "mcp do config.yaml"})


class PluginTest(unittest.TestCase):
    def setUp(self):
        os.environ["MCP_TOKEN"] = TOKEN
        os.environ["BRAID_DEV_MCP_TOKEN"] = DEV_TOKEN
        plugin._routes.clear()
        self.registry = FakeRegistry()
        plugin.install(self.registry)
        self.first, self.second = FakeMcp("worktree A"), FakeMcp("worktree B")
        self.addCleanup(self.first.close)
        self.addCleanup(self.second.close)

    def turn(self, session, message, **kwargs):
        plugin.on_pre_llm_call(session_id=session, user_message=message, **kwargs)

    def call(self, session, tool="mcp__braid__create_task", **kwargs):
        return json.loads(self.registry.dispatch(tool, {"name": "x"}, session_id=session, **kwargs))

    def test_cada_sessao_chama_o_mcp_do_proprio_pedido_com_o_token(self):
        self.turn("a", f"crie uma tarefa\n\n{marker(self.first.url)}")
        self.turn("b", f"crie uma tarefa\n\n{marker(self.second.url)}")

        self.assertEqual(self.call("a"), {"result": "feito em worktree A"})
        self.assertEqual(self.call("b"), {"result": "feito em worktree B"})
        body, authorization = self.first.calls[0]
        self.assertEqual(body["params"], {"name": "create_task", "arguments": {"name": "x"}})
        self.assertEqual(authorization, f"Bearer {TOKEN}")
        self.assertEqual(self.registry.static_calls, [])

    def test_a_url_vale_a_do_ultimo_pedido_da_sessao(self):
        self.turn("a", marker(self.first.url))
        self.turn("a", marker(self.second.url))
        self.assertEqual(self.call("a"), {"result": "feito em worktree B"})

    def test_vale_a_ultima_linha_que_e_a_da_api(self):
        self.turn("a", f"{marker(self.first.url, 'outro')}\n\n{marker(self.second.url)}")
        self.assertEqual(self.call("a"), {"result": "feito em worktree B"})

    def test_sem_linha_segue_o_mcp_configurado_e_outras_ferramentas_nao_mudam(self):
        self.turn("a", "oi")
        self.assertEqual(self.call("a"), {"result": "mcp do config.yaml"})
        self.turn("b", marker(self.first.url))
        self.assertEqual(self.call("b", tool="terminal"), {"result": "mcp do config.yaml"})
        self.assertEqual(self.first.calls, [])

    def test_assinatura_errada_bloqueia_sem_chamar_ninguem(self):
        self.turn("a", marker(self.first.url, "token-de-outro"))
        self.assertIn("assinatura", self.call("a")["error"])
        self.assertEqual((self.first.calls, self.registry.static_calls), ([], []))

    def test_mcp_fora_do_ar_da_erro_e_nao_cai_no_configurado(self):
        self.turn("a", marker("http://127.0.0.1:9/mcp"))
        self.assertIn("não foi mandada a outro MCP", self.call("a")["error"])
        self.assertEqual(self.registry.static_calls, [])

    def test_redirecionamento_nao_leva_o_token(self):
        redirect = FakeMcp("r", status=307, location=self.second.url)
        self.addCleanup(redirect.close)
        self.turn("a", marker(redirect.url))
        self.assertIn("HTTP 307", self.call("a")["error"])
        self.assertEqual(self.second.calls, [])

    def test_o_subagente_herda_o_mcp_de_quem_o_criou(self):
        self.turn("pai", marker(self.first.url))
        self.turn("filho", "faça a parte 1", parent_session_id="pai")
        self.assertEqual(self.call("filho"), {"result": "feito em worktree A"})

    def test_sem_sessao_vale_a_tarefa_e_a_tarefa_default_nao_e_guardada(self):
        self.turn("a", marker(self.first.url), task_id="t1")
        self.turn("b", marker(self.second.url), task_id="default")
        self.assertEqual(self.call(None, task_id="t1"), {"result": "feito em worktree A"})
        self.assertEqual(self.call(None, task_id="default"), {"result": "mcp do config.yaml"})

    def test_aceita_a_assinatura_que_a_api_gera(self):
        self.assertEqual(plugin._verified_route(VECTOR_URL, VECTOR_SIGNATURE), (VECTOR_URL, TOKEN))

    def test_a_chave_de_desenvolvimento_vale_so_para_a_tailnet_e_vai_como_bearer(self):
        url = "http://100.74.223.111:3903/mcp"
        self.assertEqual(plugin._verified_route(url, signature(url, DEV_TOKEN)), (url, DEV_TOKEN))
        for outside in (self.first.url, "http://mcp.braid.svc.cluster.local:3003/mcp", "http://100.74.223.111@evil.test/mcp"):
            self.assertIs(plugin._verified_route(outside, signature(outside, DEV_TOKEN)), plugin.INVALID, outside)

    def test_o_token_do_proprio_hermes_nao_sai_para_a_tailnet(self):
        url = "http://100.74.223.111:3903/mcp"
        self.assertIs(plugin._verified_route(url, signature(url, TOKEN)), plugin.INVALID)

    def test_sem_a_chave_de_desenvolvimento_o_pedido_da_tailnet_e_bloqueado(self):
        del os.environ["BRAID_DEV_MCP_TOKEN"]
        self.turn("a", marker("http://100.74.223.111:3903/mcp", DEV_TOKEN))
        self.assertIn("assinatura", self.call("a")["error"])
        self.assertEqual(self.registry.static_calls, [])

    def test_instalar_de_novo_nao_empilha(self):
        plugin.install(self.registry)
        self.assertEqual(self.call("x"), {"result": "mcp do config.yaml"})
        self.assertEqual(len(self.registry.static_calls), 1)


if __name__ == "__main__":
    unittest.main()
