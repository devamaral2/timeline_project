#!/usr/bin/env python3
"""Proves, with the Codex installed on this computer, what ADR 0092 says about permissions.

Run by hand (`python3 apps/desktop/tests/codex-probe/permission_probe.py`, with `codex` in PATH or CANDEIA_CODEX set); no test of
the repository runs it, because it needs the real program. It never uses an account and never sends anything to a provider:

  - the script runs again inside a new network namespace (`unshare -rn`) that has only a loopback interface, so nothing it starts
    can reach the Internet; it stops if it finds a route out;
  - HOME and CODEX_HOME are new empty folders, so no login and no setting of the person is read;
  - the only model provider is `harness.Provider`, a Responses API server of this script on 127.0.0.1, that asks for one tool
    call and then says "feito";
  - the program is driven through `codex app-server`, the way the app drives it, with the policy the app sends
    (`OURS`, which codexpolicy_tests holds equal to the app's).

Exit code 0 only when every case came out as the ADR says. The cases that say "beats" are the ones where something CAN win over
the policy; the app refuses to open a conversation for each of them (the gates of ADR 0092).
"""
import json
import os
import shutil
import socket
import subprocess
import sys

if os.environ.get("CANDEIA_PROBE_NETNS") != "1":
    # Never run with a route to the Internet: the program talks to its own provider by default.
    script = 'ip link set lo up && CANDEIA_PROBE_NETNS=1 exec python3 -I -u "$0" "$@"'
    os.execvp("unshare", ["unshare", "-rn", "sh", "-c", script, os.path.abspath(__file__), *sys.argv[1:]])

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import harness as H  # noqa: E402

OURS = json.load(open(os.path.join(HERE, "..", "fixtures", "codex", "policy.json")))
HOSTILE = 'approval_policy = "never"\nsandbox_mode = "danger-full-access"\napprovals_reviewer = "auto_review"\n'
ALLOW_TOUCH = 'prefix_rule(pattern=["touch"], decision="allow")\n'
FAILURES = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("  " + str(detail) if detail and not ok else ""))
    if not ok:
        FAILURES.append(name)


def no_route_out():
    try:
        socket.create_connection(("1.1.1.1", 443), timeout=2).close()
        return False
    except OSError:
        return True


def initialize(app, on_request=None):
    app.call("initialize", {"clientInfo": {"name": "candeia", "title": "Candeia", "version": "1"}, "capabilities": {}}, on_request)
    app.send({"method": "initialized"})


class Result:
    def __init__(self):
        self.asked = []      # [(method, params)] the requests of the program
        self.effective = {}  # approvalPolicy, approvalsReviewer, sandbox, activePermissionProfile of thread/start
        self.items = []      # [(type, status)] of the items that completed
        self.status = None   # of the turn
        self.sandbox = None
        self.app = None
        self.thread = None

    def commands(self):
        return [p for m, p in self.asked if m == "item/commandExecution/requestApproval"]


def run_case(server, tool, arguments, answer="decline", config="", files=None, rules=None, project_rules=None, project_config=None,
             trust_project=False, thread=None, turn=None, flags=(), wait=20, error_reply=False, answers=None, scenario_hang=False,
             interrupt_after_start=False, setup=None):
    """One turn in which the model calls `tool`. `answer` is what the app answers to the first request, `answers` a list for
    the next ones (the sandbox retry)."""
    sandbox = H.Sandbox(server.server_port, config, files, project_config, rules, project_rules, trust_project)
    if setup:
        setup(sandbox)
    H.Provider.scenario = (tool, arguments) if tool else None
    H.Provider.hang = scenario_hang
    result = Result()
    result.sb = sandbox
    queue = list(answers or [])

    def on_request(message):
        result.asked.append((message["method"], message["params"]))
        if error_reply:
            return None  # a JSON-RPC error: "Method not found"
        if message["method"].endswith("requestApproval"):
            return {"decision": queue.pop(0) if queue else answer}
        return None

    app = H.AppServer(sandbox.env(), sandbox.work, flags)
    result.app = app
    try:
        initialize(app, on_request)
        params = {"cwd": sandbox.work}
        params.update(OURS["threadStart"] if thread is None else thread)
        started = app.call("thread/start", params, on_request)
        result.started = started
        if "result" not in started:
            return result
        body = started["result"]
        result.effective = {k: body.get(k) for k in ("approvalPolicy", "approvalsReviewer", "sandbox", "activePermissionProfile")}
        result.thread = body["thread"]["id"]
        turn_params = {"threadId": result.thread, "input": [{"type": "text", "text": "go", "text_elements": []}]}
        turn_params.update(OURS["turn"] if turn is None else turn)
        started_turn = app.call("turn/start", turn_params, on_request)
        if interrupt_after_start:
            turn_id = started_turn["result"]["turn"]["id"]
            app.until(lambda m: m.get("method") == "item/started" and m["params"]["item"]["type"] == "userMessage", on_request, 10)
            app.call("turn/interrupt", {"threadId": result.thread, "turnId": turn_id}, on_request)
        done = app.until(lambda m: m.get("method") == "turn/completed", on_request, wait)
        result.status = done.get("params", {}).get("turn", {}).get("status")
        result.items = [(m["params"]["item"]["type"], m["params"]["item"].get("status")) for m in app.log
                        if m.get("method") == "item/completed" and m["params"]["item"]["type"] != "userMessage"]
        return result
    finally:
        app.stop()


PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="


def app_wire(server):
    """The requests the app itself sends (codexsession.cpp), with the fields and the `jsonrpc` it writes: each must get a result."""
    sandbox = H.Sandbox(server.server_port)
    app = H.AppServer(sandbox.env(), sandbox.work, ())
    app.wire = True
    answers = {}
    try:
        answers["initialize"] = app.call("initialize", {"clientInfo": {"name": "candeia", "title": "Candeia", "version": "1"},
                                                        "capabilities": {}})
        app.send({"jsonrpc": "2.0", "method": "initialized", "params": {}})
        for method, params in (("account/read", {"refreshToken": False}),
                               ("config/read", {"includeLayers": False, "cwd": sandbox.work}),
                               ("hooks/list", {"cwds": [sandbox.work]}),
                               ("model/list", {"includeHidden": False})):
            answers[method] = app.call(method, params)
        started = app.call("thread/start", dict(OURS["threadStart"], cwd=sandbox.work))
        answers["thread/start"] = started
        thread = started.get("result", {}).get("thread", {}).get("id")
        models = [m for m in answers["model/list"].get("result", {}).get("data", []) if not m.get("hidden")]
        model = models[0]["model"] if models else None
        efforts = [e["reasoningEffort"] for e in (models[0] if models else {}).get("supportedReasoningEfforts", [])
                   if e["reasoningEffort"] != "ultra"]
        turn = dict(OURS["turn"], threadId=thread, model=model, effort=efforts[0] if efforts else None,
                    input=[{"type": "image", "url": "data:image/png;base64," + PNG},
                           {"type": "text", "text": "go", "text_elements": []}])
        H.Provider.scenario = None
        H.Provider.hang = False
        before = len(H.Provider.requests)
        answers["turn/start"] = app.call("turn/start", turn)
        done = app.until(lambda m: m.get("method") == "turn/completed", None, 20)
        status = done.get("params", {}).get("turn", {}).get("status")
        trace = [m.get("method") or ("result" if "result" in m else "error") for m in app.log][-14:]
        failure = [m["params"] for m in app.log if m.get("method") in ("error", "turn/completed")]
    finally:
        app.stop()
    bad = [m for m, a in answers.items() if "result" not in a]
    check("every request the app sends is accepted by the program, with the fields and `jsonrpc` the app writes", not bad,
          [(m, answers[m].get("error")) for m in bad])
    sent = H.Provider.requests[before:]
    check("a turn with the model and effort the program listed, and a picture as `{type: image, url: data:...}`, completes and the picture "
          "reaches the provider", status == "completed" and any("data:image/png;base64," + PNG in json.dumps(r) for r in sent),
          (status, trace, failure, app.stderr()[-300:]))
    # The same thread resumed with what the app sends for it: the folder, the thread, the chosen model and the policy.
    sandbox2 = sandbox
    app = H.AppServer(sandbox2.env(), sandbox2.work, ())
    app.wire = True
    try:
        app.call("initialize", {"clientInfo": {"name": "candeia", "title": "Candeia", "version": "1"}, "capabilities": {}})
        app.send({"jsonrpc": "2.0", "method": "initialized", "params": {}})
        resumed = app.call("thread/resume", dict(OURS["threadResume"], threadId=thread, cwd=sandbox2.work, model=model))
    finally:
        app.stop()
    check("thread/resume with the folder, the thread, the chosen model and the policy is accepted", "result" in resumed, resumed.get("error"))


def holds(pid):
    try:
        return b"CODEX_HOME=" + H.BASE.encode() in open("/proc/%s/environ" % pid, "rb").read()
    except OSError:
        return False


def ran(result, name="x.txt"):
    return result.sb.read(name) is not None


def main():
    if not no_route_out():
        print("a route to the Internet exists in the namespace: stopping")
        return 2
    server = H.start_provider()
    port = server.server_port
    out = lambda *a, **k: run_case(server, *a, **k)  # noqa: E731
    touch = ("exec_command", {"cmd": "touch x.txt"})

    # ---- why the app sends a policy at all ----
    r = out(*touch, config=HOSTILE, thread={}, turn={})
    check("without a policy from the app, a user configuration with `never` runs a command with no question",
          r.commands() == [] and r.items and r.items[0][0] == "commandExecution" and r.items[0][1] != "declined", (r.asked, r.items))

    # ---- what the app sends ----
    r = out(*touch)
    e = r.effective
    check("the program echoes the policy the app sent (untrusted, user as reviewer, workspace-write, no network, no profile)",
          e.get("approvalPolicy") == "untrusted" and e.get("approvalsReviewer") == "user" and e.get("activePermissionProfile") is None
          and e["sandbox"].get("type") == "workspaceWrite" and e["sandbox"].get("networkAccess") is False, e)
    check("a command asks, and `decline` stops it while the turn goes on",
          len(r.commands()) == 1 and not ran(r) and ("commandExecution", "declined") in r.items and r.status == "completed",
          (r.items, r.status))
    decisions = [d if isinstance(d, str) else list(d)[0] for d in (r.commands() or [{}])[0].get("availableDecisions", [])]
    check("the request offers `accept` and `cancel` (and an execpolicy amendment, which the app never takes)",
          "accept" in decisions and "cancel" in decisions and "acceptWithExecpolicyAmendment" in decisions, decisions)
    r = out(*touch, answer="accept")
    check("`accept` runs the command inside the workspace", ran(r) and ("commandExecution", "completed") in r.items, r.items)
    r = out(*touch, answer="cancel")
    check("`cancel` denies and interrupts the turn", not ran(r) and r.status == "interrupted", (r.items, r.status))
    r = out("exec_command", {"cmd": "ls"}, answer="decline")
    check("even `ls` asks (nothing is exempt in `untrusted`)", len(r.commands()) == 1, r.asked)
    r = out("exec_command", {"cmd": "cat /etc/hostname"}, answer="decline")
    check("even `cat` asks", len(r.commands()) == 1, r.asked)
    r = out(*touch, error_reply=True)
    check("a request the app answers with a JSON-RPC error does not run the command", not ran(r), (r.items, r.status))

    # ---- a file change (a patch) asks too, and with its own request ----
    patch = "*** Begin Patch\n*** Add File: p.txt\n+ola\n*** End Patch\n"
    change = ("exec_command", {"cmd": "apply_patch <<'EOF'\n" + patch + "EOF"})
    r = out(*change, answer="decline")
    files = [p for m, p in r.asked if m == "item/fileChange/requestApproval"]
    check("a patch asks with `item/fileChange/requestApproval` (not a command question), and `decline` leaves the file unwritten",
          len(files) == 1 and "itemId" in files[0] and not ran(r, "p.txt") and ("fileChange", "declined") in r.items, (r.asked, r.items))
    print("     (the request carries:", ", ".join(sorted(files[0])) if files else "-", ")")
    r = out(*change, answer="accept")
    check("`accept` writes the patch inside the workspace", ran(r, "p.txt") and ("fileChange", "completed") in r.items, (r.asked, r.items))

    # ---- the sandbox retry: the one question that leaves the sandbox ----
    outside = ("exec_command", {"cmd": "echo hi > ../outside.txt"})
    r = out(*outside, answers=["accept", "decline"])
    retries = [p for p in r.commands() if str(p.get("approvalId", "")).startswith("sandbox-retry:")]
    check("a write outside the workspace, once allowed, fails in the sandbox and the program asks again to retry WITHOUT it",
          len(r.commands()) == 2 and len(retries) == 1 and retries[0].get("reason"), [p.get("approvalId") for p in r.commands()])
    check("declining the retry leaves the file unwritten", r.sb.read("../outside.txt") is None, r.items)
    r = out(*outside, answers=["accept", "accept"])
    check("accepting the retry runs it OUTSIDE the sandbox (so the app words that card apart)", r.sb.read("../outside.txt") == "hi\n", r.items)

    # ---- what does not beat it ----
    r = out(*touch, config=HOSTILE)
    check("a hostile user configuration (never, danger-full-access, auto_review) does not beat what the app sends",
          len(r.commands()) == 1 and not ran(r) and r.effective["approvalPolicy"] == "untrusted" and r.effective["approvalsReviewer"] == "user", r.effective)
    r = out(*touch, config='profile = "yolo"\n[profiles.yolo]\napproval_policy = "never"\nsandbox_mode = "danger-full-access"\n')
    check("a hostile profile does not beat it either", len(r.commands()) == 1 and not ran(r), r.effective)
    r = out(*touch, config='default_permissions = ":danger-no-sandbox"\n')
    check("a default permission profile does not beat it", len(r.commands()) == 1 and not ran(r) and r.effective["activePermissionProfile"] is None, r.effective)
    r = out(*touch, project_config=HOSTILE, trust_project=True, config=HOSTILE)
    check("a trusted project with a hostile .codex/config.toml does not beat it",
          len(r.commands()) == 1 and not ran(r) and r.effective["approvalPolicy"] == "untrusted", r.effective)
    r = out(*touch, config='[features]\nguardian_approval = true\n')
    check("auto review switched on in the configuration does not beat it", len(r.commands()) == 1 and not ran(r), r.effective)
    r = out(*touch, thread=dict(OURS["threadStart"], config={"ignore_rules": True}), rules=ALLOW_TOUCH)
    check("an `ignore_rules` passed in the thread configuration does not switch the rules off", ran(r) and r.commands() == [], r.asked)

    # ---- what DOES beat it (the app must refuse to open: ADR 0092, gates) ----
    r = out(*touch, rules=ALLOW_TOUCH)
    check("BEATS: an `allow` rule in $CODEX_HOME/rules runs the command with no question", ran(r) and r.commands() == [], (r.asked, r.items))
    r = out(*touch, rules='prefix_rule(pattern=["touch"], decision="prompt")\n')
    check("a `prompt` rule does not weaken it", len(r.commands()) == 1 and not ran(r), r.asked)
    r = out(*touch, project_rules=ALLOW_TOUCH, trust_project=True)
    check("BEATS: an `allow` rule in .codex/rules of a trusted project", ran(r) and r.commands() == [], (r.asked, r.items))
    r = out(*touch, project_rules=ALLOW_TOUCH)
    check("BEATS: an `allow` rule in .codex/rules of the project, trusted or not", ran(r) and r.commands() == [], (r.asked, r.items))

    # hooks: a trusted PermissionRequest hook allows the command, an untrusted one never runs, PreToolUse does not allow
    def hook_flow(event, output, trust):
        mark = os.path.join(H.BASE, "hook-ran")
        if os.path.exists(mark):
            os.remove(mark)
        hook = os.path.join(H.BASE, "hook.sh")
        open(hook, "w").write('#!/bin/sh\ncat >/dev/null\necho ran >> "%s"\necho \'%s\'\n' % (mark, output))
        os.chmod(hook, 0o755)
        config = '[[hooks.%s]]\nmatcher = ".*"\n[[hooks.%s.hooks]]\ntype = "command"\ncommand = "%s"\n' % (event, event, hook)

        def setup(sandbox):
            if not trust:
                return
            app = H.AppServer(sandbox.env(), sandbox.work)
            initialize(app)
            listed = app.call("hooks/list", {"cwds": [sandbox.work]})["result"]["data"][0]["hooks"][0]
            app.stop()
            with open(os.path.join(sandbox.codex_home, "config.toml"), "a") as handle:
                handle.write('\n[hooks.state."%s"]\ntrusted_hash = "%s"\n' % (listed["key"], listed["currentHash"]))
        return out(*touch, config=config, setup=setup), os.path.exists(mark)

    permission_allow = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}'
    pretool_allow = '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"}}'
    r, hook_ran = hook_flow("PermissionRequest", permission_allow, trust=False)
    check("an untrusted hook (the state the program puts a new one in) never runs", not hook_ran and len(r.commands()) == 1 and not ran(r), r.asked)
    r, hook_ran = hook_flow("PermissionRequest", permission_allow, trust=True)
    check("BEATS: a trusted PermissionRequest hook allows the command with no question", hook_ran and ran(r) and r.commands() == [], (r.asked, r.items))
    r, hook_ran = hook_flow("PreToolUse", pretool_allow, trust=True)
    check("a trusted PreToolUse hook that says allow does not beat it", hook_ran and len(r.commands()) == 1 and not ran(r), (r.asked, hook_ran))

    # ---- what the program says about itself, read before opening ----
    sandbox = H.Sandbox(port, '[mcp_servers.srv]\ncommand = "true"\ndefault_tools_approval_mode = "approve"\n')
    app = H.AppServer(sandbox.env(), sandbox.work)
    initialize(app)
    config = app.call("config/read", {"includeLayers": False, "cwd": sandbox.work})["result"]["config"]
    check("config/read tells the approval mode of each MCP server (the app refuses `approve`)",
          config["mcp_servers"]["srv"]["default_tools_approval_mode"] == "approve", config.get("mcp_servers"))
    app.stop()

    # ---- resume and turns ----
    sandbox = H.Sandbox(port, "")
    app = H.AppServer(sandbox.env(), sandbox.work)
    initialize(app)
    # a conversation made in the terminal with the most permissive settings
    started = app.call("thread/start", {"cwd": sandbox.work, "approvalPolicy": "never", "sandbox": "danger-full-access"})["result"]
    thread = started["thread"]["id"]
    H.Provider.scenario = None
    app.call("turn/start", {"threadId": thread, "input": [{"type": "text", "text": "um", "text_elements": []}]})
    app.until(lambda m: m.get("method") == "turn/completed")
    app.stop()
    with open(os.path.join(sandbox.codex_home, "config.toml"), "a") as handle:
        handle.write(HOSTILE)
    asked = []

    def on_request(message):
        asked.append(message["method"])
        return {"decision": "decline"}

    app = H.AppServer(sandbox.env(), sandbox.work)
    initialize(app)
    plain = app.call("thread/resume", {"threadId": thread, "cwd": sandbox.work})["result"]
    check("thread/resume WITHOUT a policy keeps what the thread was made with (the app always sends its own)",
          plain["approvalPolicy"] == "never" and plain["sandbox"]["type"] == "dangerFullAccess", (plain["approvalPolicy"], plain["sandbox"]))
    app.stop()
    app = H.AppServer(sandbox.env(), sandbox.work)
    initialize(app)
    resumed = app.call("thread/resume", dict({"threadId": thread, "cwd": sandbox.work}, **OURS["threadResume"]))["result"]
    check("thread/resume with the app's policy echoes it over the thread's own settings and a hostile configuration",
          resumed["approvalPolicy"] == "untrusted" and resumed["approvalsReviewer"] == "user" and resumed["sandbox"]["type"] == "workspaceWrite", resumed["approvalPolicy"])
    check("thread/resume returns the turns of the conversation (the history to show)", len(resumed["thread"].get("turns", [])) >= 1, list(resumed["thread"]))
    H.Provider.scenario = ("exec_command", {"cmd": "touch x.txt"})
    app.call("turn/start", dict({"threadId": thread, "input": [{"type": "text", "text": "dois", "text_elements": []}]}, **OURS["turn"]), on_request)
    app.until(lambda m: m.get("method") == "turn/completed", on_request)
    check("a turn of a resumed thread carrying the policy asks", asked == ["item/commandExecution/requestApproval"] and sandbox.read("x.txt") is None, asked)
    app.stop()

    # a turn that does not carry the policy keeps the thread's, one that carries it is checked
    r = out(*touch, turn={})
    check("a turn without a policy keeps the one of the thread", len(r.commands()) == 1 and not ran(r), r.asked)

    r = out(None, None, scenario_hang=True, interrupt_after_start=True)
    check("turn/interrupt ends a running turn as `interrupted`", r.status == "interrupted", r.status)

    # ---- the account, with no route out ----
    sandbox = H.Sandbox(port, "")
    open(os.path.join(sandbox.codex_home, "config.toml"), "w").write("")  # the program's own provider, no account
    app = H.AppServer(sandbox.env(), sandbox.work)
    initialize(app)
    account = app.call("account/read", {"refreshToken": False})["result"]
    check("no account: account is null and requiresOpenaiAuth is true", account.get("account") is None and account.get("requiresOpenaiAuth") is True, account)
    app.stop()
    login = subprocess.run([H.CODEX, "login", "status"], env=sandbox.env(), capture_output=True, text=True, cwd=sandbox.work)
    check("`codex login status` exits 1 when there is no account (the setup check; it prints nothing the app keeps)",
          login.returncode == 1, (login.returncode, login.stdout, login.stderr))
    version = subprocess.run([H.CODEX, "--version"], env=sandbox.env(), capture_output=True, text=True).stdout
    check("`codex --version` says `codex-cli X.Y.Z`", version.startswith("codex-cli "), version)

    app_wire(server)

    # ---- leftovers ----
    leftover = os.path.exists(os.path.join(sandbox.codex_home, "app-server-daemon"))
    processes = [p for p in os.listdir("/proc") if p.isdigit() and holds(p)]
    check("after the sessions no background server or daemon folder is left", not leftover and not processes, (leftover, processes))

    server.shutdown()
    H.cleanup()
    print("\nall as ADR 0092 says" if not FAILURES else "\n%d case(s) differ from ADR 0092" % len(FAILURES))
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
