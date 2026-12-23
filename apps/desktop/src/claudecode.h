#pragma once

#include <QByteArray>
#include <QHash>
#include <QJsonObject>
#include <QJsonValue>
#include <QObject>
#include <QProcessEnvironment>
#include <QString>
#include <QStringList>
#include <functional>

// The `claude` of this machine as the app talks to it (ticket 272): a long-lived
// process in stream-json mode per Claude Code Session. Behind one interface so
// the offscreen tests and `--demo` run on FakeClaudeCode (which replays recorded
// stdout lines and records what was written) and never start the real program;
// ProcessClaudeCode is the real one and is tested against a fake executable
// (CANDEIA_CLAUDE). The protocol facts are in .agents/local/claude-code/protocol.md.
//
// How later tickets extend it (they only add):
//   - a new way to start a process: a new member of ClaudeStartOptions (and the
//     line that turns it into an argument or an environment variable in
//     claudeArguments / claudeEnvironment);
//   - a new control request (`set_model`, `get_context_usage`, `file_suggestions`,
//     ...): `process->request(subtype, args, callback)`, nothing to add here;
//   - a new thing the CLI asks of the host (`can_use_tool`, `elicitation`): connect to
//     `controlRequest(id, request)` and answer with `respond(id, body)`;
//   - a new stdout event type: connect to `line(object)`; every message that is not
//     a control message arrives there, whatever its type.

// Everything that decides how a process is started. A ticket that needs a new flag
// adds a member here and a line in claudeArguments().
struct ClaudeStartOptions {
    // The folder the process runs in (the session's own folder).
    QString cwd;
    // --resume <id>: continues that session (same id), or with `fork` a copy of it.
    QString resumeId;
    bool fork = false;
    // --session-id <uuid>: the id the session (or the fork) gets, so the app knows it
    // before the first event.
    QString sessionId;
    // -n <name>
    QString name;
    // -w [name]: work in a new worktree (the process is silent while a hook makes it).
    bool useWorktree = false;
    QString worktree;
    // --model, --effort, --permission-mode: empty leaves the user's own defaults.
    QString model;
    QString effort;
    QString permissionMode;
    // Appended to the arguments, and set in the environment after the inherited
    // CLAUDE_* / ANTHROPIC_* variables were removed.
    QStringList extraArgs;
    QHash<QString, QString> extraEnv;
};

// The program's arguments for those options: always stream-json in and out, partial
// messages, the permission prompts routed to stdin (`--permission-prompt-tool stdio`,
// without it a tool that needs permission is denied silently), summarized thinking.
QStringList claudeArguments(const ClaudeStartOptions &options);

// The environment of the process: of `inherited`, only the variables on the list of
// claudecode.cpp (the server's list; so no secret of the app's shell, and none of the
// CLAUDE_* of a Claude Code session the app may be running in, except CLAUDE_CONFIG_DIR),
// plus CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1 (the idle / running / requires_action
// events) and `options.extraEnv`.
QProcessEnvironment claudeEnvironment(const QProcessEnvironment &inherited, const ClaudeStartOptions &options);

// What a control request got back: `response` of a success, or the CLI's error.
struct ClaudeControlReply {
    bool ok = false;
    QJsonObject response;
    QString errorCode; // `not_found`, `invalid_mode`, `unsupported_request`, `process_exited`...
    QString error;
};

// One running `claude`. The bytes in and out are the subclasses' (QProcess, or the
// test's script); the protocol on top is here once: one JSON object per line, the
// control envelope (requests with ids and their answers), and the lines kept until
// the process is ready to be written to.
class ClaudeProcess : public QObject {
    Q_OBJECT

public:
    using ControlCallback = std::function<void(const ClaudeControlReply &)>;

    // The process id once it started (0 before; the registry file of the session
    // is `<pid>.json`).
    qint64 pid() const { return m_pid; }
    // Started and not finished yet.
    bool alive() const { return m_started && !m_finished; }
    bool hasFinished() const { return m_finished; }
    // The program could not be started at all (not installed, bad folder): `finished`
    // came with that and no `started`.
    bool startFailed() const { return m_startFailed; }

    // A user message: `content` is a string or an Anthropic content array (text and
    // image blocks). Returns its uuid (made when empty); the CLI echoes it in
    // `command_lifecycle` and `result.user_message_uuids`.
    QString sendUser(const QJsonValue &content, const QString &uuid = {});
    // A control request to the CLI; `done` runs once, with the answer or, when the
    // process ends first, an error `process_exited`. Returns the request id.
    QString request(const QString &subtype, const QJsonObject &args = {}, ControlCallback done = {});
    // The answer to a request of the CLI (`controlRequest`): `body` goes in
    // `response.response` of a success.
    void respond(const QString &requestId, const QJsonObject &body);
    void respondError(const QString &requestId, const QString &error);
    // Any object as a line.
    void writeLine(const QJsonObject &object);

    // Ends the input: a running turn finishes, then the process exits by itself.
    virtual void closeInput() = 0;
    // SIGTERM (clean: the registry file is removed), then SIGKILL if it persists.
    virtual void terminate() = 0;

signals:
    // A stdout line that is not part of the control envelope.
    void line(const QJsonObject &message);
    // The CLI asks something of the host (can_use_tool, elicitation...). Answer with
    // respond() / respondError() using the same id.
    void controlRequest(const QString &requestId, const QJsonObject &request);
    // The CLI withdrew a request it made (the user interrupted while it waited).
    void controlCancelled(const QString &requestId);
    // The process wrote on stderr.
    void stderrText(const QString &text);
    void started(qint64 pid);
    // exitCode is -1 when the process crashed, was killed or never started
    // (`error` then says why).
    void finished(int exitCode, const QString &error);

protected:
    explicit ClaudeProcess(QObject *parent = nullptr) : QObject(parent) {}
    // The bytes that go to the process; called only once it is ready.
    virtual void write(const QByteArray &bytes) = 0;
    // For the subclasses: the process is running (pid), the bytes it wrote, its
    // stderr, and that it ended.
    void markStarted(qint64 pid);
    void receive(const QByteArray &chunk);
    void receiveLine(const QJsonObject &object);
    void markFinished(int exitCode, const QString &error, bool startFailed = false);

private:
    void send(const QJsonObject &object);

    QByteArray m_buffer;
    QList<QByteArray> m_held; // written before the process was ready
    QHash<QString, ControlCallback> m_pending;
    qint64 m_pid = 0;
    bool m_started = false;
    bool m_finished = false;
    bool m_startFailed = false;
    int m_counter = 0;
};

// Whether `claude` can be used at all, in the terms the window shows.
struct ClaudeSetup {
    enum State {
        Ready,
        Missing,     // not installed (not on PATH, or CANDEIA_CLAUDE is wrong)
        NotLoggedIn, // `claude auth status` answers `loggedIn: false`: run `claude auth login`
    };
    State state = Ready;
    QString version;
};

class ClaudeCode : public QObject {
    Q_OBJECT

public:
    explicit ClaudeCode(QObject *parent = nullptr) : QObject(parent) {}

    // Starts `claude` for a session. Never null: a program that cannot start ends
    // with `finished(-1, reason)` and `startFailed()`. The object belongs to the
    // client; the real one deletes it after `finished`.
    virtual ClaudeProcess *start(const ClaudeStartOptions &options) = 0;
    // `claude --version` and `claude auth status`: is it installed, is it signed in
    // (read only, no network, no password ever asked). `done` runs later, once.
    virtual void checkSetup(std::function<void(const ClaudeSetup &)> done) = 0;
};
