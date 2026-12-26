#include "acpsession.h"

#include <QDateTime>
#include <QDir>
#include <QUuid>

#include "claudecommands.h"

namespace {

QString str(const QJsonValue &value) {
    return value.isString() ? value.toString() : QString();
}

// Only reading, searching and thinking may end without a question. Everything else, a kind this app does not know and a tool
// that says none included, must have been allowed here: a program that ran one without asking has not been made to ask.
bool needsPermission(const QString &kind) {
    return kind != "read" && kind != "search" && kind != "think";
}

QJsonObject outcome(const QString &optionId) {
    if (optionId.isEmpty())
        return {{"outcome", QJsonObject{{"outcome", "cancelled"}}}};
    return {{"outcome", QJsonObject{{"outcome", "selected"}, {"optionId", optionId}}}};
}

constexpr int kStderrKept = 2000;

} // namespace

AcpSession::AcpSession(const AcpLaunch &launch, ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent)
    : AgentSession(parent), m_launch(launch), m_conversation(conversation), m_options(options), m_sessionId(options.resumeId) {
    connect(&m_asks, &ClaudeAsks::reply, this, &AcpSession::onReply);
    connect(&m_asks, &ClaudeAsks::changed, this, &AcpSession::changed);
    if (!options.cwd.isEmpty() && m_conversation)
        m_conversation->setCwd(options.cwd);
}

AcpSession::~AcpSession() {
    close();
}

// ---- Writing ----

QString AcpSession::send(const QString &text, const QList<ClaudeImage> &images) {
    Outgoing message{QUuid::createUuid().toString(QUuid::WithoutBraces), text, images, false};
    m_error.clear();
    m_failed.clear();
    const bool idle = !m_turnOpen && m_outbox.isEmpty();
    if (idle && m_conversation) {
        m_conversation->addPrompt(message.uuid, text);
        m_conversation->setRunning(true);
        message.shown = true;
    }
    m_outbox << message;
    ensureProcess();
    pump();
    commit();
    return message.uuid;
}

QList<QPair<QString, QString>> AcpSession::retry() {
    QList<Outgoing> again = m_failed;
    m_failed.clear();
    m_error.clear();
    QList<QPair<QString, QString>> sent;
    for (const Outgoing &message : again)
        sent << qMakePair(send(message.text, message.images), message.text);
    return sent;
}

void AcpSession::interrupt() {
    if (!m_turnOpen || m_interrupted)
        return;
    m_interrupted = true;
    answerPendingAsks();
    if (m_client && m_client->alive())
        m_client->notify("session/cancel", {{"sessionId", m_sessionId}});
}

void AcpSession::removeQueued(const QString &uuid) {
    for (int i = 0; i < m_outbox.size(); ++i)
        if (m_outbox[i].uuid == uuid && !m_outbox[i].shown) {
            m_outbox.removeAt(i);
            commit();
            return;
        }
}

void AcpSession::close() {
    if (m_closed)
        return;
    m_closed = true;
    if (m_turnOpen)
        interrupt();
    answerPendingAsks();
    m_outbox.clear();
    if (m_client) {
        m_client->closeInput();
        m_client->terminate();
    }
}

void AcpSession::setHeld(bool held) {
    m_held = held;
    if (!held)
        pump();
}

void AcpSession::start() {
    if (m_error.value("turnId").toString().isEmpty())
        m_error.clear();
    ensureProcess();
    emit changed();
}

void AcpSession::prepare() {
    if (!m_client || !m_client->alive())
        ensureProcess();
}

// ---- State ----

QString AcpSession::state() const {
    if (!m_client)
        return QStringLiteral("none");
    if (m_client->hasFinished())
        return QStringLiteral("ended");
    if (!m_ready)
        return QStringLiteral("starting");
    return m_turnOpen ? QStringLiteral("running") : QStringLiteral("idle");
}

QVariantList AcpSession::queue() const {
    QVariantList out;
    for (const Outgoing &message : m_outbox)
        if (!message.shown)
            out << QVariantMap{{"uuid", message.uuid}, {"text", message.text}};
    return out;
}

QVariantList AcpSession::models() const {
    QVariantList out;
    for (const QVariant &item : m_modelList) {
        QVariantMap model = item.toMap();
        const bool current = model.value("value").toString() == m_model;
        QStringList efforts;
        if (current)
            for (const QString &level : m_effortValues)
                if (level != "default")
                    efforts << level;
        model.insert("supportsEffort", !efforts.isEmpty());
        model.insert("efforts", efforts);
        out << model;
    }
    return out;
}

void AcpSession::setPid(qint64 pid) {
    if (pid == m_pid)
        return;
    const qint64 previous = m_pid;
    m_pid = pid;
    emit pidChanged(pid, previous);
}

void AcpSession::commit() {
    if (m_conversation)
        m_conversation->commit();
    emit changed();
}

// ---- The process ----

void AcpSession::ensureProcess() {
    const bool running = m_client && !m_client->hasFinished() && !m_stopped.contains(m_client);
    if (m_closed || m_opening || running)
        return;
    if (m_client)
        m_client->deleteLater();
    m_ready = false;
    m_opening = true;
    m_interrupted = false;
    m_startedAtMs = QDateTime::currentMSecsSinceEpoch();
    const QString folder = m_options.cwd.isEmpty() ? QDir::homePath() : m_options.cwd;
    m_client = new AcpClient(m_launch.executable, m_launch.arguments, m_launch.environment, folder, this);
    AcpClient *client = m_client;
    // Only the process in use is heard: one that was stopped may still be saying its last words.
    connect(client, &AcpClient::started, this, [this, client](qint64 pid) {
        if (m_client == client) {
            setPid(pid);
            emit changed();
        }
    });
    connect(client, &AcpClient::request, this, [this, client](const QJsonValue &id, const QString &method, const QJsonObject &params) {
        if (m_client == client && !m_stopped.contains(client))
            onRequest(id, method, params);
        else
            client->respond(id, outcome({}));
    });
    connect(client, &AcpClient::notification, this, [this, client](const QString &method, const QJsonObject &params) {
        if (m_client == client && !m_stopped.contains(client))
            onNotification(method, params);
    });
    connect(client, &AcpClient::finished, this,
            [this, client](int code, const QString &error) { onFinished(client, code, error); });
    connect(client, &AcpClient::stderrText, this, [this, client](const QString &text) {
        if (m_client == client)
            m_stderr = (m_stderr + text).right(kStderrKept);
    });
    m_stderr.clear();
    QPointer<AcpSession> self(this);
    client->call("initialize",
                 {{"protocolVersion", 1},
                  {"clientCapabilities", QJsonObject()},
                  {"clientInfo", QJsonObject{{"name", "candeia"}, {"title", "Candeia"}, {"version", "1"}}}},
                 [self, client](const QJsonValue &result, const QJsonObject &error) {
                     if (self && self->m_client == client)
                         self->onInitialized(result, error);
                 });
    emit changed();
}

void AcpSession::onInitialized(const QJsonValue &result, const QJsonObject &error) {
    if (!error.isEmpty()) {
        if (error.value("code").toInt() == -1)
            return; // the process ended: onFinished says it
        fail("other", str(error.value("message")), "initialize_failed");
        stopProcess();
        return;
    }
    const QJsonObject body = result.toObject();
    m_version = str(body.value("agentInfo").toObject().value("version"));
    m_capabilities = body.value("agentCapabilities").toObject();
    if (m_launch.versionServes && !m_launch.versionServes(m_version)) {
        fail("version", m_version, "version_unsupported", false);
        stopProcess();
        return;
    }
    openSession();
}

void AcpSession::openSession() {
    const QString folder = m_options.cwd.isEmpty() ? QDir::homePath() : m_options.cwd;
    if (!m_launch.gate) {
        // A program that cannot be checked is not opened (ADR 0089): the check is not optional.
        fail("permission", QStringLiteral("no-check"), "permission_unchecked", false);
        stopProcess();
        return;
    }
    QPointer<AcpSession> self(this);
    AcpClient *client = m_client;
    m_launch.gate(folder, [self, client](const QString &reason) {
        if (!self || self->m_client != client || self->m_closed)
            return;
        if (!reason.isEmpty()) {
            self->fail("permission", reason, "permission_unchecked", false);
            self->stopProcess();
            return;
        }
        const bool resume = !self->m_sessionId.isEmpty();
        // A conversation that already shows the history does not get it again: `session/resume` when the program has it, else
        // `session/load` with its replay thrown away.
        const bool known = self->m_conversation && self->m_conversation->turnCount() > 0;
        QString method = "session/new";
        if (resume) {
            const bool canResume = self->m_capabilities.value("sessionCapabilities").toObject().contains("resume");
            method = known && canResume ? "session/resume" : "session/load";
        }
        self->m_replaying = method == "session/load";
        self->m_dropReplay = self->m_replaying && known;
        QJsonObject params{{"cwd", self->m_options.cwd.isEmpty() ? QDir::homePath() : self->m_options.cwd}, {"mcpServers", QJsonArray()}};
        if (resume)
            params.insert("sessionId", self->m_sessionId);
        client->call(method, params, [self, client, method](const QJsonValue &result, const QJsonObject &error) {
            if (self && self->m_client == client)
                self->onSessionOpened(method, result, error);
        });
    });
}

void AcpSession::onSessionOpened(const QString &method, const QJsonValue &result, const QJsonObject &error) {
    m_opening = false;
    if (m_replaying) {
        flushReplayPrompt();
        endReplayTurn();
        m_replaying = false;
        m_dropReplay = false;
    }
    if (!error.isEmpty()) {
        const int code = error.value("code").toInt();
        if (code == -1)
            return; // the process ended: onFinished says it
        const QString message = str(error.value("message"));
        if (m_launch.isAuthError && m_launch.isAuthError(code, message))
            fail("auth", message, "auth_required");
        else if (method != "session/new")
            fail("notFound", message, "session_not_found", false);
        else
            fail("other", message, "session_failed");
        stopProcess();
        return;
    }
    const QJsonObject body = result.toObject();
    const QString opened = str(body.value("sessionId"));
    if (!opened.isEmpty())
        m_sessionId = opened;
    applyConfig(body.value("configOptions").toArray());
    m_ready = true;
    m_error.clear();
    const bool first = !m_confirmed;
    m_confirmed = true;
    // What was chosen before the session existed (a model of the project's last chat, an effort) goes in now.
    if (!m_options.model.isEmpty() && m_options.model != m_model)
        setConfigOption(m_modelId, m_options.model, "model");
    if (!m_options.effort.isEmpty() && m_effortId.size() && m_options.effort != m_effort)
        setConfigOption(m_effortId, m_options.effort, "effort");
    emit initialized();
    if (first)
        emit sessionConfirmed(m_sessionId);
    pump();
    commit();
}

void AcpSession::applyConfig(const QJsonArray &options) {
    QString effortId;
    QStringList effortValues;
    QString effort;
    for (const QJsonValue &value : options) {
        const QJsonObject option = value.toObject();
        const QString category = str(option.value("category"));
        const QString id = str(option.value("id"));
        const QJsonArray choices = option.value("options").toArray();
        if (category == "model" || id == "model") {
            m_modelId = id;
            m_model = str(option.value("currentValue"));
            m_modelList.clear();
            for (const QJsonValue &choice : choices) {
                const QJsonObject item = choice.toObject();
                // A group of models: its members are the models.
                const QJsonArray members = item.contains("options") ? item.value("options").toArray() : QJsonArray{item};
                for (const QJsonValue &member : members) {
                    const QJsonObject model = member.toObject();
                    const QString name = str(model.value("value"));
                    if (name.isEmpty())
                        continue;
                    m_modelList << QVariantMap{{"value", name},
                                               {"name", str(model.value("name")).isEmpty() ? name : str(model.value("name"))},
                                               {"description", str(model.value("description"))},
                                               {"resolvedModel", name},
                                               {"supportsEffort", false},
                                               {"efforts", QStringList()}};
                }
            }
            if (m_pendingModel == m_model)
                m_pendingModel.clear();
        } else if (category == "thought_level" || id == "effort") {
            effortId = id;
            effort = str(option.value("currentValue"));
            for (const QJsonValue &choice : choices)
                effortValues << str(choice.toObject().value("value"));
        }
        // The mode (build, plan) is not offered: what the app lets the program do is decided in the configuration it sends.
    }
    m_effortId = effortId;
    m_effortValues = effortValues;
    m_effort = effort == "default" ? QString() : effort;
}

void AcpSession::setConfigOption(const QString &configId, const QString &value, const QString &what) {
    if (!m_client || !m_client->alive() || configId.isEmpty() || m_sessionId.isEmpty())
        return;
    QPointer<AcpSession> self(this);
    AcpClient *client = m_client;
    client->call("session/set_config_option", {{"sessionId", m_sessionId}, {"configId", configId}, {"value", value}},
                 [self, client, what](const QJsonValue &result, const QJsonObject &error) {
                     if (!self || self->m_client != client)
                         return;
                     if (what == "model")
                         self->m_pendingModel.clear();
                     if (!error.isEmpty()) {
                         if (error.value("code").toInt() != -1)
                             emit self->settingRefused(what, str(error.value("message")));
                     } else {
                         self->applyConfig(result.toObject().value("configOptions").toArray());
                     }
                     emit self->changed();
                 });
}

void AcpSession::setModel(const QString &value) {
    if (value.isEmpty() || value == modelValue())
        return;
    m_options.model = value;
    if (!m_ready) {
        m_pendingModel = value; // goes in when the session opens
        emit changed();
        return;
    }
    m_pendingModel = value;
    setConfigOption(m_modelId, value, "model");
    emit changed();
}

void AcpSession::setEffort(const QString &level) {
    m_options.effort = level;
    if (!m_ready) {
        m_effort = level;
        emit changed();
        return;
    }
    if (m_effortId.isEmpty())
        return;
    setConfigOption(m_effortId, level.isEmpty() ? QStringLiteral("default") : level, "effort");
}

// ---- A turn ----

void AcpSession::pump() {
    if (m_closed || m_held || m_turnOpen || !m_ready || m_outbox.isEmpty())
        return;
    beginTurn(m_outbox.takeFirst());
}

void AcpSession::beginTurn(Outgoing message) {
    m_turnOpen = true;
    m_interrupted = false;
    m_current = message;
    m_turnId = message.uuid;
    m_turnStartedMs = QDateTime::currentMSecsSinceEpoch();
    if (m_conversation) {
        if (!message.shown)
            m_conversation->addPrompt(message.uuid, message.text);
        const int slash = m_model.indexOf('/');
        if (slash > 0)
            m_conversation->setAnsweredBy(m_model.left(slash), m_model.mid(slash + 1));
        m_conversation->setRunning(true);
    }
    QJsonArray blocks;
    for (const ClaudeImage &image : message.images)
        blocks << QJsonObject{{"type", "image"}, {"mimeType", image.mediaType}, {"data", QString::fromLatin1(image.data.toBase64())}};
    blocks << QJsonObject{{"type", "text"}, {"text", message.text}};
    QPointer<AcpSession> self(this);
    AcpClient *client = m_client;
    client->call("session/prompt", {{"sessionId", m_sessionId}, {"prompt", blocks}},
                 [self, client](const QJsonValue &result, const QJsonObject &error) {
                     if (self && self->m_client == client)
                         self->onPromptResult(result, error);
                 });
    commit();
}

void AcpSession::onPromptResult(const QJsonValue &result, const QJsonObject &error) {
    if (!m_turnOpen)
        return;
    if (!m_thought.isEmpty()) {
        m_conversation->addThought(m_thought);
        m_thought.clear();
    }
    if (!error.isEmpty()) {
        const int code = error.value("code").toInt();
        if (code == -1)
            return; // the process ended: onFinished says it
        const QString message = str(error.value("message"));
        if (m_launch.isAuthError && m_launch.isAuthError(code, message))
            fail("auth", message, "auth_required");
        else
            fail("request", message, "request_failed");
        pump();
        return;
    }
    const QJsonObject body = result.toObject();
    const QString stop = str(body.value("stopReason"));
    const QJsonObject tokens = body.value("usage").toObject();
    const qint64 durationMs = QDateTime::currentMSecsSinceEpoch() - m_turnStartedMs;
    m_usage = {{"inputTokens", tokens.value("inputTokens").toInteger()},
               {"outputTokens", tokens.value("outputTokens").toInteger()},
               {"cacheReadTokens", tokens.value("cachedReadTokens").toInteger()},
               {"cacheCreationTokens", tokens.value("cachedWriteTokens").toInteger()},
               {"contextTokens", m_contextUsed},
               {"contextWindow", m_contextWindow},
               {"costUsd", 0.0},
               {"totalCostUsd", m_cost},
               {"durationMs", durationMs},
               {"model", m_model}};
    m_turnOpen = false;
    m_conversation->sealAnswer();
    ClaudeConversation::TurnEnd end;
    end.interrupted = stop == "cancelled";
    end.failed = stop == "refusal";
    end.errorCode = end.failed ? QStringLiteral("refusal") : QString();
    end.durationMs = durationMs;
    end.usage = m_usage;
    m_conversation->endTurn(end);
    m_conversation->setRunning(m_turnOpen || !m_outbox.isEmpty());
    m_asks.cancelAll();
    answerPendingAsks();
    m_failed.clear();
    if (end.failed)
        m_error = {{"kind", "request"}, {"detail", QStringLiteral("The program refused the request.")}, {"command", QString()},
                   {"turnId", m_turnId}, {"retryable", true}};
    commit();
    emit turnFinished(end.failed, end.interrupted);
    pump();
}

void AcpSession::fail(const QString &kind, const QString &detail, const QString &errorCode, bool retryable) {
    const bool hadTurn = m_turnOpen;
    m_opening = false;
    QString turnId;
    if (hadTurn) {
        m_turnOpen = false;
        m_conversation->sealAnswer();
        ClaudeConversation::TurnEnd end;
        end.failed = true;
        end.errorCode = errorCode;
        end.durationMs = QDateTime::currentMSecsSinceEpoch() - m_turnStartedMs;
        m_conversation->endTurn(end);
        m_failed << m_current;
        turnId = m_current.uuid;
    }
    // What never started is drawn as failed turns behind it, and sent again, in order, by "try again".
    const QList<Outgoing> waiting = m_outbox;
    m_outbox.clear();
    for (const Outgoing &message : waiting) {
        if (!message.shown)
            m_conversation->addPrompt(message.uuid, message.text);
        m_conversation->failLastTurn(errorCode);
        m_failed << message;
        if (turnId.isEmpty())
            turnId = message.uuid;
    }
    m_conversation->setRunning(false);
    m_error = {{"kind", kind},
               {"detail", detail},
               {"command", kind == "auth" ? m_launch.loginCommand : QString()},
               {"turnId", turnId},
               {"retryable", retryable && !m_failed.isEmpty()}};
    answerPendingAsks();
    m_asks.cancelAll();
    commit();
    if (hadTurn)
        emit turnFinished(true, false);
}

void AcpSession::stopProcess() {
    if (!m_client)
        return;
    if (!m_stopped.contains(m_client))
        m_stopped << m_client;
    m_client->closeInput();
    m_client->terminate();
}

void AcpSession::onFinished(AcpClient *client, int exitCode, const QString &error) {
    Q_UNUSED(exitCode)
    const bool wasStopped = m_stopped.contains(client);
    m_stopped.removeAll(client);
    m_stopped.removeAll(nullptr);
    if (client != m_client)
        return; // a process that was already replaced
    const bool wasOpening = m_opening;
    setPid(0);
    m_ready = false;
    m_opening = false;
    m_asked.clear();
    m_asks.cancelAll();
    if (m_closed || wasStopped) {
        m_turnOpen = false;
        if (m_conversation)
            m_conversation->setRunning(false);
        commit();
        return;
    }
    const bool unanswered = m_turnOpen || !m_outbox.isEmpty();
    const bool missing = client->startFailed();
    if (unanswered || missing || wasOpening)
        fail(missing ? "missing" : "process", error.isEmpty() ? m_stderr.trimmed() : error, missing ? "missing" : "process_exited");
    commit();
}

// ---- What the program tells ----

void AcpSession::onNotification(const QString &method, const QJsonObject &params) {
    if (method != "session/update")
        return;
    const QString session = str(params.value("sessionId"));
    if (!m_sessionId.isEmpty() && !session.isEmpty() && session != m_sessionId)
        return;
    onUpdate(params.value("update").toObject());
}

void AcpSession::flushReplayPrompt() {
    if (m_replayUser.isEmpty())
        return;
    if (m_conversation) {
        m_conversation->addPrompt(QStringLiteral("history-%1").arg(++m_replayCounter), m_replayUser);
        m_conversation->setRunning(false);
    }
    m_replayUser.clear();
    m_replayTurnOpen = true;
}

void AcpSession::endReplayTurn() {
    if (!m_replayTurnOpen || !m_conversation)
        return;
    if (!m_thought.isEmpty()) {
        m_conversation->addThought(m_thought);
        m_thought.clear();
    }
    m_conversation->sealAnswer();
    m_conversation->endTurn(ClaudeConversation::TurnEnd{});
    m_replayTurnOpen = false;
}

void AcpSession::onUpdate(const QJsonObject &update) {
    if (!m_conversation)
        return;
    const QString kind = str(update.value("sessionUpdate"));
    if (m_replaying && m_dropReplay)
        return;
    if (kind == "user_message_chunk") {
        if (!m_replaying)
            return; // what the person typed here is already a turn
        if (m_replayUser.isEmpty())
            endReplayTurn();
        m_replayUser += str(update.value("content").toObject().value("text"));
        return;
    }
    if (m_replaying)
        flushReplayPrompt();
    if (kind == "agent_message_chunk") {
        if (!m_thought.isEmpty()) {
            m_conversation->addThought(m_thought);
            m_thought.clear();
        }
        m_conversation->streamAnswer(str(update.value("content").toObject().value("text")));
    } else if (kind == "agent_thought_chunk") {
        m_thought += str(update.value("content").toObject().value("text"));
    } else if (kind == "tool_call") {
        if (!m_thought.isEmpty()) {
            m_conversation->addThought(m_thought);
            m_thought.clear();
        }
        toolStarted(update);
    } else if (kind == "tool_call_update") {
        toolUpdated(update);
    } else if (kind == "usage_update") {
        m_contextUsed = update.value("used").toInteger();
        m_contextWindow = update.value("size").toInteger();
    } else if (kind == "available_commands_update") {
        QJsonArray list;
        for (const QJsonValue &value : update.value("availableCommands").toArray()) {
            const QJsonObject command = value.toObject();
            list << QJsonObject{{"name", command.value("name")},
                                {"description", command.value("description")},
                                {"argumentHint", str(command.value("input").toObject().value("hint"))}};
        }
        m_commands = ClaudeCommands::entries(list, QJsonArray());
    } else if (kind == "config_option_update") {
        applyConfig(update.value("configOptions").toArray());
    } else {
        return; // plans, mode changes: nothing the screen draws
    }
    commit();
}

void AcpSession::toolStarted(const QJsonObject &call) {
    const QString id = str(call.value("toolCallId"));
    if (id.isEmpty())
        return;
    const QString kind = str(call.value("kind"));
    m_toolKinds.insert(id, kind);
    m_conversation->startTool(agentToolEntry(id, str(call.value("name")), kind, str(call.value("title")), call.value("rawInput").toObject(),
                                             call.value("content").toArray(), m_options.cwd));
    const QString status = str(call.value("status"));
    if (status == "completed" || status == "failed")
        toolUpdated(call);
}

void AcpSession::toolUpdated(const QJsonObject &call) {
    const QString id = str(call.value("toolCallId"));
    if (id.isEmpty())
        return;
    const QString given = str(call.value("kind"));
    if (!given.isEmpty())
        m_toolKinds.insert(id, given);
    const QString kind = m_toolKinds.value(id);
    if (!m_conversation->hasTool(id))
        m_conversation->startTool(agentToolEntry(id, str(call.value("name")), kind, str(call.value("title")),
                                                 call.value("rawInput").toObject(), call.value("content").toArray(), m_options.cwd));
    const QString status = str(call.value("status"));
    if (status != "completed" && status != "failed") {
        // Its arguments come with the first update: what the row says follows them.
        if (!call.value("rawInput").toObject().isEmpty() || !str(call.value("title")).isEmpty())
            m_conversation->refreshTool(agentToolEntry(id, str(call.value("name")), kind, str(call.value("title")),
                                                       call.value("rawInput").toObject(), call.value("content").toArray(), m_options.cwd));
        return;
    }
    if (m_completed.contains(id))
        return;
    m_completed.insert(id);
    // The program is trusted to have asked, but it is checked: a tool that changes things and ends fine without the person having
    // allowed it here means the program did not ask (a rule of its own beat ours). Nothing more is written to it.
    if (status == "completed" && !m_replaying && needsPermission(kind) && !m_allowedCalls.contains(id)) {
        const QString detail = str(call.value("title")).isEmpty() ? kind : str(call.value("title"));
        m_conversation->finishTool(id, true, {});
        fail("ranUnasked", detail, "permission_unasked", false);
        stopProcess();
        return;
    }
    m_conversation->finishTool(id, status == "failed", agentToolResult(kind, call.value("content").toArray(), call.value("rawOutput"), true));
}

// ---- What the program asks ----

void AcpSession::onRequest(const QJsonValue &id, const QString &method, const QJsonObject &params) {
    if (method == "session/request_permission") {
        onPermission(id, params);
        return;
    }
    // The app offers the program no files and no terminal of its own.
    m_client->respondError(id, -32601, QStringLiteral("Method not found: ") + method);
}

void AcpSession::onPermission(const QJsonValue &id, const QJsonObject &params) {
    const QJsonObject call = params.value("toolCall").toObject();
    Ask ask;
    ask.rpcId = id;
    ask.toolCallId = str(call.value("toolCallId"));
    for (const QJsonValue &value : params.value("options").toArray()) {
        const QJsonObject option = value.toObject();
        const QString kind = str(option.value("kind"));
        // Only "once" is ever taken: an "always" option is a rule that outlives this question, which the app does not write.
        if (kind == "allow_once" && ask.allowOption.isEmpty())
            ask.allowOption = str(option.value("optionId"));
        else if (kind == "reject_once" && ask.rejectOption.isEmpty())
            ask.rejectOption = str(option.value("optionId"));
    }
    if (m_closed || !m_turnOpen || ask.toolCallId.isEmpty() || (ask.allowOption.isEmpty() && ask.rejectOption.isEmpty())) {
        m_client->respond(id, outcome({}));
        return;
    }
    const QString kind = str(call.value("kind"));
    m_toolKinds.insert(ask.toolCallId, kind);
    const TraceEntry entry = agentToolEntry(ask.toolCallId, str(call.value("name")), kind, str(call.value("title")),
                                            call.value("rawInput").toObject(), call.value("content").toArray(), m_options.cwd);
    const QString card = QStringLiteral("acp-%1").arg(++m_cardCounter);
    m_asked.insert(card, ask);
    if (!m_asks.askPermission(card, entry.label, entry, str(call.value("title")), m_turnId)) {
        m_asked.remove(card);
        m_client->respond(id, outcome({}));
    }
}

void AcpSession::onReply(const QString &requestId, const QJsonObject &body) {
    const auto it = m_asked.find(requestId);
    if (it == m_asked.end())
        return;
    const Ask ask = it.value();
    m_asked.erase(it);
    if (!m_client || !m_client->alive())
        return;
    QString option;
    if (body.value("behavior").toString() == "allow") {
        option = ask.allowOption; // "" (nothing to allow with) is a cancel: never an allow by another name
        if (!option.isEmpty())
            m_allowedCalls.insert(ask.toolCallId);
    } else {
        option = ask.rejectOption;
    }
    m_client->respond(ask.rpcId, outcome(option));
}

void AcpSession::answerPendingAsks() {
    if (m_client && m_client->alive())
        for (auto it = m_asked.cbegin(); it != m_asked.cend(); ++it)
            m_client->respond(it.value().rpcId, outcome({}));
    m_asked.clear();
    m_asks.cancelAll();
}
