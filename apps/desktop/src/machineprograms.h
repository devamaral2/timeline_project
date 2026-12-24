#pragma once

#include "machinereporter.h"

class AgentClient;

// The programs of this computer the app can talk to, in the form `MachineReporter` takes: one per `AgentClient`, the same
// clients the chat uses, so a program that joins `AgentPrograms` is reported without a list of its own here.
namespace MachinePrograms {

// The state of the program, from `AgentClient::checkSetup`: Ready -> "ready", NotLoggedIn -> "signed_out", Missing ->
// "missing". Unsupported (a version the app does not open) -> "", which leaves the program out of the report: it is neither
// usable, nor absent, nor waiting for a login. The version is only the version token of what the program printed.
MachineProgram of(AgentClient *client);

// "2.1.337 (Claude Code)" -> "2.1.337"; "" when the text starts with nothing the API would accept.
QString versionToken(const QString &text);

} // namespace MachinePrograms
