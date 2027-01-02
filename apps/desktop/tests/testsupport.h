#pragma once

// Shared by every tests/*_tests.cpp. A ticket adds helpers at the end of its
// section and never edits another ticket's test file.

#include <QByteArray>
#include <QHash>
#include <QList>
#include <QObject>
#include <QString>
#include <QTcpServer>
#include <QSettings>
#include <QStringList>
#include <QTemporaryDir>
#include <functional>
#include <memory>

#include "agenda.h"
#include "appengine.h"
#include "artifactlist.h"
#include "background.h"
#include "chat.h"
#include "claudefake.h"
#include "claudeopener.h"
#include "claudestore.h"
#include "fakeapiclient.h"
#include "fakeclaudecode.h"
#include "fakerunner.h"
#include "filementions.h"
#include "folderlinks.h"
#include "inspector.h"
#include "links.h"
#include "llamahost.h"
#include "localchatreporter.h"
#include "markcatalog.h"
#include "modellibrary.h"
#include "newchat.h"
#include "filetree.h"
#include "preview.h"
#include "terminal.h"
#include "session.h"
#include "sessionstore.h"
#include "tasklist.h"
#include "theme.h"
#include "threadlist.h"
#include "translator.h"
#include "workspace.h"
#include "worktree.h"

class QQuickItem;
class QQuickWindow;

namespace testsupport {

bool write(const QString &path, const QByteArray &contents);
int lines(const QString &path);

// Whether the process is still running. Dead are Z, a zombie nobody collected yet, and X, one being
// collected, which shows for an instant before its file is gone.
bool alive(qint64 pid);

// The window's item with this objectName. What a Repeater, ListView or Loader
// makes isn't a QObject child of the window, so findChild never finds it; walk
// the items instead. Popups aren't items: find those with findChild.
QQuickItem *item(QQuickItem *from, const QString &name);

// A hyprctl that answers with response.json beside it and counts its calls.
QString fakeHyprctl(const QString &directory);

// The real Main.qml, offscreen, on the real Theme (a temp colors.toml), the real
// Translator (a temp language file, English), the real Session and Workspace,
// and a FakeApiClient with a MemorySessionStore: what main.cpp builds, minus the
// desktop. A ticket that adds a context object calls setContext() on it before
// load(), exactly as main.cpp does. Any warning QML reports, while loading or
// later, is collected: end every test with `QVERIFY2(h.noWarnings(), ...)`, or
// use the QVERIFY_NO_QML_WARNINGS(h) macro.
class Harness {
public:
    explicit Harness(bool startHidden = false); // true: as `candeia --background`, load() leaves the window closed
    ~Harness();

    // The objects Main.qml sees as `theme`, `translator`, `session`, `workspace`.
    QTemporaryDir dir;
    Theme theme;
    Translator translator;
    FakeApiClient api;
    MemorySessionStore store;
    QSettings settings;
    Session session;
    Workspace workspace;
    Chat chat; // ticket 263, as `chat`
    // Ticket 265: the worktree of the conversation in front, on a runner with
    // no computer behind it (seed `runner`; its search root is /repos), no
    // polling and no real preview probe. Registered as `worktree`.
    FakeLocalRunner runner;
    Worktree worktree;
    ThreadList threads; // as `threads`
    TaskList tasks; // as `tasks`
    // Ticket 266: the file tree, the console and the browser preview of the
    // worktree in front, on the same fake runner. The preview's probe answers
    // false and its opener only remembers the address, so nothing leaves the test.
    FileTree files;
    Terminal terminal;
    Preview preview;
    QList<QUrl> openedUrls;
    QStringList copiedTexts;
    Links links; // the links of the texts, as `links`; what it lets through goes to openedUrls
    Agenda agenda; // ticket 262, as `agenda`
    ArtifactList artifacts; // ticket 262, as `artifacts`
    Inspector inspector; // ticket 264, as `inspector`
    // Ticket 270: a fake Claude Code data folder and /proc under `dir`, and what
    // reads them (`claudeStore`). Write into claudeFolder: the sessions the chat
    // asked about are followed by themselves. It never reads the real ~/.claude.
    FakeClaudeFolder claudeFolder;
    ClaudeStore claudeStore;
    // Ticket 272: the `claude` of the Claude Code Session tabs, a fake that records what
    // was written and plays recorded streams (tests/fixtures/claude-stream). Never the real one.
    FakeClaudeCode claudeCode;
    // Ticket 274: what the chat would have sent to the desktop's notifications, as (title, body).
    QList<QPair<QString, QString>> notifications;
    // Ticket 277: what is asked before a local chat starts, as `claudeOpen`, reading a fake
    // `.claude.json` (`claudeJson`, in `dir`; write it to make a folder known) and never the real one.
    QString claudeJson;
    ClaudeOpener claudeOpen;
    // Ticket #531: the models of this computer, as `modelLibrary`, over a host of its own (it never starts a model here). It looks at the
    // program only when the screen opens or `refresh()` is called; its downloads may go to 127.0.0.1 and have all the room in the world.
    LlamaHost modelHost;
    ModelLibrary modelLibrary;
    // Ticket 286: the folders linked to projects on this computer, as `folderLinks` (kept in `settings`).
    FolderLinks folderLinks;
    // Ticket 285: the new chat flow (the left bar's icon, the "+" and Alt+T), as `newChat`.
    NewChat newChat;
    // Ticket 276: the `@` file list of a Claude Code Session, on the fake `runner`, as `fileMentions`.
    FileMentions fileMentions;
    // Ticket 288: what the local chats tell the API (it keeps what was not accepted in `settings`).
    LocalChatReporter localChats;
    // Ticket 298: the drawings of the project mark, as `markCatalog` (its copy is kept in `settings`;
    // the fake server has no catalog until `api.setMarkCatalog`).
    MarkCatalog marks;
    // ADR 0101: starting with the computer and staying open, as `backgroundMode` (every window has a
    // `background` of its own), off until a test turns it on. Its autostart file is
    // `autostartFile`, in `dir`, never the user's.
    QString autostartFile;
    Background background;

    void setContext(const QString &name, QObject *object);
    // Loads qrc:/Main.qml, shows the window and waits until it is active.
    bool load();
    // Restores a stored session for the fake server, so the app opens signed in.
    bool signIn();
    // Rewrites the theme's colors.toml (Omarchy's live palette file).
    bool writePalette(const QString &toml);

    QQuickWindow *window() const { return m_window; }
    QQuickItem *find(const QString &objectName) const; // null when absent
    // True when the item exists and is on screen (visible all the way up).
    bool shown(const QString &objectName) const;
    void click(QQuickItem *target);
    void key(Qt::Key key, Qt::KeyboardModifiers modifiers = {});
    void type(const QString &text);

    QStringList warnings() const { return m_warnings; }
    bool noWarnings() const { return m_warnings.isEmpty(); }
    QString warningText() const { return m_warnings.join('\n'); }

private:
    AppEngine m_engine;
    QQuickWindow *m_window = nullptr;
    QStringList m_warnings;
};

#define QVERIFY_NO_QML_WARNINGS(harness) QVERIFY2((harness).noWarnings(), qPrintable((harness).warningText()))

// A tiny HTTP server on a loopback port, for testing what a client sends and
// how it reads canned answers. It never talks to anything real.
class HttpStub : public QObject {
    Q_OBJECT

public:
    struct Request {
        QByteArray method;
        QByteArray path; // with the query string
        QHash<QByteArray, QByteArray> headers; // names in lower case
        QByteArray body;
    };
    struct Response {
        int status = 200;
        QByteArray body;
        QHash<QByteArray, QByteArray> headers;
    };
    using Handler = std::function<Response(const Request &)>;

    explicit HttpStub(QObject *parent = nullptr);
    QString url() const; // http://127.0.0.1:<port>
    void setHandler(Handler handler) { m_handler = std::move(handler); }
    const QList<Request> &requests() const { return m_requests; }
    // Requests to this path, in arrival order.
    QList<Request> requestsTo(const QByteArray &path) const;
    // Stops listening, so the next connection is refused.
    void close() { m_server.close(); }

private:
    void accept();
    void read(QTcpSocket *socket);

    QTcpServer m_server;
    Handler m_handler;
    QList<Request> m_requests;
};

} // namespace testsupport
