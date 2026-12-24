#pragma once

#include <QList>
#include <QString>
#include <QVariantMap>

// The programs of this computer the app knows how to talk to (spec #501, ADR 0089): ONE list, read by every
// place that needs to say a program's name, find its executable or tell the API which one answered. A new
// program (Codex, a local model server) is a row here and a client behind `AgentClient`; nothing else in the
// window names a program.
struct AgentProgram {
    // What the app and the report call it: `program` of PUT /api/requests/local (ADR 0032).
    QString id;
    // The program, as the window names it ("Claude Code", "OpenCode").
    QString name;
    // A chat that program answers, as the list and the composer name its route.
    QString label;
    // The file that is started, searched for in PATH.
    QString executable;
    // A variable that points at another executable (the tests, a program that is not in PATH).
    QString pathVariable;
    // What to run in a terminal to sign the person in (the app never asks for the password).
    QString loginCommand;
    // The program offers worktrees, a session name and a trust question of its own at start (Claude Code).
    bool startOptions = false;
    // The program's own session store on disk can be read to show a conversation without it (Claude Code).
    bool readsSessionFiles = false;
    // The app makes the id of a new session (Claude Code takes `--session-id`); else the program does and the app learns it
    // when the session opens, so nothing is reported to the API before that.
    bool appMakesSessionId = false;
    // What to run in a terminal to update the program, shown when the installed version is older than the app can open ("" for one that
    // is not offered an update from here).
    QString updateCommand;
    // The program is told to the API as an agent of this computer (`MachineReporter`: Claude, OpenCode, Codex). A local model is not
    // one: the contract has no such program, and the models of a computer are the next ticket's report (#532).
    bool reportedAsAgent = true;
    // The chat needs a folder of this computer to run in (the programs that read and write files). A model chat is pure.
    bool needsFolder = true;

    // `name` and `label` in the language of the window (a brand name has no entry in the catalogs and shows as it is).
    QString displayName() const;
    QString displayLabel() const;
    QVariantMap toVariant() const;
};

namespace AgentPrograms {

QList<AgentProgram> all();
// The row of an id, or null.
const AgentProgram *find(const QString &id);
// The program a chat uses when nothing else was chosen.
QString defaultId();
// "Claude (local)" for `claude`, "OpenCode (local)" for `opencode`, the id itself for one this build does not know.
QString labelOf(const QString &id);
// The path of the executable: the variable of the program when set, else the first in PATH, else the bare name (which then fails to start and says so).
QString executableOf(const AgentProgram &program);

} // namespace AgentPrograms
