"""A just-enough harness to drive `codex app-server` the way the app does, against a fake provider on 127.0.0.1.

Used by permission_probe.py (the proof of ADR 0092) and by record_fixtures.py. It never uses an account, never reads
~/.codex and never talks to a real provider: HOME and CODEX_HOME are new empty folders (outside the system temporary
folder, which the program refuses for CODEX_HOME), and the only model provider is this process, over plain HTTP.
"""
import json
import os
import select
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CODEX = os.environ.get("CANDEIA_CODEX") or shutil.which("codex")
BASE = tempfile.mkdtemp(prefix="codex-probe-", dir=os.path.expanduser("~/.cache") if os.path.isdir(os.path.expanduser("~/.cache")) else None)


# ---- the fake provider (the Responses API): one scripted tool call, then "feito" ----

class Provider(BaseHTTPRequestHandler):
    # (function name, arguments) or None for text only; set by the case before the prompt.
    scenario = None
    # Hold the answer back (a turn that does not end by itself, to interrupt it).
    hang = False
    requests = []

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"models":[]}')

    def _event(self, kind, data):
        self.wfile.write(("event: %s\ndata: %s\n\n" % (kind, json.dumps(data))).encode())
        self.wfile.flush()

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
        Provider.requests.append(body)
        done = any(item.get("type") == "function_call_output" for item in body.get("input", []) if isinstance(item, dict))
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()
        self._event("response.created", {"type": "response.created", "response": {"id": "resp_1"}})
        if Provider.hang:
            time.sleep(25)
            return
        scenario = Provider.scenario
        if scenario and not done:
            name, arguments = scenario
            item = {"type": "function_call", "call_id": "call_1", "name": name, "arguments": json.dumps(arguments)}
            self._event("response.output_item.done", {"type": "response.output_item.done", "item": item})
        else:
            self._event("response.output_item.added", {"type": "response.output_item.added",
                        "item": {"type": "message", "role": "assistant", "id": "msg_1", "content": []}})
            for piece in ("fe", "ito"):
                self._event("response.output_text.delta", {"type": "response.output_text.delta", "item_id": "msg_1",
                                                           "output_index": 0, "content_index": 0, "delta": piece})
            self._event("response.output_item.done", {"type": "response.output_item.done", "item": {
                "type": "message", "role": "assistant", "id": "msg_1", "content": [{"type": "output_text", "text": "feito"}]}})
        self._event("response.completed", {"type": "response.completed", "response": {"id": "resp_1", "usage": {
            "input_tokens": 3, "input_tokens_details": None, "output_tokens": 2, "output_tokens_details": None, "total_tokens": 5}}})


def start_provider():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


# ---- the app-server, over stdio ----

class AppServer:
    def __init__(self, env, cwd, arguments=()):
        self.stderr_path = os.path.join(BASE, "stderr-%d.txt" % id(self))
        self.p = subprocess.Popen([CODEX, "app-server", *arguments], cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=open(self.stderr_path, "wb"), bufsize=0, start_new_session=True)
        self.n = 0
        self.wire = False  # also write "jsonrpc": "2.0", as the app does
        self.log = []
        self.buffer = b""

    def send(self, message):
        self.p.stdin.write((json.dumps(message) + "\n").encode())

    def read(self, wait):
        # Our own line buffer: select() on a buffered text stream misses lines that were read together with the one before.
        while b"\n" not in self.buffer:
            if not select.select([self.p.stdout], [], [], wait)[0]:
                return None
            chunk = os.read(self.p.stdout.fileno(), 65536)
            if not chunk:
                return {"closed": True}
            self.buffer += chunk
        line, self.buffer = self.buffer.split(b"\n", 1)
        message = json.loads(line)
        self.log.append(message)
        return message

    def call(self, method, params, on_request=None, wait=60):
        self.n += 1
        mine = self.n
        self.send(dict({"jsonrpc": "2.0"} if self.wire else {}, id=mine, method=method, params=params))
        return self.until(lambda m: m.get("id") == mine and "method" not in m, on_request, wait)

    def until(self, done, on_request=None, wait=60):
        end = time.time() + wait
        while time.time() < end:
            message = self.read(0.5)
            if message is None:
                continue
            if message.get("closed"):
                return {"error": "closed"}
            if "method" in message and "id" in message:
                self.answer(message, on_request)
            elif done(message):
                return message
        return {"error": "timeout"}

    def answer(self, message, on_request):
        reply = on_request(message) if on_request else None
        if reply is None:
            self.send({"id": message["id"], "error": {"code": -32601, "message": "Method not found"}})
        else:
            self.send({"id": message["id"], "result": reply})

    def stderr(self):
        return open(self.stderr_path, errors="replace").read()

    def notifications(self, method):
        return [m for m in self.log if m.get("method") == method]

    def stop(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=8)
        except Exception:
            try:
                os.killpg(self.p.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass


class Sandbox:
    """One isolated HOME, CODEX_HOME and work folder (a git repository, so the program trusts nothing by name)."""

    def __init__(self, port, config="", files=None, project_config=None, rules=None, project_rules=None, trust_project=False):
        self.root = tempfile.mkdtemp(prefix="case-", dir=BASE)
        for folder in ("home", "chome", "work"):
            os.makedirs(os.path.join(self.root, folder))
        self.home, self.codex_home, self.work = (os.path.join(self.root, f) for f in ("home", "chome", "work"))
        subprocess.run(["git", "init", "-q", self.work], check=True)
        open(os.path.join(self.codex_home, "config.toml"), "w").write(
            'model = "fake-model"\nmodel_provider = "fake"\n[model_providers.fake]\nname = "Fake"\n'
            'base_url = "http://127.0.0.1:%d/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n' % port + config)
        for name, text in (files or {}).items():
            path = os.path.join(self.work, name)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            open(path, "w").write(text)
        if project_config:
            os.makedirs(os.path.join(self.work, ".codex"))
            open(os.path.join(self.work, ".codex", "config.toml"), "w").write(project_config)
        if project_rules:
            os.makedirs(os.path.join(self.work, ".codex", "rules"), exist_ok=True)
            open(os.path.join(self.work, ".codex", "rules", "project.rules"), "w").write(project_rules)
        if trust_project:
            with open(os.path.join(self.codex_home, "config.toml"), "a") as handle:
                handle.write('\n[projects."%s"]\ntrust_level = "trusted"\n' % self.work)
        if rules:
            os.makedirs(os.path.join(self.codex_home, "rules"))
            open(os.path.join(self.codex_home, "rules", "default.rules"), "w").write(rules)

    def env(self):
        return {"HOME": self.home, "CODEX_HOME": self.codex_home, "PATH": "/usr/bin:/bin"}

    def read(self, name):
        path = os.path.join(self.work, name)
        return open(path).read() if os.path.exists(path) else None


def cleanup():
    shutil.rmtree(BASE, ignore_errors=True)
