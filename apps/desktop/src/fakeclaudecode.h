#pragma once

#include <QList>
#include <QMap>

#include "claudecode.h"

// A `claude` that does what the test tells it to: the stdout of a recorded session
// (tests/fixtures/claude-stream/*.stdout.jsonl) played back a piece at a time, or any
// line the test makes up, and a record of every line the app wrote.
class FakeClaudeProcess : public ClaudeProcess {
    Q_OBJECT

public:
    explicit FakeClaudeProcess(const ClaudeStartOptions &options, qint64 pid, QObject *parent = nullptr);

    const ClaudeStartOptions &options() const { return m_options; }
    // A process held back by FakeClaudeCode::holdStart() runs only now (like the real one once
    // the program is up): what was written meanwhile goes out, in order.
    void startNow(qint64 pid) { markStarted(pid); }

    // ---- What the app wrote ----
    // Every line, parsed, in order (control requests, control responses and user
    // messages alike).
    const QList<QJsonObject> &sent() const { return m_sent; }
    // The `request.subtype` of the control requests, in order; and those requests.
    QStringList requestSubtypes() const;
    QList<QJsonObject> requests(const QString &subtype) const;
    // The text of every user message (a string content, or the text blocks).
    QStringList userTexts() const;
    // The uuids of the user messages, in order.
    QStringList userUuids() const;
    // The image blocks of every user message (ticket 276): [{media_type, data}] per message, the
    // data as it went on the wire (base64).
    QList<QList<QJsonObject>> userImages() const;
    // The `control_response` the app gave to a request of the CLI, by request id.
    QJsonObject responseTo(const QString &requestId) const;
    bool inputClosed() const { return m_inputClosed; }
    bool terminated() const { return m_terminated; }
    // Play the next turn of the loaded recording after every user message written.
    void setAutoAnswer(bool on) { m_autoAnswer = on; }
    // A replayed recording stops after a `can_use_tool` request of the CLI until the app
    // answers it (or interrupts, which makes the CLI withdraw it), like the real process:
    // what follows in the recording is the consequence of the answer it was recorded with.
    // The id of the request the replay waits on, "" when none.
    QString awaitingAnswer() const { return m_awaiting; }

    // ---- What the "CLI" says ----
    // One stdout line now.
    void emitLine(const QJsonObject &object) { receiveLine(object); }
    // Raw bytes (a partial line, a line cut in two chunks).
    void emitBytes(const QByteArray &bytes) { receive(bytes); }
    void emitStderr(const QString &text) { emit stderrText(text); }
    // The process ends.
    void finish(int exitCode, const QString &error = {}, bool startFailed = false) { markFinished(exitCode, error, startFailed); }
    // A request of the CLI to the host (can_use_tool...); returns its id.
    QString askHost(const QJsonObject &request);

    // ---- Recorded sessions ----
    // The stdout of a recording; `control_response` lines are dropped (this fake
    // answers the app's own requests itself, with other ids) and each
    // `command_uuid` of the recording becomes the uuid of the user message of the same
    // order, so the lifecycle events match what the app sent.
    bool loadFixture(const QString &path);
    int fixtureLines() const { return int(m_fixture.size()); }
    int position() const { return m_position; }
    bool played() const { return m_position >= m_fixture.size(); }
    // The next `count` lines.
    void play(int count);
    // Through the next `result` (inclusive) and the lines that close the turn
    // (`command_lifecycle` but `started`, `session_state_changed idle`).
    void playThroughResult();
    // Up to, not including, the next `result`: the turn is running.
    void playUntilResult();
    void playRest();

    // ---- Control requests ----
    // The default answer is a success with no body (`initialize` answers a small
    // one); a test sets what a subtype answers.
    void setControlReply(const QString &subtype, const QJsonObject &response);
    void setControlError(const QString &subtype, const QString &code, const QString &message);
    // Answer control requests (default) or leave them hanging.
    void setAnswerControl(bool answer) { m_answerControl = answer; }

    void closeInput() override;
    void terminate() override;

protected:
    void write(const QByteArray &bytes) override;

private:
    void rewrite(QJsonObject &object);
    void releaseHold();
    void reply(const QJsonObject &request);

    ClaudeStartOptions m_options;
    QList<QJsonObject> m_sent;
    QList<QJsonObject> m_fixture;
    QStringList m_fixtureUuids; // the recording's command uuids, in order of appearance
    int m_position = 0;
    QMap<QString, QJsonObject> m_replies;
    QMap<QString, QPair<QString, QString>> m_errors;
    bool m_answerControl = true;
    bool m_autoAnswer = false;
    bool m_inputClosed = false;
    bool m_terminated = false;
    QString m_awaiting;
};

// A ClaudeCode with no computer behind it: for the offscreen tests and `--demo`.
class FakeClaudeCode : public ClaudeCode {
    Q_OBJECT

public:
    explicit FakeClaudeCode(QObject *parent = nullptr) : ClaudeCode(parent) {}

    // ---- Seeding ----
    // What checkSetup answers (Ready by default).
    void setSetup(ClaudeSetup::State state, const QString &version = "2.1.337 (Claude Code)");
    // The next processes cannot start (`claude` is not there): finished(-1, reason).
    void setStartFailure(const QString &reason) { m_startFailure = reason; }
    // Every process answers each user message with the next turn of this recording
    // (a path under tests/fixtures/claude-stream), a moment later; "" turns it off.
    void setAnswer(const QString &fixturePath) { m_answer = fixturePath; }
    // How a process answers when started (the test may then change it).
    void setOnStart(std::function<void(FakeClaudeProcess *)> hook) { m_onStart = std::move(hook); }
    // Hold the setup check back, to see the state while it is asked.
    void holdSetup(bool hold);
    // The next processes are not running yet (what is written to them waits) until the test
    // calls `startNow(pid)` on them: the moment between launching the program and its being up.
    void holdStart(bool hold) { m_holdStart = hold; }

    // ---- What happened ----
    const QList<FakeClaudeProcess *> &processes() const { return m_processes; }
    FakeClaudeProcess *last() const { return m_processes.isEmpty() ? nullptr : m_processes.last(); }
    int setupChecks() const { return m_setupChecks; }

    ClaudeProcess *start(const ClaudeStartOptions &options) override;
    void checkSetup(std::function<void(const ClaudeSetup &)> done) override;

private:
    QList<FakeClaudeProcess *> m_processes;
    ClaudeSetup m_setup;
    QString m_startFailure;
    QString m_answer;
    std::function<void(FakeClaudeProcess *)> m_onStart;
    bool m_holdSetup = false;
    bool m_holdStart = false;
    QList<std::function<void()>> m_heldSetup;
    int m_setupChecks = 0;
    qint64 m_nextPid = 7001;
};
