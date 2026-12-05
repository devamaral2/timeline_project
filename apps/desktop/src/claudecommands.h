#pragma once

#include <QJsonArray>
#include <QJsonObject>
#include <QStringList>
#include <QVariantList>

// The `/` list of a Claude Code Session tab (ticket 275): what the session announces
// (`initialize.commands` and `.agents`, and `system/commands_changed`), without the
// commands that only work in Claude Code's terminal interface, as the entries the
// composer draws and filters. The announcement already carries the description and
// the argument hint read from the skill and command files of the user, the project
// and the plugins (files.md, section 4), so nothing is parsed from those files here.
namespace ClaudeCommands {

// Commands that only make sense in Claude Code's own terminal screen: never offered
// (and never sent, `/doctor` as text starts a long model run). The session's `init`
// may name more (`terminal_slash_commands`), they are added at run time.
QStringList terminalOnly();

// The names and aliases the announcement lists that must not be offered: the built-in
// commands of `terminalOnly()` and every command named in `extra` (the session's own
// `terminal_slash_commands`). A command of the user, the project or a plugin that
// happens to share a name with one of the fixed ones stays.
QStringList hiddenNames(const QJsonArray &commands, const QStringList &extra = {});

// Entries, in the order of the announcement (commands first, agents last):
// {name, label, insert, description, argumentHint, hasArgument, source, plugin,
// kind, aliases}.
//   label    what the row says ("/greet", "@agent-Explore")
//   insert   what goes into the message box ("/greet", "@agent-Explore")
//   source   builtin | user | project | plugin | claudeAi | agent
//   kind     command | agent
// `commands` is the `commands` array of the announcement and `agents` its `agents`.
// Commands named in `hiddenNames()` are left out.
QVariantList entries(const QJsonArray &commands, const QJsonArray &agents, const QStringList &extraHidden = {});

// The entries whose name or alias starts with `query` first, then those that contain
// it, then (three letters or more) those whose description does; all of them for an
// empty query. `query` has no leading slash.
QVariantList filter(const QVariantList &entries, const QString &query);

// Whether `text` ("/doctor now") starts with one of the `hiddenNames()`.
bool isHiddenCommand(const QString &text, const QStringList &hiddenNames);

} // namespace ClaudeCommands
