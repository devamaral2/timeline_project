#pragma once

#include <QHash>
#include <QJsonObject>
#include <QObject>
#include <QPointer>
#include <QTimer>
#include <QVariantList>
#include <QVariantMap>

#include "claudecode.h"
#include "claudeconversation.h"

// The live `claude` of one Claude Code Session tab (ticket 272), between the client
// (ClaudeCode / ClaudeProcess) and the conversation the chat draws: it starts the
// process when the first message is sent (and again after the process ended, resuming
// the same session), sends the messages, keeps the queue of those sent while a turn
// runs, feeds the stdout into the conversation, and turns the end of a turn into a
// status, usage and cost or into an error the window can offer to try again.
//
// What a later ticket reads or adds:
//   process()          the ClaudeProcess, for `request(...)` (set_model, get_context_usage,
//                      file_suggestions, ...) and `respond(...)`; null before the first send
//   options()          what the NEXT process is started with (model, effort, permission mode,
//                      worktree, name, extra args/env): change it before the first send, or
//                      use the control request for a running process
//   event(line)        every stdout line that is not control traffic, after it was applied
//   controlRequest()   what the CLI asks the host (can_use_tool, elicitation): answer with
//                      process()->respond(id, ...)
//   initializeInfo()   the answer to `initialize` (commands, models, agents, ...) without the
//                      account; `initialized()` says it arrived
//   usage()            of the last finished turn (see handleResult)
class ClaudeLiveSession : public QObject {
    Q_OBJECT

public:
    ClaudeLiveSession(ClaudeCode *code, ClaudeConversation *conversation, const ClaudeStartOptions &options,
                      QObject *parent = nullptr);
    ~ClaudeLiveSession() override;

    // A message to the session: shown as a turn at once when the session is idle, else
    // queued until the CLI takes it. Starts the process when there is none. Returns its uuid.
    QString send(const QString &text);
    // The text of the last message again (after an error), as a new message.
    void retry();
    // Stops the running turn; the process stays. Queued messages run next.
    void interrupt();
    // Withdraws a queued message that did not start yet.
    void removeQueued(const QString &uuid);
    // The tab was closed: interrupt a running turn, close the input, and make sure the
    // process is gone (SIGTERM after a few seconds). The session stays saved.
    void close();
    // Hold every write back (the history is still being read) / release them.
    void setHeld(bool held);
    // Ticket 277: a new session (Ctrl+O) starts its process before any message is typed, so it
    // is open in the catalog at once (and, with `useWorktree`, the worktree is made meanwhile).
    // Also tries again after a start that failed.
    void start();
    // The process was started with `-w` and has said nothing yet: Claude Code is making the
    // worktree (the repository's WorktreeCreate hook can take minutes) and is silent until
    // done. Not a hang.
    bool creatingWorktree() const;
    // The worktree is made (the process answered): a restart must not ask for another one.
    bool worktreeDone() const { return m_worktreeDone; }
    // When the current process was started (ms since the epoch; 0 before any).
    qint64 startedAtMs() const { return m_startedAtMs; }
    // The folder the session really runs in (the worktree's), once known: later starts use it
    // and no longer ask for a new worktree.
    void adoptFolder(const QString &cwd);
    // How long the silence of a worktree start is waited for before it is called a failure
    // (kWorktreeStartupMs; tests shorten it).
    void setWorktreeTimeout(int milliseconds) { m_worktreeTimeoutMs = milliseconds; }
    static constexpr int kWorktreeStartupMs = 20 * 60 * 1000; // the hook's own limit is 15 min

    // "none" (no process yet), "starting", "idle", "running", "ended".
    QString state() const;
    // A turn is going on or a message waits for one.
    bool running() const { return m_turnOpen || !m_queue.isEmpty(); }
    bool alive() const { return m_process && m_process->alive(); }
    qint64 pid() const { return m_pid; }
    ClaudeProcess *process() const { return m_process; }
    ClaudeStartOptions &options() { return m_options; }
    // The id of the session now (the fork's own id once it started).
    QString sessionId() const;
    // The CLI answered with the session: a restart resumes it instead of starting it.
    bool confirmed() const { return m_confirmed; }
    // [{uuid, text}] sent during a turn and not started yet, oldest first.
    QVariantList queue() const;
    // {} or {kind, detail, command, turnId, retryable}: kind is `auth`, `usage`, `server`,
    // `network`, `model`, `request`, `notFound`, `missing`, `process`, `worktree` (the process ended
    // while making the worktree, ticket 277), `worktreeTimeout` or `other`; detail is
    // the CLI's own text; command is what to run in a terminal (auth).
    QVariantMap error() const { return m_error; }
    // {inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, contextTokens,
    // contextWindow, costUsd (this turn), totalCostUsd (this session, since the app
    // opened it), durationMs, model}; {} before the first turn ended.
    QVariantMap usage() const { return m_usage; }
    QJsonObject initializeInfo() const { return m_initialize; }

signals:
    void changed();
    // The pid of the process of this session (0: none any more), for the catalog's owned set.
    void pidChanged(qint64 pid, qint64 previous);
    void event(const QJsonObject &line);
    void controlRequest(const QString &requestId, const QJsonObject &request);
    void initialized();
    void sessionConfirmed(const QString &sessionId);

private:
    struct Outgoing {
        QString uuid;
        QString text;
    };

    void ensureProcess();
    void deliver();
    void onLine(const QJsonObject &line);
    void onLifecycle(const QJsonObject &line);
    void handleResult(const QJsonObject &line);
    void onFinished(int exitCode, const QString &error);
    void fail(const QString &kind, const QString &detail, const QString &errorCode);
    void setPid(qint64 pid);
    void commitSoon();
    void commitNow();
    void worktreeStartTimedOut();
    void markHeard();

    ClaudeCode *m_code;
    ClaudeConversation *m_conversation;
    ClaudeStartOptions m_options;
    QPointer<ClaudeProcess> m_process;
    QList<Outgoing> m_outbox;       // not written yet
    QList<Outgoing> m_queue;        // written (or about to be), waiting for the CLI to take them
    QStringList m_shown;            // uuids already drawn as a turn
    QString m_lastText;
    QString m_turnErrorCode;        // the `error` of the assistant lines of the turn
    QString m_stderr;               // the end of what the process said on stderr
    QVariantMap m_error;
    QVariantMap m_usage;
    QJsonObject m_initialize;
    qint64 m_pid = 0;
    double m_lastTotalCost = 0;
    double m_sessionCost = 0;
    bool m_turnOpen = false;
    bool m_startedSinceResult = false;
    bool m_ready = false;           // `initialize` was answered
    bool m_confirmed = false;
    bool m_held = false;
    bool m_closed = false;
    bool m_ended = false;
    // Ticket 277
    bool m_heard = false;            // the process wrote something (so the hook, if any, is over)
    bool m_spawnedWithWorktree = false;
    bool m_worktreeDone = false;
    qint64 m_startedAtMs = 0;
    int m_worktreeTimeoutMs = kWorktreeStartupMs;
    QTimer m_worktreeTimer;
    QTimer m_commit;
};
