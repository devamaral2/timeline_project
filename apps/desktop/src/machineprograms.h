#pragma once

#include "machinereporter.h"

class ClaudeCode;

// The programs of this computer the app can talk to, in the form `MachineReporter` takes. Today only the
// Claude Code (`claude`); a program joins the list here when the app can use it (the single list of the
// programs is the one ticket 528 makes, and it replaces this one function).
namespace MachinePrograms {

// The state `claude` is in, from `ClaudeCode::checkSetup`: Ready -> "ready", NotLoggedIn -> "signed_out",
// Missing -> "missing". The version is only the version token of what `claude --version` printed.
MachineProgram claude(ClaudeCode *code);

// "2.1.337 (Claude Code)" -> "2.1.337"; "" when the text starts with nothing the API would accept.
QString versionToken(const QString &text);

} // namespace MachinePrograms
