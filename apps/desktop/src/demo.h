#pragma once

#include <QString>
#include <QUrl>
#include <functional>

#include "chat.h"
#include "fakeapiclient.h"
#include "fakeclaudecode.h"
#include "fakerunner.h"

class ClaudeOpener;
class FolderLinks;
class Session;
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
// Its project, with the mark the made-up server gives it (as seed() lists it).
Project conversationProject();

// Ticket 266: made-up folders, files and git state under every demo worktree
// (for the Files panel), and a console session played on the fake runner (for
// the Terminal panel): it runs when the worktree of the conversation in front
// is known.
void seedTools(FakeLocalRunner &runner);
void scriptTerminal(Terminal &terminal, FakeLocalRunner &runner);
// Opens the folders down to a file and selects it, once the tree has a root.
void scriptFiles(FileTree &tree);

// Ticket 270: a made-up Claude Code data folder and /proc under `root` (a folder
// the caller owns), so local chats have sessions and the folder picker recent
// folders without reading the real ~/.claude or running the real `claude`.
struct ClaudeFolder {
    QString dataDir;
    QString procRoot;
};
ClaudeFolder seedClaudeSessions(const QString &root);

// `--demo --open-claude`: a local chat whose session is open in a terminal.
void openLocalChat(Chat &chat);

// Ticket 272: what the made-up `claude` does for `--demo --claude-scene <name>`, to look
// at a local chat without the real program: "continue" (its session open in a
// terminal, offering a copy), "streaming" (an answer being written and a message in the
// queue), "error" (a usage limit, with Try again), "missing" (no claude on this machine).
void scriptClaudeScene(const QString &scene, Chat &chat, FakeClaudeCode &code);

// Ticket 277: the start of a local chat on the made-up folders (everything under /home/demo is a
// folder, the ones under /home/demo/projects are git repositories, only atlas is trusted in the
// made-up `.claude.json`). `--demo --claude-scene open-options | open-confirm | worktree |
// worktree-failed`; false when the scene is not one of these.
void seedOpenFolder(ClaudeOpener &opener);
bool scriptOpenScene(const QString &scene, ClaudeOpener &opener, FakeClaudeCode &code);

// Ticket 286: two of the demo projects (timeline_project and casa) are linked to the folders of the made-up
// computer (the repositories of seedRunner()), the others are not. The links are made once the demo user
// is signed in (they are kept per user) and only in `links`, which must not be the user's real settings.
void seedFolderLinks(FolderLinks &links, Session &session);

} // namespace Demo
