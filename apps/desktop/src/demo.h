#pragma once

#include <QString>
#include <QUrl>
#include <functional>

#include "chat.h"
#include "fakeapiclient.h"
#include "fakerunner.h"

class FileTree;
class Terminal;
#include "sessionstore.h"

// `candeia --demo`: the app on a FakeApiClient filled with made-up data, signed
// in already, so it can be looked at without a server (and never touches one).
// Tickets append their own made-up data to seed().
namespace Demo {

// The address the demo "server" answers on; nothing listens there.
extern const char *const kUrl;

void seed(FakeApiClient &api, MemorySessionStore &store);

// Ticket 263: opens two made-up conversations in the chat, the running one and
// then the finished one (the demo conversation) in front with its trace open.
void openConversations(Workspace &workspace, Chat &chat);

// Ticket 265: a made-up computer for the worktree and commits panels. The
// repositories "live" under kReposRoot, one per project name of seed() except
// the personal one (which has none, to show the empty state).
extern const char *const kReposRoot;
void seedRunner(FakeLocalRunner &runner);
// The preview probe of the demo: only the main checkout's preview answers.
void probe(const QUrl &url, std::function<void(bool)> done);
// The conversation the demo shows when started with --open-tool.
extern const char *const kConversationId;
extern const char *const kConversationProject;

// Ticket 266: made-up folders, files and git state under every demo worktree
// (for the Files panel), and a console session played on the fake runner (for
// the Terminal panel): it runs when the worktree of the conversation in front
// is known.
void seedTools(FakeLocalRunner &runner);
void scriptTerminal(Terminal &terminal, FakeLocalRunner &runner);
// Opens the folders down to a file and selects it, once the tree has a root.
void scriptFiles(FileTree &tree);

// Ticket 270: a made-up Claude Code data folder and /proc under `root` (a folder
// the caller owns), so the Claude mode shows open and saved sessions without
// reading the real ~/.claude or running the real `claude`.
struct ClaudeFolder {
    QString dataDir;
    QString procRoot;
};
ClaudeFolder seedClaudeSessions(const QString &root);

} // namespace Demo
