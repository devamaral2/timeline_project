#include "claudelive.h"

#include <QDateTime>
#include "claudecommands.h"
#include "redaction.h"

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
    : AgentSession(parent), m_code(code), m_conversation(conversation), m_options(options),
      m_permissionMode(options.permissionMode) {
    // Always ask for a mode: without a flag the user's own settings would choose, and a
    // `bypassPermissions` there would run this session without asking anything.
    if (m_options.permissionMode.isEmpty())
        m_options.permissionMode = "default";
    if (m_permissionMode.isEmpty())
        m_permissionMode = "default";
    m_mode.reset(m_permissionMode);
    m_modeOptionBase = m_options.permissionMode;
    m_model.reset(m_options.model);
    m_effort.reset(m_options.effort);
    // What the user answers goes back to the process that asked.
    connect(&m_asks, &ClaudeAsks::reply, this, [this](const QString &requestId, const QJsonObject &body) {
        if (m_process && !m_process->hasFinished())
            m_process->respond(requestId, body);
    });
    connect(&m_asks, &ClaudeAsks::changed, this, &ClaudeLiveSession::changed);
    m_commit.setSingleShot(true);
    m_commit.setInterval(kStreamCommitMs);
    connect(&m_commit, &QTimer::timeout, this, &ClaudeLiveSession::commitNow);
    m_worktreeTimer.setSingleShot(true);
    connect(&m_worktreeTimer, &QTimer::timeout, this, &ClaudeLiveSession::worktreeStartTimedOut);
    m_elapsedTimer.setInterval(1000);
    // A coarse timer may tick a little before the second is over, and the clock would still show the last one.
    m_elapsedTimer.setTimerType(Qt::PreciseTimer);
    connect(&m_elapsedTimer, &QTimer::timeout, this, [this] {
        if (!creatingWorktree()) {
            m_elapsedTimer.stop();
            return;
        }
        emit elapsedChanged();
    });
}

ClaudeLiveSession::~ClaudeLiveSession() {
    close();
}

QString ClaudeLiveSession::sessionId() const {
    return !m_options.sessionId.isEmpty() ? m_options.sessionId : m_options.resumeId;
}

QString ClaudeLiveSession::state() const {
    if (m_restarting)
        return "starting";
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
        if (!message.withdrawn)
            out << QVariantMap{{"uuid", message.uuid}, {"text", message.text}};
    return out;
}

// ---- Sending ----

QString ClaudeLiveSession::send(const QString &text, const QList<ClaudeImage> &images) {
    const QString uuid = QUuid::createUuid().toString(QUuid::WithoutBraces);
    m_lastText = text;
    m_lastImages = images;
    m_error.clear();
    m_retryExtra.clear();
    m_closed = false;
    const bool idle = !running();
    if (idle) {
        // Nothing ahead of it: the turn is drawn at once, not when the CLI says it started
        // (after the history, when that is still being read).
        const Outgoing message{uuid, text, images, false};
        m_turnPrompts[uuid] = {message};
        m_turnPromptKey = uuid;
        if (m_held) {
            m_deferred.append({message, false, {}}); // after the history, and after the ones deferred before it
        } else {
            m_conversation->addPrompt(uuid, text);
        }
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

QList<QPair<QString, QString>> ClaudeLiveSession::retry() {
    QList<Outgoing> messages;
    // The turn that failed, not the last message typed (that may be one queued behind it).
    const auto failed = m_turnPrompts.constFind(m_error.value("turnId").toString());
    if (failed != m_turnPrompts.constEnd() && !failed->isEmpty()) {
        messages = *failed;
        messages << m_retryExtra; // what was sent behind it and never started
    } else if (!m_lastText.isEmpty() || !m_lastImages.isEmpty()) {
        messages << Outgoing{{}, m_lastText, m_lastImages};
    }
    QList<QPair<QString, QString>> sent;
    for (const Outgoing &message : std::as_const(messages))
        sent << qMakePair(send(message.text, message.images), message.text);
    return sent;
}

void ClaudeLiveSession::start() {
    m_error.clear();
    m_closed = false;
    if (waitForFailedChild())
        return;
    ensureProcess();
}

// "Try again" while the child that refused `initialize` has not left yet: the new one starts when it has.
bool ClaudeLiveSession::waitForFailedChild() {
    if (!m_failedChild || m_failedChild != m_process || m_process->hasFinished())
        return false;
    m_startPending = true;
    emit changed();
    return true;
}

bool ClaudeLiveSession::creatingWorktree() const {
    return m_spawnedWithWorktree && m_process && m_process->alive() && !m_worktreeDone;
}

int ClaudeLiveSession::elapsedSeconds() const {
    if (!creatingWorktree())
        return 0;
    return int(qMax<qint64>(0, (QDateTime::currentMSecsSinceEpoch() - m_startedAtMs) / 1000));
}

void ClaudeLiveSession::adoptFolder(const QString &cwd) {
    if (!m_worktreeDone || cwd.isEmpty())
        return;
    m_options.cwd = cwd;
    m_options.useWorktree = false;
    m_options.worktree.clear();
}

void ClaudeLiveSession::worktreeStartTimedOut() {
    if (!creatingWorktree())
        return;
    m_error = {{"kind", "worktreeTimeout"}, {"detail", QString()}, {"command", QString()},
               {"turnId", QString()}, {"retryable", true}};
    m_process->terminate();
    emit changed();
}

// The prompts sent while the history is still being read are drawn after it, in the order they
// were sent, each with the failure it met meanwhile (drawing one earlier would let the next
// historical answer attach to it instead of to its own question).
void ClaudeLiveSession::setHeld(bool held) {
    m_held = held;
    if (!held && !m_deferred.isEmpty()) {
        const QList<Deferred> prompts = m_deferred;
        m_deferred.clear();
        for (const Deferred &prompt : prompts) {
            m_conversation->addPrompt(prompt.message.uuid, prompt.message.text);
            if (prompt.failed) // the child failed meanwhile: that turn is this prompt's
                m_conversation->endTurn(prompt.end);
        }
        commitNow();
    }
    deliver();
}

void ClaudeLiveSession::prepare() {
    m_closed = false;
    if (waitForFailedChild())
        return;
    ensureProcess();
}

void ClaudeLiveSession::deliver() {
    // Messages stay here until the child is up: until then they cannot be taken back (a buffer
    // inside the process object has no way out), and a model picked meanwhile must go first.
    if (m_held || m_restarting || !m_process || !m_process->alive())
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
        if (m_queue[i].uuid != uuid || m_queue[i].withdrawn)
            continue;
        const bool unsent = std::any_of(m_outbox.cbegin(), m_outbox.cend(), [&](const Outgoing &m) { return m.uuid == uuid; });
        if (unsent) {
            m_outbox.removeIf([&](const Outgoing &m) { return m.uuid == uuid; });
            m_queue.removeAt(i);
        } else if (alive()) {
            // Written already: the CLI may be starting it right now. It leaves the list the user sees
            // at once, but is kept until the CLI says it was cancelled or that it started.
            m_queue[i].withdrawn = true;
            QPointer<ClaudeLiveSession> self(this);
            m_process->request("cancel_async_message", {{"message_uuid", uuid}}, [self, uuid](const ClaudeControlReply &reply) {
                // `cancelled: false` says the message was no longer queued (the CLI had it): it
                // starts, and its `started` must find it. Only `true` ends it.
                if (!self || !reply.ok || !reply.response.value("cancelled").toBool())
                    return;
                for (int n = 0; n < self->m_queue.size(); ++n)
                    if (self->m_queue[n].uuid == uuid && self->m_queue[n].withdrawn) {
                        self->m_queue.removeAt(n); // cancelled: it will never run
                        break;
                    }
                self->startPendingRestart();
                emit self->changed();
            });
        } else {
            m_queue.removeAt(i);
        }
        emit changed();
        return;
    }
}

void ClaudeLiveSession::close() {
    if (m_closed)
        return;
    m_closed = true;
    m_restarting = false;
    m_restartPending = false;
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
    if (m_restarting || (m_process && !m_process->hasFinished()))
        return;
    ClaudeStartOptions options = m_options;
    if (m_worktreeDone && options.useWorktree) {
        // The worktree of this session exists: work in it, do not make another. Its folder is
        // known once the process has said where it runs; until then a launch without `-w` would
        // run in the checkout the user meant to keep out of it, so none is made.
        const QString cwd = m_conversation->cwd();
        if (cwd.isEmpty() || cwd == m_options.cwd) {
            const QString detail = QStringLiteral("The folder of this session's worktree is not known yet: not starting in the main checkout.");
            const bool hadWork = hasUnansweredWork();
            failUnansweredWork("worktree", detail, "worktree_unconfirmed");
            if (m_error.isEmpty())
                m_error = {{"kind", "worktree"}, {"detail", detail}, {"command", QString()},
                           {"turnId", QString()}, {"retryable", true}};
            m_turnOpen = false;
            m_startedSinceResult = false;
            m_queue.clear();
            m_outbox.clear();
            if (hadWork)
                emit turnFinished(true, false);
            emit changed();
            return;
        }
        m_options.cwd = cwd;
        m_options.useWorktree = false;
        m_options.worktree.clear();
        options = m_options;
    }
    if (m_confirmed) {
        // The session exists on disk now: resume it (the fork already is its own session).
        options.resumeId = sessionId();
        options.fork = false;
        options.sessionId.clear();
    }
    m_ended = false;
    m_ready = false;
    m_heard = false;
    m_spawnedWithWorktree = options.useWorktree;
    m_startedAtMs = QDateTime::currentMSecsSinceEpoch();
    m_lastTotalCost = 0;
    m_stderr.clear();
    m_conversation->newProcess(); // its total_cost_usd counts from zero
    // The launch arguments are what this process runs with.
    m_model.reset(options.model);
    m_effort.reset(options.effort);
    m_mode.reset(m_permissionMode);
    m_modeOptionBase = m_options.permissionMode;
    m_process = m_code->start(options);
    ClaudeProcess *process = m_process;
    connect(process, &ClaudeProcess::line, this, &ClaudeLiveSession::onLine);
    connect(process, &ClaudeProcess::controlRequest, this, &ClaudeLiveSession::onControlRequest);
    connect(process, &ClaudeProcess::controlCancelled, &m_asks, &ClaudeAsks::withdraw);
    connect(process, &ClaudeProcess::finished, this, &ClaudeLiveSession::onFinished);
    connect(process, &ClaudeProcess::started, this, [this, process](qint64 pid) {
        setPid(pid);
        if (m_process == process)
            deliver(); // what was sent while the program was starting
    });
    connect(process, &ClaudeProcess::stderrText, this, [this](const QString &text) {
        m_stderr = redactSecrets(m_stderr + text).right(kStderrKept); // before the cut, which could halve a secret
    });
    setPid(process->pid());
    if (options.useWorktree) {
        m_worktreeTimer.start(m_worktreeTimeoutMs);
        m_elapsedTimer.start();
    }
    // The callbacks live in the process, which can outlive this session (a tab closed while the
    // child still owes an answer): they check that the session is still there.
    QPointer<ClaudeLiveSession> self(this);
    process->request("initialize", {}, [self, process](const ClaudeControlReply &reply) {
        if (!self || self->m_process != process)
            return;
        self->onInitializeReply(reply);
    });
    emit changed();
}

void ClaudeLiveSession::onInitializeReply(const ClaudeControlReply &reply) {
    ClaudeProcess *process = m_process;
    if (!reply.ok) {
        // A child that answers `initialize` with an error stays up and says nothing more: it is
        // of no use, so it is reported and sent away; the next start replaces it.
        if (reply.errorCode != "process_exited" && process && !process->hasFinished()) {
            m_error = {{"kind", "process"}, {"detail", reply.error}, {"command", QString()},
                       {"turnId", QString()}, {"retryable", true}};
            m_failedChild = process;
            m_failedDetail = reply.error;
            process->terminate();
            emit changed();
        }
        return;
    }
    markHeard();
    m_initialize = reply.response;
    m_initialize.remove("account"); // the user's e-mail and plan: never kept
    noteMode(m_initialize.value("current_permission_mode").toString(), true);
    m_hasCommandList = false;       // this process' own announcement is the list now
    m_ready = true;
    emit initialized();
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
// allowed edits for the session); a restart resumes in it, when it is one the app offers. A
// choice of the user the CLI has not answered yet still shows: the report is what was accepted.
void ClaudeLiveSession::noteMode(const QString &mode, bool fromLaunch) {
    if (mode.isEmpty())
        return;
    if (fromLaunch)
        m_mode.launchBase(mode);
    else
        m_mode.setBase(mode);
    syncMode();
}

void ClaudeLiveSession::syncMode() {
    if (isOfferedMode(m_mode.base()))
        m_modeOptionBase = m_mode.base();
    const QString mode = m_mode.value();
    const QString option = isOfferedMode(mode) ? mode : m_modeOptionBase;
    if (mode == m_permissionMode && option == m_options.permissionMode)
        return;
    m_permissionMode = mode;
    m_options.permissionMode = option;
    emit changed();
}

bool ClaudeLiveSession::setPermissionMode(const QString &mode) {
    if (!isOfferedMode(mode))
        return false;
    if (m_process && !m_process->hasFinished()) {
        ClaudeProcess *process = m_process;
        const int seq = m_mode.add(mode);
        QPointer<ClaudeLiveSession> self(this);
        process->request("set_permission_mode", {{"mode", mode}}, [self, process, seq](const ClaudeControlReply &reply) {
            if (!self || self->m_process != process)
                return;
            if (reply.ok)
                self->m_mode.accepted(seq); // replies may come in any order
            else
                self->m_mode.refused(seq);  // the chip says what the process really uses
            self->syncMode();
            emit self->changed(); // the policy in force may be another now (the bypass warning follows it)
        });
    } else {
        m_mode.reset(mode); // the next process starts in it
        m_modeOptionBase = mode;
    }
    m_permissionMode = m_mode.value();
    m_options.permissionMode = mode;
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
    m_conversation->setRunning(m_turnOpen && m_deferred.isEmpty()); // nothing of this turn is drawn yet
    m_conversation->commit();
    emit changed();
}

// The process said something: whatever the worktree hook was doing is over.
void ClaudeLiveSession::markHeard() {
    m_heard = true;
    if (m_spawnedWithWorktree && !m_worktreeDone) {
        m_worktreeDone = true;
        m_worktreeTimer.stop();
        m_elapsedTimer.stop();
        emit elapsedChanged();
        emit changed();
    }
}

void ClaudeLiveSession::onLine(const QJsonObject &line) {
    markHeard();
    const QString type = str(line.value("type"));
    bool streamed = false;
    if (m_resetSeen && type != "conversation_reset") {
        // `/clear` made the process another conversation. The lines right after the reset still carry
        // other ids (the one the command ran under); the id of the new session is the one its
        // own `init` (or, failing that, `result`) carries.
        if ((type == "system" && str(line.value("subtype")) == "init") || type == "result") {
            const QString id = str(line.value("session_id"));
            if (!id.isEmpty() && id != sessionId())
                adoptSession(id);
            m_resetSeen = false;
        }
    }
    if (type == "conversation_reset") {
        // The screen starts again, like the terminal's: the earlier turns are gone from
        // the tab (the session stays saved), the command that did it stays as the first turn.
        m_resetSeen = true;
        const QString text = m_lastText.startsWith('/') ? m_lastText : "/" + str(line.value("trigger"));
        m_conversation->reset();
        m_conversation->addPrompt(str(line.value("user_message_uuid")), text);
    } else if (type == "command_lifecycle") {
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
            if (subtype == "commands_changed") {
                m_commandList = line.value("commands").toArray();
                m_hasCommandList = true;
            } else if (subtype == "init") {
                m_terminalCommands.clear();
                for (const QJsonValue &name : line.value("terminal_slash_commands").toArray())
                    m_terminalCommands << name.toString();
                if (const QString model = str(line.value("model")); !model.isEmpty())
                    m_resolvedModel = model;
            }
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
        if (m_startedSinceResult && m_turnPrompts.contains(m_turnPromptKey)) {
            m_turnPrompts[m_turnPromptKey] << message; // the same turn: "try again" sends them all
        } else {
            m_turnPrompts[message.uuid] = {message};
            m_turnPromptKey = message.uuid;
        }
        m_conversation->addPrompt(message.uuid, message.text, m_startedSinceResult);
        m_shown << message.uuid;
        m_startedSinceResult = true;
        m_turnOpen = true;
        m_turnErrorCode.clear();
    } else if ((state == "completed" || state == "cancelled") && queued >= 0) {
        m_queue.removeAt(queued); // never ran (cancelled), or ran in a turn that has ended
        startPendingRestart();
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
    // `modelUsage` has every model that was called, background ones too: the model of the turn is the
    // one of its answer, else the session's, else the one that wrote the most.
    const QJsonObject models = line.value("modelUsage").toObject();
    const QList<Turn> sofar = m_conversation->turns();
    QString model = sofar.isEmpty() ? QString() : sofar.last().answeredBy.model;
    QString entry = models.contains(model) ? model : models.contains(m_resolvedModel) ? m_resolvedModel : QString();
    if (entry.isEmpty()) {
        double most = -1;
        for (auto it = models.constBegin(); it != models.constEnd(); ++it)
            if (const double output = it.value().toObject().value("outputTokens").toDouble(); output > most) {
                most = output;
                entry = it.key();
            }
    }
    if (model.isEmpty())
        model = entry;
    const QJsonObject modelUsage = models.value(entry).toObject();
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
    // Only the turn that failed keeps its messages (for "try again"); the sent pictures of the
    // others are not held for the life of the tab.
    {
        const QString keep = end.failed ? m_error.value("turnId").toString() : QString();
        for (auto it = m_turnPrompts.begin(); it != m_turnPrompts.end();)
            it = it.key() == keep ? std::next(it) : m_turnPrompts.erase(it);
        if (!end.failed)
            m_lastImages.clear(); // nothing to try again: the pictures are not kept for the life of the tab
    }
    m_turnOpen = false;
    m_startedSinceResult = false;
    m_turnErrorCode.clear();
    if (!m_confirmed && !isError) {
        m_confirmed = true;
        emit sessionConfirmed(str(line.value("session_id")));
    }
    emit turnFinished(end.failed, interrupted);
    startPendingRestart();
}

void ClaudeLiveSession::fail(const QString &kind, const QString &detail, const QString &errorCode) {
    ClaudeConversation::TurnEnd end;
    end.failed = true;
    end.errorCode = errorCode;
    if (!m_deferred.isEmpty()) {
        // The prompt is not in the conversation yet (its history is still being read): the last
        // turn there is a historical one and keeps its outcome. The failure waits for the prompt.
        int at = m_deferred.size() - 1;
        while (at > 0 && m_deferred[at].failed)
            --at; // the newest one that has not failed is the one that ran
        m_deferred[at].failed = true;
        m_deferred[at].end = end;
        m_error = {{"kind", kind},
                   {"detail", detail},
                   {"command", QString()},
                   {"turnId", m_deferred[at].message.uuid},
                   {"retryable", true}};
        return;
    }
    m_conversation->endTurn(end);
    const QList<Turn> turns = m_conversation->turns();
    m_error = {{"kind", kind},
               {"detail", detail},
               {"command", QString()},
               {"turnId", turns.isEmpty() ? QString() : turns.last().id},
               {"retryable", true}};
}

// A turn is open, or a message the user still wants waits to be written or started (one they
// withdrew does not count: its loss is not a failure).
bool ClaudeLiveSession::hasUnansweredWork() const {
    return m_turnOpen || !m_outbox.isEmpty()
           || std::any_of(m_queue.cbegin(), m_queue.cend(), [](const Outgoing &m) { return !m.withdrawn; });
}

void ClaudeLiveSession::drawFailed(const Outgoing &message, const ClaudeConversation::TurnEnd &end) {
    m_turnPrompts[message.uuid] = {message};
    if (m_held) {
        m_deferred.append({message, true, end}); // after the history, like the prompts before it
        return;
    }
    m_conversation->addPrompt(message.uuid, message.text);
    m_conversation->endTurn(end);
}

void ClaudeLiveSession::failUnansweredWork(const QString &kind, const QString &detail, const QString &errorCode) {
    QList<Outgoing> unstarted;
    for (const Outgoing &message : m_queue)
        if (!message.withdrawn)
            unstarted << message;
    ClaudeConversation::TurnEnd end;
    end.failed = true;
    end.errorCode = errorCode;
    // A turn that failed on its own keeps its "try again" when the process goes: the prompts
    // behind it are sent with it.
    const QString current = m_error.value("turnId").toString();
    const bool keepsRetry = !m_turnOpen && !current.isEmpty() && m_error.value("retryable").toBool()
                            && m_turnPrompts.contains(current);
    if (!keepsRetry)
        m_retryExtra.clear();
    if (m_turnOpen) {
        fail(kind, detail, errorCode);
    } else if (!keepsRetry && !unstarted.isEmpty()) {
        // The turn before them had ended: it keeps its outcome, and the first prompt that
        // never started is the one that failed.
        const Outgoing first = unstarted.takeFirst();
        drawFailed(first, end);
        m_error = {{"kind", kind}, {"detail", detail}, {"command", QString()},
                   {"turnId", first.uuid}, {"retryable", true}};
    }
    for (const Outgoing &message : unstarted) {
        drawFailed(message, end);
        m_retryExtra << message;
    }
}

void ClaudeLiveSession::onFinished(int exitCode, const QString &error) {
    ClaudeProcess *process = m_process;
    const bool startFailed = process && process->startFailed();
    const bool heard = m_heard || m_ready;
    m_worktreeTimer.stop();
    m_elapsedTimer.stop();
    if (m_startPending && process && process == m_failedChild) {
        // The child that refused `initialize` has gone, and "try again" was asked meanwhile.
        m_startPending = false;
        m_failedChild = nullptr;
        m_ready = false;
        m_error.clear();
        if (hasUnansweredWork()) {
            // A message went to that child before it refused: it will never answer. That turn
            // fails (with its "try again") instead of waiting for a new child that was never
            // given the message, and what was sent behind it is kept with it.
            failUnansweredWork("process", m_failedDetail.isEmpty() ? QStringLiteral("initialize failed") : m_failedDetail, "process_exited");
            m_turnOpen = false;
            m_startedSinceResult = false;
            m_queue.clear();
            m_outbox.clear();
            emit turnFinished(true, false);
        }
        setPid(0);
        ensureProcess();
        deliver();
        commitNow();
        return;
    }
    if (m_restarting && !startFailed) {
        // The old process left on purpose: the same session goes on in a new one, with the
        // model or effort that was asked for, and what waited is written to it.
        m_restarting = false;
        m_ready = false;
        setPid(0);
        ensureProcess();
        deliver();
        commitNow();
        return;
    }
    m_restarting = false;
    m_ready = false;
    m_ended = true;
    m_asks.cancelAll();
    const bool midTurn = hasUnansweredWork();
    if (midTurn) {
        if (startFailed)
            failUnansweredWork("missing", error, "claude_missing");
        else {
            QString detail = m_stderr.trimmed();
            if (detail.isEmpty())
                detail = error.isEmpty() ? QStringLiteral("exit code %1").arg(exitCode) : error;
            failUnansweredWork("process", detail, "process_exited");
        }
        emit turnFinished(true, false);
    } else if (!heard && !m_closed && m_error.isEmpty()) {
        // Started without a message and ended before saying anything: for a worktree start,
        // the repository's hook failed (its own words are on stderr).
        QString detail = m_stderr.trimmed();
        if (detail.isEmpty())
            detail = error.isEmpty() ? QStringLiteral("exit code %1").arg(exitCode) : error;
        m_error = {{"kind", startFailed ? "missing" : (m_spawnedWithWorktree ? "worktree" : "process")},
                   {"detail", detail}, {"command", QString()}, {"turnId", QString()}, {"retryable", true}};
    }
    m_turnOpen = false;
    m_startedSinceResult = false;
    m_queue.clear();
    m_outbox.clear();
    setPid(0);
    commitNow();
}

// ---- Commands, models and effort (ticket 275) ----

QStringList ClaudeLiveSession::hiddenCommands() const {
    const QJsonArray list = m_hasCommandList ? m_commandList : m_initialize.value("commands").toArray();
    return ClaudeCommands::hiddenNames(list, m_terminalCommands);
}

QVariantList ClaudeLiveSession::commands() const {
    const QJsonArray list = m_hasCommandList ? m_commandList : m_initialize.value("commands").toArray();
    return ClaudeCommands::entries(list, m_initialize.value("agents").toArray(), m_terminalCommands);
}

QVariantList ClaudeLiveSession::models() const {
    QVariantList out;
    for (const QJsonValue &item : m_initialize.value("models").toArray()) {
        const QJsonObject model = item.toObject();
        const QString value = str(model.value("value"));
        if (value.isEmpty())
            continue;
        QStringList efforts;
        if (model.value("supportsEffort").toBool())
            for (const QJsonValue &level : model.value("supportedEffortLevels").toArray())
                efforts << level.toString();
        out << QVariantMap{{"value", value},
                           {"name", !str(model.value("displayName")).isEmpty() ? str(model.value("displayName")) : value},
                           {"description", str(model.value("description"))},
                           {"resolvedModel", str(model.value("resolvedModel"))},
                           {"supportsEffort", !efforts.isEmpty()},
                           {"efforts", efforts}};
    }
    return out;
}

QString ClaudeLiveSession::modelValue() const {
    const QVariantList list = models();
    const QString wanted = !m_options.model.isEmpty() ? m_options.model : m_resolvedModel;
    if (wanted.isEmpty())
        return "default";
    for (const QVariant &item : list)
        if (item.toMap().value("value").toString() == wanted)
            return wanted;
    for (const QVariant &item : list) {
        const QVariantMap model = item.toMap();
        if (model.value("value").toString() != "default" && model.value("resolvedModel").toString() == wanted)
            return model.value("value").toString();
    }
    return wanted;
}

void ClaudeLiveSession::setModel(const QString &value) {
    const QString next = value == "default" ? QString() : value;
    if (next == m_options.model)
        return;
    m_options.model = next;
    if (!childAcceptsSettings()) {
        m_model.reset(next); // the next process starts with it
        m_resolvedModel.clear();
        emit changed();
        return;
    }
    QPointer<ClaudeProcess> process = m_process;
    QPointer<ClaudeLiveSession> self(this);
    const int seq = m_model.add(next);
    m_process->request("set_model", {{"model", next.isEmpty() ? QJsonValue(QJsonValue::Null) : QJsonValue(next)}},
                       [self, process, seq](const ClaudeControlReply &reply) {
        if (!self || !process || self->m_process != process)
            return;
        if (reply.ok) {
            // What the child runs now, even when a newer choice is still waiting: should that one
            // be refused, this is the model the picker has to name.
            const bool settled = self->m_model.accepted(seq);
            self->m_options.model = self->m_model.value();
            if (settled)
                self->m_resolvedModel = str(reply.response.value("model"));
            emit self->changed();
        } else if (reply.errorCode == "not_found" || reply.errorCode.startsWith("invalid")) {
            if (!self->m_model.refused(seq))
                return; // a newer choice answers for the picker
            self->m_options.model = self->m_model.value(); // it did not take it, and the old one is still in use
            emit self->settingRefused("model", reply.error);
            emit self->changed();
        } else if (reply.errorCode != "process_exited") {
            self->requestRestart();
        }
    });
    emit changed();
}

void ClaudeLiveSession::setEffort(const QString &level) {
    if (level == m_options.effort)
        return;
    m_options.effort = level;
    if (!childAcceptsSettings()) {
        m_effort.reset(level);
        emit changed();
        return;
    }
    QPointer<ClaudeProcess> process = m_process;
    QPointer<ClaudeLiveSession> self(this);
    const int seq = m_effort.add(level);
    m_process->request("apply_flag_settings", {{"settings", QJsonObject{{"effortLevel", level}}}},
                       [self, process, seq](const ClaudeControlReply &reply) {
        if (!self || !process || self->m_process != process)
            return;
        if (reply.ok) {
            self->m_effort.accepted(seq);
            self->m_options.effort = self->m_effort.value();
            emit self->changed();
            return;
        }
        if (reply.errorCode.startsWith("invalid")) {
            if (!self->m_effort.refused(seq))
                return;
            self->m_options.effort = self->m_effort.value();
            emit self->settingRefused("effort", reply.error);
            emit self->changed();
        } else if (reply.errorCode != "process_exited") {
            self->requestRestart();
        }
    });
    emit changed();
}

// A child that is starting already has its launch arguments, so a later choice must be asked of it
// too (the request waits in the process until it is up); no child, or one that is being replaced,
// takes the options from the next start.
bool ClaudeLiveSession::childAcceptsSettings() const {
    return m_process && !m_process->hasFinished() && !m_restarting;
}

void ClaudeLiveSession::requestRestart() {
    if (m_closed || m_restarting)
        return;
    if (m_turnOpen || !m_queue.isEmpty()) {
        m_restartPending = true; // after the turn, and the messages waiting for the next one
        return;
    }
    restartNow();
}

// A restart that waited for the turn and the queue goes ahead once both are over, whichever
// of them ended last (the result, or the CLI settling a withdrawn message).
void ClaudeLiveSession::startPendingRestart() {
    if (m_restartPending && !m_turnOpen && m_queue.isEmpty())
        restartNow();
}

void ClaudeLiveSession::restartNow() {
    m_restartPending = false;
    if (!m_process || m_process->hasFinished())
        return; // nothing is running: the next process starts with the new options
    m_restarting = true;
    ClaudeProcess *old = m_process;
    old->closeInput();
    QTimer::singleShot(4000, old, [old] {
        if (old->alive())
            old->terminate();
    });
    emit changed();
}

void ClaudeLiveSession::adoptSession(const QString &sessionId) {
    const QString previous = this->sessionId();
    m_resetSeen = false;
    m_options.sessionId = sessionId;
    emit sessionIdChanged(sessionId, previous);
    emit changed();
}
