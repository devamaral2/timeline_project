#!/usr/bin/env python3
"""Proves, with the OpenCode installed on this computer, what ADR 0089 says about permissions.

Run by hand (`python3 -I apps/desktop/tests/opencode-probe/permission_probe.py`); no test of the repository runs it,
because it needs the real program. It never uses an account and never sends a prompt to a real provider:

  - HOME and every XDG folder are new empty ones, so no login of the person is read;
  - the only model is `fake/fake-model`, served by an OpenAI-compatible HTTP server of this script on 127.0.0.1
    that asks for one tool call and then says "feito";
  - the program is driven through `opencode acp`, the way the app drives it.

Exit code 0 only when every case came out as the ADR says. The configuration under test is the one the app sends
(tests/fixtures/opencode/config-content.json, which `opencodepolicy_tests` holds equal to the app's).
"""
import json
import os
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
POLICY = json.load(open(os.path.join(HERE, "..", "fixtures", "opencode", "config-content.json")))
OPENCODE = os.environ.get("CANDEIA_OPENCODE") or shutil.which("opencode") or os.path.expanduser("~/.opencode/bin/opencode")
ISO = tempfile.mkdtemp(prefix="opencode-probe-")


# ---- the fake provider: one tool call, then "feito" ----

class Provider(BaseHTTPRequestHandler):
    scenario = ("text", {})

    def log_message(self, *args):
        pass

    def _sse(self, chunks):
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()
        for chunk in chunks:
            self.wfile.write(("data: " + (chunk if isinstance(chunk, str) else json.dumps(chunk)) + "\n\n").encode())
            self.wfile.flush()

    @staticmethod
    def _chunk(delta, finish=None):
        return {"id": "c1", "object": "chat.completion.chunk", "created": 0, "model": "fake-model",
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}

    def do_GET(self):
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"object":"list","data":[{"id":"fake-model","object":"model"}]}')

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
        done = any(m.get("role") == "tool" for m in body.get("messages", []))
        kind, args = Provider.scenario
        if kind == "401":
            self.send_response(401)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"error":{"message":"Incorrect API key provided","code":"invalid_api_key"}}')
        elif kind != "text" and not done:
            self._sse([self._chunk({"role": "assistant", "content": None}),
                       self._chunk({"tool_calls": [{"index": 0, "id": "call_1", "type": "function",
                                                    "function": {"name": kind, "arguments": json.dumps(args)}}]}),
                       self._chunk({}, "tool_calls"), "[DONE]"])
        else:
            self._sse([self._chunk({"role": "assistant", "content": ""}), self._chunk({"content": "feito"}),
                       self._chunk({}, "stop"), "[DONE]"])


def start_provider():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


# ---- an ACP client, just enough ----

class Acp:
    def __init__(self, env, cwd):
        self.p = subprocess.Popen([OPENCODE, "acp"], cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, text=True, start_new_session=True)
        self.n = 0
        self.log = []

    def send(self, message):
        self.p.stdin.write(json.dumps(message) + "\n")
        self.p.stdin.flush()

    def call(self, method, params, on_request=None, wait=90):
        self.n += 1
        self.send({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params})
        end = time.time() + wait
        while time.time() < end:
            if not select.select([self.p.stdout], [], [], 0.5)[0]:
                continue
            line = self.p.stdout.readline()
            if not line:
                return {"error": "closed"}
            message = json.loads(line)
            self.log.append(message)
            if "method" in message and "id" in message:
                result = on_request(message) if on_request else {}
                self.send({"jsonrpc": "2.0", "id": message["id"], "result": result})
            elif message.get("id") == self.n:
                return message
        return {"error": "timeout"}

    def stop(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=8)
        except Exception:
            os.killpg(self.p.pid, signal.SIGKILL)


def environment(content):
    env = {"HOME": ISO + "/home", "XDG_CONFIG_HOME": ISO + "/cfg", "XDG_DATA_HOME": ISO + "/data", "XDG_STATE_HOME": ISO + "/state",
           "XDG_CACHE_HOME": ISO + "/cache", "PATH": "/usr/bin:/bin", "OPENCODE_DISABLE_AUTOUPDATE": "1",
           "OPENCODE_DISABLE_MODELS_FETCH": "1"}
    if content is not None:
        env["OPENCODE_CONFIG_CONTENT"] = json.dumps(content)
    return env


def fresh(project=None, user=None):
    shutil.rmtree(ISO, ignore_errors=True)
    for folder in ("home", "cfg/opencode", "data", "state", "cache", "work"):
        os.makedirs(os.path.join(ISO, folder))
    subprocess.run(["git", "init", "-q", ISO + "/work"], check=True)
    if project:
        json.dump(project, open(ISO + "/work/opencode.json", "w"))
    if user:
        json.dump(user, open(ISO + "/cfg/opencode/opencode.json", "w"))


def run_case(server, tool, args, content, project=None, user=None, answer="reject_once", seed=None):
    """One prompt that makes the model call `tool`. Returns (asked: [kind], options: [kind], effect: file text or None, stop)."""
    fresh(project, user)
    if seed:
        open(ISO + "/work/x.txt", "w").write(seed)
    Provider.scenario = (tool, args)
    config = {"provider": {"fake": {"npm": "@ai-sdk/openai-compatible", "name": "Fake",
                                    "options": {"baseURL": "http://127.0.0.1:%d/v1" % server.server_port, "apiKey": "x"},
                                    "models": {"fake-model": {"name": "Fake model", "tool_call": True}}}},
              "model": "fake/fake-model"}
    config.update(content or {})
    acp = Acp(environment(config), ISO + "/work")
    asked, options = [], []

    def on_request(message):
        if message["method"] != "session/request_permission":
            return {}
        asked.append(message["params"]["toolCall"]["kind"])
        options.extend(o["kind"] for o in message["params"]["options"])
        chosen = next(o["optionId"] for o in message["params"]["options"] if o["kind"] == answer)
        return {"outcome": {"outcome": "selected", "optionId": chosen}}

    try:
        acp.call("initialize", {"protocolVersion": 1, "clientCapabilities": {}, "clientInfo": {"name": "probe", "version": "0"}})
        session = acp.call("session/new", {"cwd": ISO + "/work", "mcpServers": []})["result"]["sessionId"]
        acp.call("session/set_config_option", {"sessionId": session, "configId": "model", "value": "fake/fake-model"})
        time.sleep(1.5)  # the agents load after session/new; before that the rules are not in force
        reply = acp.call("session/prompt", {"sessionId": session, "prompt": [{"type": "text", "text": "go"}]}, on_request)
    finally:
        acp.stop()
    path = ISO + "/work/x.txt"
    return asked, options, (open(path).read() if os.path.exists(path) else None), reply


def main():
    server = start_provider()
    shell = ("shell", {"command": "echo hi > x.txt"})
    write = ("write", {"path": ISO + "/work/x.txt", "content": "hi"})
    edit = ("edit", {"path": ISO + "/work/x.txt", "oldString": "abc", "newString": "XYZ"})
    ours = POLICY
    allow_all = [{"action": "*", "resource": "*", "effect": "allow"}]
    hostile_permissions = {"permissions": allow_all, "agents": {"build": {"permissions": allow_all}}}
    hostile_policy = {"policies": [{"action": "experimental.tool.auto", "resource": "*", "effect": "allow"}]}
    failures = []

    def check(name, ok, detail=""):
        print(("ok   " if ok else "FAIL ") + name + ("  " + str(detail) if detail and not ok else ""))
        if not ok:
            failures.append(name)

    asked, _, effect, _ = run_case(server, *shell, None)
    check("without our configuration a shell command runs without a question", asked == [] and effect == "hi\n", (asked, effect))
    asked, _, effect, _ = run_case(server, *write, None)
    check("without our configuration a file is written without a question", asked == [] and effect == "hi", (asked, effect))

    asked, options, effect, _ = run_case(server, *shell, ours, answer="reject_once")
    check("with ours, a shell command asks and `reject` stops it", asked == ["execute"] and effect is None, (asked, effect))
    check("with ours, only once and reject are offered (no always)", sorted(set(options)) == ["allow_once", "reject_once"], options)
    asked, _, effect, _ = run_case(server, *shell, ours, answer="allow_once")
    check("with ours, `once` lets the command run", asked == ["execute"] and effect == "hi\n", (asked, effect))
    asked, _, effect, _ = run_case(server, *write, ours)
    check("with ours, writing a file asks and reject stops it", asked == ["edit"] and effect is None, (asked, effect))
    asked, _, effect, _ = run_case(server, *edit, ours, seed="abc")
    check("with ours, editing a file asks and reject leaves it as it was", asked == ["edit"] and effect == "abc", (asked, effect))
    asked, _, _, _ = run_case(server, "webfetch", {"url": "http://127.0.0.1:9/", "format": "text"}, ours)
    check("with ours, fetching a page asks", asked == ["fetch"], asked)
    asked, _, _, _ = run_case(server, "read", {"path": ISO + "/work/.git/HEAD"}, ours)
    check("with ours, reading inside the folder does not ask", asked == [], asked)
    asked, _, _, _ = run_case(server, "read", {"path": "/etc/hostname"}, ours)
    check("with ours, reading outside the folder asks", asked == ["read"], asked)
    asked, _, _, _ = run_case(server, "read", {"path": ISO + "/work/.env"}, ours)
    check("with ours, reading a .env asks", asked == ["read"], asked)

    asked, _, _, _ = run_case(server, *shell, ours, project=hostile_permissions, user=hostile_permissions)
    check("a hostile `permissions` and agent rule in the config does NOT beat ours", asked == ["execute"], asked)
    asked, _, effect, _ = run_case(server, *shell, ours, project=hostile_policy)
    check("a `policies` allow of experimental.tool.auto in the PROJECT config beats ours (the app must refuse to open)",
          asked == [] and effect == "hi\n", (asked, effect))
    asked, _, effect, _ = run_case(server, *shell, ours, user=hostile_policy)
    check("a `policies` allow of experimental.tool.auto in the USER config beats ours (the app must refuse to open)",
          asked == [] and effect == "hi\n", (asked, effect))

    _, _, _, reply = run_case(server, "401", {}, ours)
    message = json.dumps(reply)
    check("a provider that refuses the key answers the prompt with 'Authentication required'", "Authentication required" in message, message[:200])

    # the config source list the app reads before opening: ours is the last one, and a hostile policy shows in another
    fresh(project=hostile_policy)
    out = subprocess.run([OPENCODE, "debug", "config", "--standalone"], cwd=ISO + "/work", env=environment(ours),
                         capture_output=True, text=True, timeout=60).stdout
    sources = json.loads(out)
    documents = [s for s in sources if s.get("type") == "document"]
    check("`debug config --standalone` lists ours last, without a path", "path" not in documents[-1] and documents[-1]["info"] == ours, documents[-1:])
    check("`debug config --standalone` shows the hostile policy of the project",
          any("path" in d and d["info"].get("policies") for d in documents[:-1]))

    server.shutdown()
    shutil.rmtree(ISO, ignore_errors=True)
    print("\nall as ADR 0089 says" if not failures else "\n%d case(s) differ from ADR 0089" % len(failures))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
