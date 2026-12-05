#include "claudelive.h"

#include <QJsonArray>
#include <QRegularExpression>
#include <QUuid>

namespace {

constexpr int kStderrKept = 2000;
// Streamed text is shown at most this often (a delta per few characters would
// rebuild the whole list each time).
constexpr int kStreamCommitMs = 40;

QString str(const QJsonValue &value) {
    return value.isString() ? value.toString() : QString();
}

// What went wrong, in the words the window translates.
QString kindOf(const QString &assistantError, const QString &startupFailure, const QString &text, bool hasStatus) {
    if (startupFailure == "resume_target_not_found")
        return "notFound";
    if (assistantError == "authentication_failed")
        return "auth";
    if (assistantError == "rate_limit" || assistantError == "billing_error")
        return "usage";
    if (assistantError == "overloaded" || assistantError == "server_error")
        return "server";
    if (assistantError == "model_not_found")
        return "model";
    if (assistantError == "invalid_request" || assistantError == "max_output_tokens")
        return "request";
    static const QRegularExpression offline("ECONN|ENOTFOUND|network|unable to connect|timed out|fetch failed|ETIMEDOUT",
                                            QRegularExpression::CaseInsensitiveOption);
    if (!hasStatus && offline.match(text).hasMatch())
        return "network";
    return "other";
}

} // namespace

ClaudeLiveSession::ClaudeLiveSession(ClaudeCode *code, ClaudeConversation *conversation,
                                     const ClaudeStartOptions &options, QObject *parent)
    : QObject(parent), m_code(code), m_conversation(conversation), m_options(options),
      m_permissionMode(options.permissionMode) {
    // What the user answers goes back to the process that asked.
    connect(&m_asks, &ClaudeAsks::reply, this, [this](const QString &requestId, const QJsonObject &body) {
        if (m_process && !m_process->hasFinished())
            m_process->respond(requestId, body);
    });
    connect(&m_asks, &ClaudeAsks::changed, this, &ClaudeLiveSession::changed);
    m_commit.setSingleShot(true);
    m_commit.setInterval(kStreamCommitMs);
    connect(&m_commit, &QTimer::timeout, this, &ClaudeLiveSession::commitNow);
}

ClaudeLiveSession::~ClaudeLiveSession() {
    close();
}

QString ClaudeLiveSession::sessionId() const {
    return !m_options.sessionId.isEmpty() ? m_options.sessionId : m_options.resumeId;
}

QString ClaudeLiveSession::state() const {
    if (!m_process)
        return m_ended ? "ended" : "none";
    if (m_process->hasFinished())
        return "ended";
    if (m_turnOpen)
        return "running";
    return m_ready ? "idle" : "starting";
}

QVariantList ClaudeLiveSession::queue() const {
    QVariantList out;
    for (const Outgoing &message : m_queue)
        out << QVariantMap{{"uuid", message.uuid}, {"text", message.text}};
    return out;
}

// ---- Sending ----

QString ClaudeLiveSession::send(const QString &text, const QList<ClaudeImage> &images) {
    const QString uuid = QUuid::createUuid().toString(QUuid::WithoutBraces);
    m_lastText = text;
    m_lastImages = images;
    m_error.clear();
    m_closed = false;
    const bool idle = !running();
    if (idle) {
        // Nothing ahead of it: the turn is drawn at once, not when the CLI says it started.
        m_conversation->addPrompt(uuid, text);
        m_shown << uuid;
        m_turnOpen = true;
        m_startedSinceResult = false;
        m_turnErrorCode.clear();
        m_conversation->setRunning(true);
    } else {
        m_queue << Outgoing{uuid, text, images};
    }
    m_outbox << Outgoing{uuid, text, images};
    ensureProcess();
    deliver();
    commitNow();
    return uuid;
}

void ClaudeLiveSession::retry() {
    if (!m_lastText.isEmpty() || !m_lastImages.isEmpty())
        send(m_lastText, m_lastImages);
}

void ClaudeLiveSession::setHeld(bool held) {
    m_held = held;
    deliver();
}

void ClaudeLiveSession::deliver() {
    if (m_held || !m_process || m_process->hasFinished())
        return;
    const QList<Outgoing> out = m_outbox;
    m_outbox.clear();
    for (const Outgoing &message : out) {
        if (message.images.isEmpty()) {
            m_process->sendUser(message.text, message.uuid);
            continue;
        }
        // The Messages API content array: the pictures, then the text.
        QJsonArray blocks;
        for (const ClaudeImage &image : message.images)
            blocks << QJsonObject{{"type", "image"},
                                  {"source", QJsonObject{{"type", "base64"},
                                                         {"media_type", image.mediaType},
                                                         {"data", QString::fromLatin1(image.data.toBase64())}}}};
        if (!message.text.isEmpty())
            blocks << QJsonObject{{"type", "text"}, {"text", message.text}};
        m_process->sendUser(blocks, message.uuid);
    }
}

void ClaudeLiveSession::interrupt() {
    if (!alive() || !m_turnOpen)
        return;
    m_process->request("interrupt");
}

void ClaudeLiveSession::removeQueued(const QString &uuid) {
    for (int i = 0; i < m_queue.size(); ++i) {
        if (m_queue[i].uuid != uuid)
            continue;
        m_queue.removeAt(i);
        const bool unsent = std::any_of(m_outbox.cbegin(), m_outbox.cend(), [&](const Outgoing &m) { return m.uuid == uuid; });
        if (unsent)
            m_outbox.removeIf([&](const Outgoing &m) { return m.uuid == uuid; });
        else if (alive())
            m_process->request("cancel_async_message", {{"message_uuid", uuid}});
        emit changed();
        return;
    }
}

void ClaudeLiveSession::close() {
    if (m_closed)
        return;
    m_closed = true;
    m_commit.stop();
    m_asks.cancelAll();
    if (!m_process || m_process->hasFinished()) {
        setPid(0);
        return;
    }
    ClaudeProcess *process = m_process;
    if (m_turnOpen)
        process->request("interrupt");
    process->closeInput();
    // A process that does not leave by itself is told to (its registry file is then removed).
    QTimer::singleShot(4000, process, [process] {
        if (process->alive())
            process->terminate();
    });
    disconnect(process, nullptr, this, nullptr);
    setPid(0);
    m_process = nullptr;
}

// ---- The process ----

void ClaudeLiveSession::ensureProcess() {
    if (m_process && !m_process->hasFinished())
        return;
    ClaudeStartOptions options = m_options;
    if (m_confirmed) {
        // The session exists on disk now: resume it (the fork already is its own session).
        options.resumeId = sessionId();
        options.fork = false;
        options.sessionId.clear();
    }
    m_ended = false;
    m_ready = false;
    m_lastTotalCost = 0;
    m_stderr.clear();
    m_conversation->newProcess(); // its total_cost_usd counts from zero
    m_process = m_code->start(options);
    ClaudeProcess *process = m_process;
    connect(process, &ClaudeProcess::line, this, &ClaudeLiveSession::onLine);
    connect(process, &ClaudeProcess::controlRequest, this, &ClaudeLiveSession::onControlRequest);
    connect(process, &ClaudeProcess::controlCancelled, &m_asks, &ClaudeAsks::withdraw);
    connect(process, &ClaudeProcess::finished, this, &ClaudeLiveSession::onFinished);
    connect(process, &ClaudeProcess::started, this, [this](qint64 pid) { setPid(pid); });
    connect(process, &ClaudeProcess::stderrText, this, [this](const QString &text) {
        m_stderr = (m_stderr + text).right(kStderrKept);
    });
    setPid(process->pid());
    process->request("initialize", {}, [this, process](const ClaudeControlReply &reply) {
        if (m_process != process || !reply.ok)
            return;
        m_initialize = reply.response;
        m_initialize.remove("account"); // the user's e-mail and plan: never kept
        noteMode(m_initialize.value("current_permission_mode").toString());
        m_ready = true;
        emit initialized();
        emit changed();
    });
    emit changed();
}

void ClaudeLiveSession::onControlRequest(const QString &requestId, const QJsonObject &request) {
    // A permission request, a question or a plan becomes a card in the turn that is running.
    // Anything else the CLI asks of the host is refused, so the turn never waits for an answer
    // nobody gives.
    const QList<Turn> turns = m_conversation->turns();
    if (!m_asks.ask(requestId, request, turns.isEmpty() ? QString() : turns.last().id, m_options.cwd)) {
        if (m_process)
            m_process->respondError(requestId, "unsupported_request");
    }
    emit controlRequest(requestId, request);
}

bool ClaudeLiveSession::isOfferedMode(const QString &mode) {
    return mode == "default" || mode == "acceptEdits" || mode == "plan";
}

// The mode the CLI says the session is in: the chip follows it (a plan was approved, the user
// allowed edits for the session); a restart resumes in it, when it is one the app offers.
void ClaudeLiveSession::noteMode(const QString &mode) {
    if (mode.isEmpty() || mode == m_permissionMode)
        return;
    m_permissionMode = mode;
    if (isOfferedMode(mode))
        m_options.permissionMode = mode;
    emit changed();
}

bool ClaudeLiveSession::setPermissionMode(const QString &mode) {
    if (!isOfferedMode(mode))
        return false;
    const QString previous = m_permissionMode;
    const QString previousOption = m_options.permissionMode;
    m_permissionMode = mode;
    m_options.permissionMode = mode;
    if (m_process && !m_process->hasFinished()) {
        ClaudeProcess *process = m_process;
        process->request("set_permission_mode", {{"mode", mode}}, [this, process, mode, previous, previousOption](const ClaudeControlReply &reply) {
            if (reply.ok || m_process != process || m_permissionMode != mode)
                return;
            m_permissionMode = previous; // the process refused: the chip says what it really is
            m_options.permissionMode = previousOption;
            emit changed();
        });
    }
    emit changed();
    return true;
}

void ClaudeLiveSession::setPid(qint64 pid) {
    if (pid == m_pid)
        return;
    const qint64 previous = m_pid;
    m_pid = pid;
    emit pidChanged(pid, previous);
}

void ClaudeLiveSession::commitSoon() {
    if (!m_commit.isActive())
        m_commit.start();
}

void ClaudeLiveSession::commitNow() {
    m_commit.stop();
    m_conversation->setRunning(m_turnOpen);
    m_conversation->commit();
    emit changed();
}

void ClaudeLiveSession::onLine(const QJsonObject &line) {
    const QString type = str(line.value("type"));
    bool streamed = false;
    if (type == "command_lifecycle") {
        onLifecycle(line);
    } else if (type == "result") {
        handleResult(line);
    } else if (type == "stream_event") {
        m_conversation->applyLine(line);
        streamed = true;
    } else {
        if (type == "assistant" && str(line.value("parent_tool_use_id")).isEmpty()) {
            if (const QString code = str(line.value("error")); !code.isEmpty())
                m_turnErrorCode = code;
        }
        if (type == "system") {
            const QString subtype = str(line.value("subtype"));
            if (subtype == "init" && !m_confirmed && !str(line.value("session_id")).isEmpty()) {
                m_confirmed = true;
                emit sessionConfirmed(str(line.value("session_id")));
            }
            if (subtype == "init" || subtype == "status")
                noteMode(str(line.value("permissionMode")));
        }
        m_conversation->applyLine(line);
    }
    if (streamed)
        commitSoon();
    else
        commitNow();
    emit event(line);
}

void ClaudeLiveSession::onLifecycle(const QJsonObject &line) {
    const QString uuid = str(line.value("command_uuid"));
    const QString state = str(line.value("state"));
    int queued = -1;
    for (int i = 0; i < m_queue.size(); ++i)
        if (m_queue[i].uuid == uuid)
            queued = i;
    if (state == "started") {
        if (queued < 0)
            return;
        const Outgoing message = m_queue.takeAt(queued);
        // Messages queued together are run as one turn: started one after the other, no answer between.
        m_conversation->addPrompt(message.uuid, message.text, m_startedSinceResult);
        m_shown << message.uuid;
        m_startedSinceResult = true;
        m_turnOpen = true;
        m_turnErrorCode.clear();
    } else if ((state == "completed" || state == "cancelled") && queued >= 0) {
        m_queue.removeAt(queued); // never ran (cancelled), or ran in a turn that has ended
    }
}

void ClaudeLiveSession::handleResult(const QJsonObject &line) {
    const bool isError = line.value("is_error").toBool();
    const QString terminal = str(line.value("terminal_reason"));
    const bool interrupted = terminal.startsWith("aborted");
    const QJsonObject rawUsage = line.value("usage").toObject();
    QJsonObject last = rawUsage;
    if (const QJsonArray iterations = rawUsage.value("iterations").toArray(); !iterations.isEmpty())
        last = iterations.last().toObject();
    const QJsonObject models = line.value("modelUsage").toObject();
    const QString model = models.keys().isEmpty() ? QString() : models.keys().first();
    const QJsonObject modelUsage = models.value(model).toObject();
    const double total = line.value("total_cost_usd").toDouble();
    const double cost = qMax(0.0, total - m_lastTotalCost);
    m_lastTotalCost = total;
    m_sessionCost += cost;
    const qint64 input = qint64(rawUsage.value("input_tokens").toDouble());
    const qint64 cacheRead = qint64(rawUsage.value("cache_read_input_tokens").toDouble());
    const qint64 cacheCreation = qint64(rawUsage.value("cache_creation_input_tokens").toDouble());
    const qint64 contextTokens = qint64(last.value("input_tokens").toDouble()) + qint64(last.value("cache_read_input_tokens").toDouble())
                                 + qint64(last.value("cache_creation_input_tokens").toDouble());
    m_usage = {{"inputTokens", input},
               {"outputTokens", qint64(rawUsage.value("output_tokens").toDouble())},
               {"cacheReadTokens", cacheRead},
               {"cacheCreationTokens", cacheCreation},
               {"contextTokens", contextTokens},
               {"contextWindow", qint64(modelUsage.value("contextWindow").toDouble())},
               {"costUsd", cost},
               {"totalCostUsd", m_sessionCost},
               {"durationMs", qint64(line.value("duration_ms").toDouble())},
               {"model", model}};

    ClaudeConversation::TurnEnd end;
    end.interrupted = interrupted;
    end.failed = isError && !interrupted;
    end.durationMs = line.contains("duration_ms") ? qint64(line.value("duration_ms").toDouble()) : -1;
    end.usage = m_usage;

    QString text = str(line.value("result"));
    if (text.isEmpty())
        for (const QJsonValue &item : line.value("errors").toArray())
            text += (text.isEmpty() ? QString() : QStringLiteral("\n")) + item.toString();
    if (end.failed) {
        const QString kind = kindOf(m_turnErrorCode, str(line.value("startup_failure_reason")), text,
                                    !line.value("api_error_status").isNull() && line.contains("api_error_status"));
        end.errorCode = m_turnErrorCode.isEmpty() ? kind : m_turnErrorCode;
        const QList<Turn> turns = m_conversation->turns();
        m_error = {{"kind", kind},
                   {"detail", text},
                   {"command", kind == "auth" ? QStringLiteral("claude auth login") : QString()},
                   {"turnId", turns.isEmpty() ? QString() : turns.last().id},
                   {"retryable", kind != "notFound"}};
    }
    m_asks.cancelAll(); // a request still open when the turn ended will not be answered
    m_conversation->endTurn(end);
    m_conversation->applyResult(line); // the cost and window the right bar shows
    m_turnOpen = false;
    m_startedSinceResult = false;
    m_turnErrorCode.clear();
    if (!m_confirmed && !isError) {
        m_confirmed = true;
        emit sessionConfirmed(str(line.value("session_id")));
    }
    emit turnFinished(end.failed, interrupted);
}

void ClaudeLiveSession::fail(const QString &kind, const QString &detail, const QString &errorCode) {
    ClaudeConversation::TurnEnd end;
    end.failed = true;
    end.errorCode = errorCode;
    m_conversation->endTurn(end);
    const QList<Turn> turns = m_conversation->turns();
    m_error = {{"kind", kind},
               {"detail", detail},
               {"command", QString()},
               {"turnId", turns.isEmpty() ? QString() : turns.last().id},
               {"retryable", true}};
}

void ClaudeLiveSession::onFinished(int exitCode, const QString &error) {
    ClaudeProcess *process = m_process;
    const bool startFailed = process && process->startFailed();
    m_ready = false;
    m_ended = true;
    m_asks.cancelAll();
    const bool midTurn = m_turnOpen || !m_outbox.isEmpty() || !m_queue.isEmpty();
    if (midTurn) {
        if (startFailed)
            fail("missing", error, "claude_missing");
        else {
            QString detail = m_stderr.trimmed();
            if (detail.isEmpty())
                detail = error.isEmpty() ? QStringLiteral("exit code %1").arg(exitCode) : error;
            fail("process", detail, "process_exited");
        }
        emit turnFinished(true, false);
    }
    m_turnOpen = false;
    m_startedSinceResult = false;
    m_queue.clear();
    m_outbox.clear();
    setPid(0);
    commitNow();
}
