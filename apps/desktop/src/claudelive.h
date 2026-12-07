#pragma once

#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QObject>
#include <QPointer>
#include <QTimer>
#include <QVariantList>
#include <QVariantMap>

#include "claudeasks.h"
#include "claudecode.h"
#include "claudeconversation.h"

// A picture sent with a message (ticket 276): the bytes of a png, jpeg, gif or webp.
struct ClaudeImage {
    QString mediaType;
    QByteArray data;
};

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
//   asks               the permission, question and plan cards (ticket 274): `pending()`, `cards(turnId)`,
//                      answered with `answer`, `chooseOption`, `submitQuestion`; the answer goes
//                      to the process by itself
//   permissionMode()   the mode of the session as the CLI last said it; `setPermissionMode`
class ClaudeLiveSession : public QObject {
    Q_OBJECT

public:
    ClaudeLiveSession(ClaudeCode *code, ClaudeConversation *conversation, const ClaudeStartOptions &options,
                      QObject *parent = nullptr);
    ~ClaudeLiveSession() override;

    // A message to the session: shown as a turn at once when the session is idle, else
    // queued until the CLI takes it. Starts the process when there is none. Returns its uuid.
    // `images` go with it as image blocks ahead of the text (ticket 276); the text then carries
    // their "[Image #n]" markers, which the caller writes.
    QString send(const QString &text, const QList<ClaudeImage> &images = {});
    // The text of the last message again (after an error), as a new message. Returns what was sent,
    // [{uuid, text}] in order.
    QList<QPair<QString, QString>> retry();
    // Stops the running turn; the process stays. Queued messages run next.
    void interrupt();
    // Withdraws a queued message that did not start yet.
    void removeQueued(const QString &uuid);
    // The tab was closed: interrupt a running turn, close the input, and make sure the
    // process is gone (SIGTERM after a few seconds). The session stays saved.
    void close();
    // Hold every write back (the history is still being read) / release them.
    void setHeld(bool held);
    // Ticket 277: a new session starts its process before any message is typed, so it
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
    // Whole seconds the worktree has taken so far while `creatingWorktree()`, else 0. The one
    // clock of the "making the worktree" strip: this session owns the timer that moves it.
    int elapsedSeconds() const;
    // The folder the session really runs in (the worktree's), once known: later starts use it
    // and no longer ask for a new worktree.
    void adoptFolder(const QString &cwd);
    // How long the silence of a worktree start is waited for before it is called a failure
    // (kWorktreeStartupMs; tests shorten it).
    void setWorktreeTimeout(int milliseconds) { m_worktreeTimeoutMs = milliseconds; }
    static constexpr int kWorktreeStartupMs = 20 * 60 * 1000; // the hook's own limit is 15 min
    // Starts the process without a message (ticket 275), so the session announces its
    // commands and models (`initialize`) before the first thing is sent. Does nothing
    // while a process runs.
    void prepare();

    // "none" (no process yet), "starting", "idle", "running", "ended".
    QString state() const;
    // A turn is going on or a message waits for one.
    bool running() const { return m_turnOpen || !m_queue.isEmpty(); } // a withdrawn one counts until the CLI resolves it
    bool alive() const { return m_process && m_process->alive(); }
    qint64 pid() const { return m_pid; }
    ClaudeProcess *process() const { return m_process; }
    ClaudeStartOptions &options() { return m_options; }
    // The id of the session now (the fork's own id once it started).
    QString sessionId() const;
    // The CLI answered with the session: a restart resumes it instead of starting it.
    bool confirmed() const { return m_confirmed; }
    // The process answered `initialize` (it is up, and the worktree hook, if any, is over): false while
    // it starts, and again while a new one replaces it.
    bool ready() const { return m_ready; }
    // The CLI is working on a turn now (a message waiting in the queue is not one yet).
    bool turnOpen() const { return m_turnOpen; }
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
    // How many turns still have their messages kept for "try again": the one running and the one
    // that failed last, never the ones that finished well.
    int retryableTurns() const { return int(m_turnPrompts.size()); }

    // ---- Permissions and questions (ticket 274) ----
    ClaudeAsks *asks() { return &m_asks; }
    // "default", "acceptEdits", "plan", or whatever else the CLI reported (a mode the user's own
    // settings chose); "" until anybody said.
    QString permissionMode() const { return m_permissionMode; }
    // The mode the CLI itself reported or accepted, whatever the chip shows for a choice still
    // waiting for its answer: what a warning about the policy in force follows.
    QString acknowledgedMode() const { return m_mode.base().isEmpty() ? m_permissionMode : m_mode.base(); }
    // One of the three modes the app offers: applied to the live process (and taken back when it
    // refuses) or, with none, to the next one. False for any other (`bypassPermissions` is never offered).
    bool setPermissionMode(const QString &mode);
    static bool isOfferedMode(const QString &mode);
    // ---- Commands, models and effort of the session (ticket 275) ----
    // `initialize` was answered: commands() and models() are what the session offers.
    bool announced() const { return !m_initialize.isEmpty(); }
    // What the `/` lists (see ClaudeCommands::entries): the session's announcement, kept
    // up to date by `commands_changed`, without the commands that need the terminal.
    QVariantList commands() const;
    // The commands the session says only work in a terminal, and the fixed ones: names and aliases.
    QStringList hiddenCommands() const;
    // [{value, name, description, resolvedModel, supportsEffort, efforts}] from the announcement.
    QVariantList models() const;
    // The `value` of the model in use: the one picked here, else the one the session
    // reported (`init.model`) mapped back to the list, else "default".
    QString modelValue() const;
    // The effort picked here ("" = the user's own default).
    QString effort() const { return m_options.effort; }
    // Changes the model / effort of this session. A running process is asked first
    // (`set_model`, `apply_flag_settings`); when it does not take it the process is
    // restarted resuming the same session (after the turn that is running, if any). A
    // model it does not know is refused (`settingRefused`) and the old one stays.
    void setModel(const QString &value);
    void setEffort(const QString &level);
    // A process is being replaced to apply a model or effort.
    bool restarting() const { return m_restarting; }

signals:
    void changed();
    // `elapsedSeconds()` moved (once a second while the worktree is being made, and once more
    // when that ends).
    void elapsedChanged();
    // The pid of the process of this session (0: none any more), for the catalog's owned set.
    void pidChanged(qint64 pid, qint64 previous);
    void event(const QJsonObject &line);
    void controlRequest(const QString &requestId, const QJsonObject &request);
    void initialized();
    void sessionConfirmed(const QString &sessionId);
    // A turn ended (the CLI's `result`): `interrupted` is the user's own stop.
    void turnFinished(bool failed, bool interrupted);
    // `/clear` made the live process another conversation (a new id).
    void sessionIdChanged(const QString &sessionId, const QString &previous);
    // The session refused a model or effort that was asked for: what, and what it said.
    void settingRefused(const QString &what, const QString &detail);

private:
    struct Outgoing {
        QString uuid;
        QString text;
        QList<ClaudeImage> images;
        bool withdrawn = false; // the user took it back after it was written: the CLI has the last word
    };

    void ensureProcess();
    void deliver();
    void onLine(const QJsonObject &line);
    void onLifecycle(const QJsonObject &line);
    void handleResult(const QJsonObject &line);
    void onFinished(int exitCode, const QString &error);
    void fail(const QString &kind, const QString &detail, const QString &errorCode);
    void setPid(qint64 pid);
    void onControlRequest(const QString &requestId, const QJsonObject &request);
    void noteMode(const QString &mode, bool fromLaunch = false);
    bool childAcceptsSettings() const;
    void requestRestart();
    void restartNow();
    void startPendingRestart();
    bool hasUnansweredWork() const;
    // The process is gone with work not answered. Nothing the user sent is dropped: the turn
    // that was running fails (with its "try again"), and every prompt that never started is
    // drawn as a failed turn behind it and sent again, in order, by that "try again".
    void failUnansweredWork(const QString &kind, const QString &detail, const QString &errorCode);
    void drawFailed(const Outgoing &message, const ClaudeConversation::TurnEnd &end);
    QList<Outgoing> m_retryExtra; // the prompts after the failed turn that "try again" sends with it
    void adoptSession(const QString &sessionId);
    void commitSoon();
    void commitNow();
    void worktreeStartTimedOut();
    void markHeard();
    bool waitForFailedChild();
    void onInitializeReply(const ClaudeControlReply &reply);

    ClaudeCode *m_code;
    ClaudeConversation *m_conversation;
    ClaudeStartOptions m_options;
    QPointer<ClaudeProcess> m_process;
    QList<Outgoing> m_outbox;       // not written yet
    QList<Outgoing> m_queue;        // written (or about to be), waiting for the CLI to take them
    QStringList m_shown;            // uuids already drawn as a turn
    QString m_lastText;
    // The messages each turn was made of, by the id of the turn (its first message's uuid): what
    // "try again" on a failed turn sends, whatever was typed after it.
    QHash<QString, QList<Outgoing>> m_turnPrompts;
    QString m_turnPromptKey;       // the turn the next merged message joins
    struct Deferred {
        Outgoing message;
        bool failed = false; // the child failed before the prompt could be drawn
        ClaudeConversation::TurnEnd end;
    };
    QList<Deferred> m_deferred; // idle messages sent while held: drawn after the history, in order
    QList<ClaudeImage> m_lastImages;
    QString m_turnErrorCode;        // the `error` of the assistant lines of the turn
    QString m_stderr;               // the end of what the process said on stderr
    QVariantMap m_error;
    QVariantMap m_usage;
    QJsonObject m_initialize;
    ClaudeAsks m_asks;
    QString m_permissionMode;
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
    QTimer m_elapsedTimer; // ticks `elapsedChanged` while the worktree is made
    // Ticket 275
    QJsonArray m_commandList;       // `commands_changed`, replaces the announced list
    bool m_hasCommandList = false;
    QStringList m_terminalCommands; // `init.terminal_slash_commands`
    QString m_resolvedModel;        // the model the session said it uses
    bool m_startPending = false;    // `start()` came while the child that failed to initialize was still leaving
    QPointer<ClaudeProcess> m_failedChild; // the child that refused `initialize`
    QString m_failedDetail;         // what it said
    bool m_restartPending = false;  // a restart waits for the turn (and the queue) to end
    bool m_restarting = false;      // the old process was asked to leave, a new one follows
    bool m_resetSeen = false;       // `/clear`: the next new `session_id` is ours
    // The three settings the chips change: what the CLI last accepted, plus the requests it has
    // not answered yet, newest last. A refusal removes only its own request, an acceptance makes
    // its value the accepted one (and settles every older request), so the chip always shows the
    // newest choice still standing and the next restart resumes with it.
    class PendingSetting {
    public:
        void reset(const QString &value) { m_base = value; m_entries.clear(); m_accepted = false; }
        // What the launch (the `initialize` answer) says: it is older than any request that was
        // accepted since, which it must never overwrite.
        void launchBase(const QString &value) { if (!m_accepted) m_base = value; }
        void setBase(const QString &value) { m_base = value; } // the CLI said so; requests in flight stay
        const QString &base() const { return m_base; }
        QString value() const { return m_entries.isEmpty() ? m_base : m_entries.last().value; }
        int add(const QString &value) { m_entries.append({++m_seq, value}); return m_seq; }
        // The CLI took request `seq`; a reply that comes after a newer one settled it is ignored.
        // False when a newer acceptance had already settled it.
        bool accepted(int seq) {
            for (int i = 0; i < m_entries.size(); ++i) {
                if (m_entries[i].seq != seq)
                    continue;
                m_base = m_entries[i].value;
                m_accepted = true;
                m_entries = m_entries.mid(i + 1);
                return true;
            }
            return false;
        }
        // The CLI refused request `seq`; true when that changed what the chip shows.
        bool refused(int seq) {
            const QString before = value();
            for (int i = 0; i < m_entries.size(); ++i)
                if (m_entries[i].seq == seq) {
                    m_entries.removeAt(i);
                    break;
                }
            return value() != before;
        }

    private:
        struct Entry { int seq; QString value; };
        QString m_base;
        QList<Entry> m_entries;
        int m_seq = 0;
        bool m_accepted = false; // a request was accepted since the last reset
    };
    // The chips and the restart options follow the trackers.
    void syncMode();
    PendingSetting m_mode;
    QString m_modeOptionBase; // the last mode the app offers that the CLI accepted (it may sit in another, e.g. bypass)
    PendingSetting m_model;
    PendingSetting m_effort;
    QTimer m_commit;
};
