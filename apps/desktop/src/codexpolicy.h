#pragma once

#include <QJsonObject>
#include <QProcessEnvironment>
#include <QString>
#include <QStringList>

// What makes the Codex of this computer ask before it acts, and what the app checks before it trusts that (ADR 0092). The
// proof is apps/desktop/tests/codex-probe/permission_probe.py, run against the installed program through `codex app-server`
// with a fake provider and no route to the Internet; tests/fixtures/codex/policy.json is the policy it proves and
// codexpolicy_tests holds it equal to the one below.
//
// The policy: `untrusted` (every command asks, even `ls`), the workspace-write sandbox with no network, and a person as the
// reviewer of the questions. It is sent in thread/start, thread/resume and every turn/start. Four things can still win over it,
// and the app does not open a conversation while one is there: an execpolicy `allow` rule, a trusted PermissionRequest hook, an
// MCP server that approves its own tools, and a setting the program itself reports back differently (managed requirements).
namespace codex {

// The Codex versions the proof was made on ("major.minor"). The thread and turn names may change in another one.
const QStringList &provenVersions();
// "codex-cli 0.180.0\n" -> "0.180.0"; "" when it does not look like a release version. The user agent that `initialize` answers
// ("candeia/0.180.0 (Linux ...)") has the same version after the name of the client.
QString parseVersion(const QString &output);
QString versionFromUserAgent(const QString &userAgent);
bool versionServes(const QString &version);
// A release older than the oldest proven one (the person is told to update); one newer than the proven ones is not "older".
bool versionIsOlder(const QString &version);

// The params the app sends. `cwd` is the folder; `model`/`effort` are empty to leave the program's own choice.
QJsonObject threadStartParams(const QString &cwd, const QString &model);
QJsonObject threadResumeParams(const QString &threadId, const QString &cwd, const QString &model);
// Every turn carries the policy again, so a setting of the thread cannot widen it.
QJsonObject turnPolicy();
// The policy as one document (what policy.json holds).
QJsonObject policyDocument();

// What the program is started with: only the names of the allowed list (no key of the person's shell, no CODEX_API_KEY and no
// access token), plus CODEX_HOME when the person set one (where the program looks for its own login: the app never opens it).
QProcessEnvironment environment(const QProcessEnvironment &inherited);

// "" when the answer of thread/start or thread/resume says the policy is the app's, else why not ("policy"). Also covers what the
// app cannot see: a managed requirement of the machine that changes it.
QString echoReason(const QJsonObject &response);

// hooks/list: a trusted (or managed) PermissionRequest hook allows a command with no question. Untrusted and modified ones do not
// run. Returns "hooks" or "".
QString hooksReason(const QJsonObject &hooksList);
// config/read: an MCP server (or another source of tools, like the apps of the account) that approves its own tools. Returns "mcp" or "".
QString mcpReason(const QJsonObject &config);

// An `allow` rule beats the policy. The folders where the program looks for rule files (`$CODEX_HOME/rules` or `~/.codex/rules`,
// the rules of the project folder and of each parent, `/etc/codex/rules`) are read for their names and the form of their rules;
// nothing of any other file of those folders is opened. Returns "rules" or "". `codexHome` is $CODEX_HOME ("" for the default).
QString rulesReason(const QString &cwd, const QString &codexHome, const QString &home, const QString &systemRules = "/etc/codex/rules");
// A rules file whose every rule says `prompt` or `forbidden`, and nothing else.
bool rulesTextIsHarmless(const QString &text);

// What the person can be shown of a failed turn: the kind of the common error list (auth, usage, server, network, model, request,
// other) from `codexErrorInfo` and the message.
QString errorKind(const QJsonValue &codexErrorInfo, const QString &message);

// An item that does something on the computer: it must have been allowed in the app before it ends (the guard `ranUnasked`).
bool itemNeedsApproval(const QString &type);

// hooks/list, config/read and the like answer with a sandbox/policy tree; `needle` is searched in the keys only.
bool hasApprovalMode(const QJsonValue &value, const QString &mode);

} // namespace codex
