#pragma once

#include <QByteArray>
#include <QList>
#include <QObject>
#include <QPair>
#include <QString>
#include <QStringList>
#include <QVariantList>
#include <QVariantMap>
#include <functional>

class ClaudeAsks;

// A picture sent with a message (ticket 276): the bytes of a png, jpeg, gif or webp.
struct ClaudeImage {
    QString mediaType;
    QByteArray data;
};

// The conversation of one chat with a program of this computer, as the window uses it (spec #501, ADR 0089). THE seam between
// the chat and the programs: `ClaudeLiveSession` is the one of Claude Code (its stream-json protocol stays behind it), `AcpSession`
// the one of any program that speaks the Agent Client Protocol (OpenCode). Both put what happens into the same
// `ClaudeConversation` (the turns, their tools and their answer, as the screen draws them), turn what the program asks the host
// into the same cards (`asks()`), and report the same state. Nothing that reads this interface knows which program runs; a program
// that cannot do something (a worktree, a permission mode) answers "no" and the window does not offer it.
//
// What a session never does: approve on its own. A permission is a card that waits for the person; a request nobody can show is
// answered with a refusal.
class AgentSession : public QObject {
    Q_OBJECT

public:
    // ---- Writing ----
    // A message: shown as a turn at once when the session is idle, else queued until the program takes it. Starts the program
    // when there is none. Returns its uuid.
    virtual QString send(const QString &text, const QList<ClaudeImage> &images = {}) = 0;
    // The text of the failed turn again, as new messages. Returns what was sent, [{uuid, text}] in order.
    virtual QList<QPair<QString, QString>> retry() = 0;
    // Stops the running turn; the program stays. Queued messages run next.
    virtual void interrupt() = 0;
    virtual void removeQueued(const QString &uuid) = 0;
    // The tab was closed: stop a running turn, close the input and make sure the program is gone. The session stays saved.
    virtual void close() = 0;
    // Hold every write back while the history is still being read / release them.
    virtual void setHeld(bool held) = 0;
    // Starts the program without a message (so it announces its models and commands first), or again after a start that failed.
    virtual void start() = 0;
    virtual void prepare() = 0;

    // ---- State ----
    // "none" (no process yet), "starting", "idle", "running", "ended".
    virtual QString state() const = 0;
    // A turn is going on or a message waits for one.
    virtual bool running() const = 0;
    virtual bool alive() const = 0;
    virtual qint64 pid() const = 0;
    virtual qint64 startedAtMs() const = 0;
    // The id of the session in the program.
    virtual QString sessionId() const = 0;
    // The program has the session: a restart resumes it instead of starting it.
    virtual bool confirmed() const = 0;
    // The program is up and has opened the session.
    virtual bool ready() const = 0;
    virtual bool turnOpen() const = 0;
    // [{uuid, text}] sent during a turn and not started yet, oldest first.
    virtual QVariantList queue() const = 0;
    // {} or {kind, detail, command, turnId, retryable}: kind is `auth`, `usage`, `server`, `network`, `model`, `request`, `notFound`,
    // `missing`, `process`, `version` (not one the app was proven on: detail is the version), `outdated` (older than the proven ones: detail is the version), `permission` (the program could not be
    // made to ask: detail says why and the conversation did not open), `ranUnasked` (it ran a tool without asking: detail is the tool;
    // it was stopped), `worktree`, `worktreeTimeout` or `other`; detail is the program's own text; command is what to run in a
    // terminal (auth).
    virtual QVariantMap error() const = 0;
    // {inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, contextTokens, contextWindow, costUsd, totalCostUsd,
    // durationMs, model}; {} before the first turn ended.
    virtual QVariantMap usage() const = 0;
    virtual int retryableTurns() const = 0;

    // ---- What a program may not offer ----
    virtual bool creatingWorktree() const { return false; }
    // The program is loading the model (a local model takes seconds to minutes to open): the window says so.
    virtual bool opening() const { return false; }
    virtual int elapsedSeconds() const { return 0; }
    virtual void adoptFolder(const QString &) {}
    virtual bool restarting() const { return false; }

    // ---- Permissions and questions ----
    virtual ClaudeAsks *asks() = 0;
    // The mode of the session as the program last said it ("" for one with no modes). The mode that skips every question is
    // never offered.
    virtual QString permissionMode() const { return {}; }
    virtual QString acknowledgedMode() const { return {}; }
    virtual bool setPermissionMode(const QString &) { return false; }

    // ---- Commands, models and effort ----
    // The program announced its commands and models.
    virtual bool announced() const = 0;
    virtual QVariantList commands() const = 0;
    virtual QStringList hiddenCommands() const { return {}; }
    // [{value, name, description, resolvedModel, supportsEffort, efforts}]
    virtual QVariantList models() const = 0;
    virtual QString modelValue() const = 0;
    // The effort picked here ("" = the program's own default).
    virtual QString effort() const = 0;
    virtual void setModel(const QString &value) = 0;
    virtual void setEffort(const QString &level) = 0;

signals:
    void changed();
    // `elapsedSeconds()` moved.
    void elapsedChanged();
    // The pid of the process of this session (0: none any more), for the catalog's owned set.
    void pidChanged(qint64 pid, qint64 previous);
    void initialized();
    void sessionConfirmed(const QString &sessionId);
    // A turn ended: `interrupted` is the user's own stop.
    void turnFinished(bool failed, bool interrupted);
    // The session got another id (`/clear` in Claude Code; the id the program gave a new session).
    void sessionIdChanged(const QString &sessionId, const QString &previous);
    // The program refused a model or effort that was asked for: what, and what it said.
    void settingRefused(const QString &what, const QString &detail);

protected:
    explicit AgentSession(QObject *parent = nullptr) : QObject(parent) {}
};

// Whether a program can be used at all, in the terms the window shows.
struct AgentSetup {
    enum State {
        Ready,
        Missing,      // not installed (not on PATH, or the path variable is wrong)
        NotLoggedIn,  // no account connected: run the program's login command
        Unsupported,  // a version the app was not proven on (OpenCode, Codex): `version` says which
        Outdated,     // older than the oldest one it was proven on (Codex): the person is told how to update
    };
    State state = Ready;
    QString version;
};

// What a session is opened with. Every program takes the folder and the session to resume; what only one of them
// offers (a worktree, a name, a permission mode, a session made here) the others ignore.
struct AgentOpenOptions {
    // The folder the program runs in.
    QString cwd;
    // The session to continue (same id). Empty: a new one.
    QString resumeId;
    // Claude Code: the copy of `resumeId` is a fork, and its id is `sessionId`; a new session gets `sessionId` too.
    bool fork = false;
    QString sessionId;
    QString name;
    bool useWorktree = false;
    QString worktree;
    // Empty leaves the program's own defaults.
    QString model;
    QString effort;
    QString permissionMode;
};

class ClaudeConversation;

// The way to a program of this computer: asks whether it can be used and opens a session with it. One per row of
// AgentPrograms (spec #501): Claude Code behind `ClaudeAgentClient`, an ACP program behind `OpenCodeClient`. The chat holds
// them by program and nothing after `openSession` knows which one answered.
class AgentClient : public QObject {
    Q_OBJECT

public:
    // The row of AgentPrograms this client talks to.
    virtual QString program() const = 0;
    // A session of that program for `conversation` (which it feeds). Never null. The caller owns it.
    virtual AgentSession *openSession(ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent) = 0;
    // Is the program there, is it a version the app can use, can it be made to ask, is it signed in (read only: no password is
    // ever asked, no file of its login is read). `done` runs later, once.
    virtual void checkSetup(std::function<void(const AgentSetup &)> done) = 0;
    // Whether the conversation `sessionId` can be continued from what this computer keeps (a program that keeps its own sessions
    // always can; a local model only when its history is here).
    virtual bool canResume(const QString &sessionId) const {
        Q_UNUSED(sessionId)
        return true;
    }
    // Whether a new chat can be made with it now (a local model: at least one model is downloaded). The new chat dialog lists only these.
    virtual bool offered() const { return true; }

protected:
    explicit AgentClient(QObject *parent = nullptr) : QObject(parent) {}
};
