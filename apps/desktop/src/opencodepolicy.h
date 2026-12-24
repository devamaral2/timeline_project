#pragma once

#include <QByteArray>
#include <QProcessEnvironment>
#include <QString>

// What makes the OpenCode of this computer ask before it acts (ADR 0089). OpenCode lets every tool run by default:
// the app never approves for a person, so it refuses to open a conversation it cannot be sure will ask.
//
// Proof (apps/desktop/tests/opencode-probe/permission_probe.py, run against the installed program through
// `opencode acp`, with a fake local provider, no account): OPENCODE_CONFIG_CONTENT with the policies of
// `configContent()` makes shell, write, edit, fetch, a read outside the folder and a `.env` ask, and offers only
// "once" and "reject". A `permissions` or agent rule of the person or the project does NOT beat it, but a
// `policies` entry that allows `experimental.tool.auto` in the project's or the person's own file DOES: so
// the conversation does not open when any other source declares such a policy (`judgeConfigSources`).
namespace opencode {

// The OpenCode versions the proof above was made on ("major.minor"); the `experimental.*` names may change
// in another one, so any other version is refused.
const QStringList &provenVersions();
// "opencode v2.6.3\n" -> "2.6.3"; "" when it does not look like a version.
QString parseVersion(const QString &output);
bool versionServes(const QString &version);

// The text of OPENCODE_CONFIG_CONTENT. tests/fixtures/opencode/config-content.json is the same, and the probe
// proves that one.
QByteArray configContent();

// What the program is started with: of `inherited`, only the names on the list of opencodepolicy.cpp (so no
// provider key of the app's shell, and no OPENCODE_* of the person that could replace our configuration), plus our
// configuration and OPENCODE_DISABLE_AUTOUPDATE (the app never updates the program).
QProcessEnvironment environment(const QProcessEnvironment &inherited);

struct Verdict {
    bool ok = false;
    // For the window: `unparseable`, `no-ours`, `outranked` (a source ranks above ours) or `policies` (another source declares a policy
    // about tool auto-approval). Empty when ok.
    QString reason;
};
// The answer of `opencode debug config --standalone` (the sources of the configuration, in order of precedence)
// read in memory: ours must be the last one and no other may declare a policy on `experimental.tool.auto`. Nothing else of the
// sources is read, kept or logged: they hold the person's own settings, which may hold keys.
Verdict judgeConfigSources(const QByteArray &output);

// `opencode auth list --standalone` has nothing listed (no account connected). A text this build does not recognise is "has accounts":
// the prompt then says so with the program's own error.
bool listsNoAccount(const QString &output);

// What the person can be shown of an `acp` error that means "sign in".
bool isAuthError(int code, const QString &message);

} // namespace opencode
