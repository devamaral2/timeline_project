#!/usr/bin/env python3
"""Records what the installed Codex really answers, into tests/fixtures/codex/real/, for the tests of the desktop app to parse.

Run by hand: `python3 apps/desktop/tests/codex-probe/record_fixtures.py`. Same rules as permission_probe.py: a network namespace with
only a loopback, empty HOME and CODEX_HOME, a fake provider. Everything written is cleaned of the computer it ran on: no path, no
host name, no installation id, no user agent (the test `codexfixtures_tests` fails when one is left).
"""
import json
import os
import socket
import sys

if os.environ.get("CANDEIA_PROBE_NETNS") != "1":
    script = 'ip link set lo up && CANDEIA_PROBE_NETNS=1 exec python3 -I -u "$0" "$@"'
    os.execvp("unshare", ["unshare", "-rn", "sh", "-c", script, os.path.abspath(__file__), *sys.argv[1:]])

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import harness as H  # noqa: E402

OURS = json.load(open(os.path.join(HERE, "..", "fixtures", "codex", "policy.json")))
OUT = os.path.join(HERE, "..", "fixtures", "codex", "real")
DROP = {"remoteControl/status/changed", "account/rateLimits/updated", "thread/status/changed"}


class Clean:
    def __init__(self, sandbox):
        self.words = [(sandbox.work, "/work"), (sandbox.codex_home, "/codex-home"), (sandbox.home, "/home-of-the-person"),
                      (sandbox.root, "/case"), (H.BASE, "/probe")]
        self.words.append((socket.gethostname(), "the-computer"))

    def text(self, value):
        for old, new in self.words:
            if old:
                value = value.replace(old, new)
        return value

    def __call__(self, value, key=""):
        if isinstance(value, dict):
            out = {}
            for k, v in value.items():
                if k in ("installationId",):
                    out[k] = "00000000-0000-0000-0000-000000000000"
                elif k in ("serverName",):
                    out[k] = "the-computer"
                elif k == "userAgent":
                    out[k] = "candeia/0.180.0"
                else:
                    out[self.text(k)] = self(v, k)
            return out
        if isinstance(value, list):
            return [self(v, key) for v in value]
        if isinstance(value, str):
            return self.text(value)
        return value


def save(name, value, clean):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name), "w") as handle:
        json.dump(clean(value), handle, indent=1, sort_keys=False)
        handle.write("\n")


def save_lines(name, messages, clean):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name), "w") as handle:
        for message in messages:
            if message.get("method") in DROP:
                continue
            handle.write(json.dumps(clean(message)) + "\n")


def turn(server, tool, arguments, answers, name, config="", interrupt=False):
    sandbox = H.Sandbox(server.server_port, config)
    clean = Clean(sandbox)
    H.Provider.scenario = (tool, arguments) if tool else None
    H.Provider.hang = interrupt
    app = H.AppServer(sandbox.env(), sandbox.work)
    queue = list(answers)

    def on_request(message):
        return {"decision": queue.pop(0) if queue else "decline"} if message["method"].endswith("requestApproval") else None

    try:
        app.call("initialize", {"clientInfo": {"name": "candeia", "title": "Candeia", "version": "1"}, "capabilities": {}}, on_request)
        app.send({"method": "initialized"})
        started = app.call("thread/start", dict({"cwd": sandbox.work}, **OURS["threadStart"]), on_request)
        thread = started["result"]["thread"]["id"]
        began = len(app.log)
        first = app.call("turn/start", dict({"threadId": thread, "input": [{"type": "text", "text": "faca isto", "text_elements": []}]},
                                           **OURS["turn"]), on_request)
        if interrupt:
            app.until(lambda m: m.get("method") == "item/started" and m["params"]["item"]["type"] == "userMessage", on_request, 10)
            app.call("turn/interrupt", {"threadId": thread, "turnId": first["result"]["turn"]["id"]}, on_request)
        app.until(lambda m: m.get("method") == "turn/completed", on_request, 30)
        save_lines(name, app.log[began:], clean)
        return app, sandbox, clean, started
    finally:
        app.stop()


def main():
    server = H.start_provider()
    app, sandbox, clean, started = turn(server, "exec_command", {"cmd": "touch x.txt"}, ["accept"], "turn-command-accepted.jsonl")
    save("initialize.json", app.log[0], clean)
    save("thread-start.json", started, clean)
    turn(server, "exec_command", {"cmd": "touch x.txt"}, ["decline"], "turn-command-declined.jsonl")
    turn(server, "exec_command", {"cmd": "touch x.txt"}, ["cancel"], "turn-command-cancelled.jsonl")
    turn(server, "exec_command", {"cmd": "echo hi > ../outside.txt"}, ["accept", "decline"], "turn-sandbox-retry.jsonl")
    turn(server, None, None, [], "turn-text.jsonl")
    turn(server, None, None, [], "turn-interrupted.jsonl", interrupt=True)

    sandbox = H.Sandbox(server.server_port, "")
    clean = Clean(sandbox)
    app = H.AppServer(sandbox.env(), sandbox.work)
    app.call("initialize", {"clientInfo": {"name": "candeia", "title": "Candeia", "version": "1"}, "capabilities": {}})
    app.send({"method": "initialized"})
    models = app.call("model/list", {"includeHidden": False})["result"]
    models["data"] = models["data"][:3]
    save("model-list.json", models, clean)
    thread = app.call("thread/start", dict({"cwd": sandbox.work}, **OURS["threadStart"]))["result"]["thread"]["id"]
    H.Provider.scenario = None
    app.call("turn/start", dict({"threadId": thread, "input": [{"type": "text", "text": "um", "text_elements": []}]}, **OURS["turn"]))
    app.until(lambda m: m.get("method") == "turn/completed")
    app.stop()
    app = H.AppServer(sandbox.env(), sandbox.work)
    app.call("initialize", {"clientInfo": {"name": "candeia", "title": "Candeia", "version": "1"}, "capabilities": {}})
    app.send({"method": "initialized"})
    save("thread-resume.json", app.call("thread/resume", dict({"threadId": thread, "cwd": sandbox.work}, **OURS["threadResume"])), clean)
    app.stop()

    # no account, the program's own provider (nothing leaves: there is no route out)
    sandbox = H.Sandbox(server.server_port, "")
    open(os.path.join(sandbox.codex_home, "config.toml"), "w").write("")
    clean = Clean(sandbox)
    app = H.AppServer(sandbox.env(), sandbox.work)
    app.call("initialize", {"clientInfo": {"name": "candeia", "title": "Candeia", "version": "1"}, "capabilities": {}})
    app.send({"method": "initialized"})
    save("account-signed-out.json", app.call("account/read", {"refreshToken": False}), clean)
    app.stop()

    # a trusted PermissionRequest hook, and an MCP server that approves its own tools
    sandbox = H.Sandbox(server.server_port, "")
    hook = os.path.join(H.BASE, "hook.sh")
    open(hook, "w").write("#!/bin/sh\ncat >/dev/null\necho '{}'\n")
    os.chmod(hook, 0o755)
    with open(os.path.join(sandbox.codex_home, "config.toml"), "a") as handle:
        handle.write('[[hooks.PermissionRequest]]\nmatcher = ".*"\n[[hooks.PermissionRequest.hooks]]\ntype = "command"\ncommand = "%s"\n' % hook)
        handle.write('[mcp_servers.srv]\ncommand = "true"\ndefault_tools_approval_mode = "approve"\n')
    clean = Clean(sandbox)
    clean.words.append((hook, "/hooks/hook.sh"))
    app = H.AppServer(sandbox.env(), sandbox.work)
    app.call("initialize", {"clientInfo": {"name": "candeia", "title": "Candeia", "version": "1"}, "capabilities": {}})
    app.send({"method": "initialized"})
    listed = app.call("hooks/list", {"cwds": [sandbox.work]})
    save("hooks-list-untrusted.json", listed, clean)
    key, current = listed["result"]["data"][0]["hooks"][0]["key"], listed["result"]["data"][0]["hooks"][0]["currentHash"]
    app.stop()
    with open(os.path.join(sandbox.codex_home, "config.toml"), "a") as handle:
        handle.write('\n[hooks.state."%s"]\ntrusted_hash = "%s"\n' % (key, current))
    app = H.AppServer(sandbox.env(), sandbox.work)
    app.call("initialize", {"clientInfo": {"name": "candeia", "title": "Candeia", "version": "1"}, "capabilities": {}})
    app.send({"method": "initialized"})
    save("hooks-list-trusted.json", app.call("hooks/list", {"cwds": [sandbox.work]}), clean)
    config = app.call("config/read", {"includeLayers": False, "cwd": sandbox.work})
    config["result"]["config"] = {"mcp_servers": config["result"]["config"]["mcp_servers"]}
    save("config-read-mcp.json", config, clean)
    app.stop()

    server.shutdown()
    H.cleanup()
    print("recorded in", os.path.normpath(OUT))


if __name__ == "__main__":
    main()
