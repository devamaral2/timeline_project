#include "codexsession.h"

#include <QDateTime>
#include <QDir>
#include <QUuid>

#include "codexpolicy.h"

namespace {

QString str(const QJsonValue &value) {
    return value.isString() ? value.toString() : QString();
}

constexpr int kStderrKept = 2000;
constexpr int kTextKept = 6000;

QString clipped(const QString &text) {
    return text.size() <= kTextKept ? text : text.left(kTextKept) + QStringLiteral("\n...");
}

// The reasoning levels the app offers: not `ultra`, which hands the task to other agents (they ask on their own and are refused).
bool offeredEffort(const QString &level) {
    return !level.isEmpty() && level != "ultra";
}

} // namespace

CodexSession::CodexSession(const CodexLaunch &launch, ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent)
    : AgentSession(parent), m_launch(launch), m_conversation(conversation), m_options(options), m_threadId(options.resumeId),
      m_model(options.model), m_effort(options.effort) {
    connect(&m_asks, &ClaudeAsks::reply, this, &CodexSession::onReply);
    connect(&m_asks, &ClaudeAsks::changed, this, &CodexSession::changed);
    if (!options.cwd.isEmpty() && m_conversation)
        m_conversation->setCwd(options.cwd);
}

CodexSession::~CodexSession() {
    close();
}

// ---- Writing ----

QString CodexSession::send(const QString &text, const QList<ClaudeImage> &images) {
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

QList<QPair<QString, QString>> CodexSession::retry() {
    QList<Outgoing> again = m_failed;
    m_failed.clear();
    m_error.clear();
    QList<QPair<QString, QString>> sent;
    for (const Outgoing &message : again)
        sent << qMakePair(send(message.text, message.images), message.text);
    return sent;
}

void CodexSession::interrupt() {
    if (!m_turnOpen || m_interrupted)
        return;
    m_interrupted = true;
    answerPendingAsks();
    sendInterrupt();
}

void CodexSession::sendInterrupt() {
    if (!m_interrupted || m_interruptSent || m_codexTurnId.isEmpty() || !m_client || !m_client->alive())
        return;
    m_interruptSent = true;
    m_client->call("turn/interrupt", {{"threadId", m_threadId}, {"turnId", m_codexTurnId}});
}

void CodexSession::removeQueued(const QString &uuid) {
    for (int i = 0; i < m_outbox.size(); ++i)
        if (m_outbox[i].uuid == uuid && !m_outbox[i].shown) {
            m_outbox.removeAt(i);
            commit();
            return;
        }
}

void CodexSession::close() {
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

void CodexSession::setHeld(bool held) {
    m_held = held;
    if (!held)
        pump();
}

void CodexSession::start() {
    if (m_error.value("turnId").toString().isEmpty())
        m_error.clear();
    ensureProcess();
    emit changed();
}

void CodexSession::prepare() {
    if (!m_client || !m_client->alive())
        ensureProcess();
}

// ---- State ----

QString CodexSession::state() const {
    if (!m_client)
        return QStringLiteral("none");
    if (m_client->hasFinished())
        return QStringLiteral("ended");
    if (!m_ready)
        return QStringLiteral("starting");
    return m_turnOpen ? QStringLiteral("running") : QStringLiteral("idle");
}

QVariantList CodexSession::queue() const {
    QVariantList out;
    for (const Outgoing &message : m_outbox)
        if (!message.shown)
            out << QVariantMap{{"uuid", message.uuid}, {"text", message.text}};
    return out;
}

QVariantList CodexSession::models() const {
    QVariantList out;
    for (const QVariant &item : m_modelList) {
        QVariantMap model = item.toMap();
        QStringList efforts;
        if (model.value("value").toString() == m_model)
            efforts = m_efforts.value(m_model);
        model.insert("supportsEffort", !efforts.isEmpty());
        model.insert("efforts", efforts);
        out << model;
    }
    return out;
}

void CodexSession::setModel(const QString &value) {
    if (value.isEmpty() || value == m_model)
        return;
    m_model = value;
    m_options.model = value;
    // The effort of the old model may not exist in the new one.
    if (!m_efforts.value(value).contains(m_effort) && m_ready)
        m_effort.clear();
    emit changed(); // goes in with the next turn
}

void CodexSession::setEffort(const QString &level) {
    m_effort = level;
    m_options.effort = level;
    emit changed();
}

void CodexSession::setPid(qint64 pid) {
    if (pid == m_pid)
        return;
    const qint64 previous = m_pid;
    m_pid = pid;
    emit pidChanged(pid, previous);
}

void CodexSession::commit() {
    if (m_conversation)
        m_conversation->commit();
    emit changed();
}

// ---- The process ----

void CodexSession::ensureProcess() {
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
            client->respondError(id, -32000, QStringLiteral("refused"));
    });
    connect(client, &AcpClient::notification, this, [this, client](const QString &method, const QJsonObject &params) {
        if (m_client == client && !m_stopped.contains(client))
            onNotification(method, params);
    });
    connect(client, &AcpClient::finished, this, [this, client](int code, const QString &error) { onFinished(client, code, error); });
    connect(client, &AcpClient::stderrText, this, [this, client](const QString &text) {
        if (m_client == client)
            m_stderr = (m_stderr + text).right(kStderrKept);
    });
    m_stderr.clear();
    QPointer<CodexSession> self(this);
    client->call("initialize",
                 {{"clientInfo", QJsonObject{{"name", "candeia"}, {"title", "Candeia"}, {"version", "1"}}}, {"capabilities", QJsonObject()}},
                 [self, client](const QJsonValue &result, const QJsonObject &error) {
                     if (self && self->m_client == client)
                         self->onInitialized(result, error);
                 });
    emit changed();
}

void CodexSession::onInitialized(const QJsonValue &result, const QJsonObject &error) {
    if (!error.isEmpty()) {
        if (error.value("code").toInt() == -1)
            return; // the process ended: onFinished says it
        fail("other", str(error.value("message")), "initialize_failed");
        stopProcess();
        return;
    }
    m_version = codex::versionFromUserAgent(str(result.toObject().value("userAgent")));
    if (!codex::versionServes(m_version)) {
        // A version that is older than the proven ones needs an update; one that is newer was not tried.
        fail(codex::versionIsOlder(m_version) ? "outdated" : "version", m_version, "version_unsupported", false);
        stopProcess();
        return;
    }
    m_client->notify("initialized", {});
    const QString folder = m_options.cwd.isEmpty() ? QDir::homePath() : m_options.cwd;
    if (!m_launch.rulesGate) {
        // A program that cannot be checked is not opened (ADR 0089): the check is not optional.
        fail("permission", QStringLiteral("no-check"), "permission_unchecked", false);
        stopProcess();
        return;
    }
    if (const QString reason = m_launch.rulesGate(folder); !reason.isEmpty()) {
        fail("permission", reason, "permission_unchecked", false);
        stopProcess();
        return;
    }
    checkAccount();
}

// Each check asks the program itself, and an answer that cannot be read is a refusal to open.
void CodexSession::checkAccount() {
    QPointer<CodexSession> self(this);
    AcpClient *client = m_client;
    client->call("account/read", {{"refreshToken", false}}, [self, client](const QJsonValue &result, const QJsonObject &error) {
        if (!self || self->m_client != client || self->m_closed)
            return;
        if (!error.isEmpty()) {
            if (error.value("code").toInt() != -1) {
                self->fail("other", str(error.value("message")), "account_failed");
                self->stopProcess();
            }
            return;
        }
        const QJsonObject body = result.toObject();
        // No account, and the provider wants one: the person signs in with the program's own command. Nothing of the account is kept.
        if (body.value("account").isNull() && body.value("requiresOpenaiAuth").toBool()) {
            self->fail("auth", QString(), "auth_required");
            self->stopProcess();
            return;
        }
        self->checkConfig();
    });
}

void CodexSession::checkConfig() {
    QPointer<CodexSession> self(this);
    AcpClient *client = m_client;
    const QString folder = m_options.cwd.isEmpty() ? QDir::homePath() : m_options.cwd;
    client->call("config/read", {{"includeLayers", false}, {"cwd", folder}}, [self, client](const QJsonValue &result, const QJsonObject &error) {
        if (!self || self->m_client != client || self->m_closed)
            return;
        if (!error.isEmpty()) {
            if (error.value("code").toInt() != -1) {
                self->fail("permission", QStringLiteral("unreadable"), "permission_unchecked", false);
                self->stopProcess();
            }
            return;
        }
        if (const QString reason = codex::mcpReason(result.toObject().value("config").toObject()); !reason.isEmpty()) {
            self->fail("permission", reason, "permission_unchecked", false);
            self->stopProcess();
            return;
        }
        self->checkHooks();
    });
}

void CodexSession::checkHooks() {
    QPointer<CodexSession> self(this);
    AcpClient *client = m_client;
    const QString folder = m_options.cwd.isEmpty() ? QDir::homePath() : m_options.cwd;
    client->call("hooks/list", {{"cwds", QJsonArray{folder}}}, [self, client](const QJsonValue &result, const QJsonObject &error) {
        if (!self || self->m_client != client || self->m_closed)
            return;
        if (!error.isEmpty()) {
            if (error.value("code").toInt() != -1) {
                self->fail("permission", QStringLiteral("unreadable"), "permission_unchecked", false);
                self->stopProcess();
            }
            return;
        }
        if (const QString reason = codex::hooksReason(result.toObject()); !reason.isEmpty()) {
            self->fail("permission", reason, "permission_unchecked", false);
            self->stopProcess();
            return;
        }
        self->openThread();
    });
}

void CodexSession::openThread() {
    const QString folder = m_options.cwd.isEmpty() ? QDir::homePath() : m_options.cwd;
    const bool resume = !m_threadId.isEmpty();
    const QString method = resume ? QStringLiteral("thread/resume") : QStringLiteral("thread/start");
    const QJsonObject params = resume ? codex::threadResumeParams(m_threadId, folder, m_model) : codex::threadStartParams(folder, m_model);
    QPointer<CodexSession> self(this);
    AcpClient *client = m_client;
    client->call(method, params, [self, client, method](const QJsonValue &result, const QJsonObject &error) {
        if (self && self->m_client == client)
            self->onThreadOpened(method, result, error);
    });
}

void CodexSession::onThreadOpened(const QString &method, const QJsonValue &result, const QJsonObject &error) {
    if (!error.isEmpty()) {
        const int code = error.value("code").toInt();
        if (code == -1)
            return; // the process ended: onFinished says it
        const QString message = str(error.value("message"));
        if (method == "thread/resume")
            fail("notFound", message, "session_not_found", false);
        else
            fail("other", message, "session_failed");
        stopProcess();
        return;
    }
    const QJsonObject body = result.toObject();
    // The program says what is in force: only the policy of the app is accepted, whatever a setting of the machine said.
    if (const QString reason = codex::echoReason(body); !reason.isEmpty()) {
        fail("permission", reason, "permission_unchecked", false);
        stopProcess();
        return;
    }
    const QJsonObject thread = body.value("thread").toObject();
    const QString opened = str(thread.value("id"));
    if (!opened.isEmpty())
        m_threadId = opened;
    m_provider = str(body.value("modelProvider"));
    if (m_model.isEmpty())
        m_model = str(body.value("model"));
    if (m_effort.isEmpty())
        m_effort = str(body.value("reasoningEffort"));
    const bool known = m_conversation && m_conversation->turnCount() > 0;
    if (method == "thread/resume" && !known)
        replayHistory(thread.value("turns").toArray());
    loadModels();
}

void CodexSession::loadModels() {
    QPointer<CodexSession> self(this);
    AcpClient *client = m_client;
    client->call("model/list", {{"includeHidden", false}}, [self, client](const QJsonValue &result, const QJsonObject &error) {
        if (!self || self->m_client != client || self->m_closed)
            return;
        if (error.isEmpty()) {
            self->m_modelList.clear();
            self->m_efforts.clear();
            for (const QJsonValue &value : result.toObject().value("data").toArray()) {
                const QJsonObject model = value.toObject();
                if (model.value("hidden").toBool())
                    continue;
                const QString name = str(model.value("model"));
                if (name.isEmpty())
                    continue;
                QStringList efforts;
                for (const QJsonValue &level : model.value("supportedReasoningEfforts").toArray()) {
                    const QString text = str(level.toObject().value("reasoningEffort"));
                    if (offeredEffort(text))
                        efforts << text;
                }
                self->m_efforts.insert(name, efforts);
                const QString shown = str(model.value("displayName"));
                self->m_modelList << QVariantMap{{"value", name},
                                                 {"name", shown.isEmpty() ? name : shown},
                                                 {"description", str(model.value("description"))},
                                                 {"resolvedModel", name},
                                                 {"supportsEffort", false},
                                                 {"efforts", QStringList()}};
                if (self->m_model.isEmpty() && model.value("isDefault").toBool())
                    self->m_model = name;
            }
        }
        // A model the list does not have (the program's own choice, a custom provider) is still the one in use.
        self->becomeReady();
    });
}

void CodexSession::becomeReady() {
    m_opening = false;
    m_ready = true;
    m_error.clear();
    const bool first = !m_confirmed;
    m_confirmed = true;
    emit initialized();
    if (first)
        emit sessionConfirmed(m_threadId);
    pump();
    commit();
}

// What an earlier conversation shows when it is opened again: the turns Codex keeps, drawn as turns, not reported again.
void CodexSession::replayHistory(const QJsonArray &turns) {
    if (!m_conversation)
        return;
    int counter = 0;
    for (const QJsonValue &value : turns) {
        const QJsonObject turn = value.toObject();
        QString prompt;
        for (const QJsonValue &item : turn.value("items").toArray()) {
            const QJsonObject object = item.toObject();
            if (str(object.value("type")) != "userMessage")
                continue;
            for (const QJsonValue &part : object.value("content").toArray())
                prompt += str(part.toObject().value("text"));
        }
        m_conversation->addPrompt(QStringLiteral("history-%1").arg(++counter), prompt);
        m_conversation->setRunning(false);
        for (const QJsonValue &item : turn.value("items").toArray()) {
            const QJsonObject object = item.toObject();
            const QString type = str(object.value("type"));
            if (type == "agentMessage") {
                m_conversation->streamAnswer(str(object.value("text")));
            } else if (type == "reasoning") {
                QString text;
                for (const QJsonValue &part : object.value("summary").toArray())
                    text += part.isString() ? part.toString() : str(part.toObject().value("text"));
                if (!text.isEmpty())
                    m_conversation->addThought(text);
            } else if (codex::itemNeedsApproval(type)) {
                const TraceEntry entry = entryOf(object);
                if (entry.id.isEmpty())
                    continue;
                m_conversation->startTool(entry);
                const QString status = str(object.value("status"));
                m_conversation->finishTool(entry.id, status == "failed" || status == "declined",
                                           {TraceSection{"output", clipped(str(object.value("aggregatedOutput"))), true, false}});
            }
        }
        m_conversation->sealAnswer();
        ClaudeConversation::TurnEnd end;
        end.interrupted = str(turn.value("status")) == "interrupted";
        end.failed = str(turn.value("status")) == "failed";
        m_conversation->endTurn(end);
    }
}

// ---- A turn ----

void CodexSession::pump() {
    if (m_closed || m_held || m_turnOpen || !m_ready || m_outbox.isEmpty())
        return;
    beginTurn(m_outbox.takeFirst());
}

void CodexSession::beginTurn(Outgoing message) {
    m_turnOpen = true;
    m_interrupted = false;
    m_interruptSent = false;
    m_codexTurnId.clear();
    m_current = message;
    m_turnId = message.uuid;
    m_turnStartedMs = QDateTime::currentMSecsSinceEpoch();
    m_thought.clear();
    if (m_conversation) {
        if (!message.shown)
            m_conversation->addPrompt(message.uuid, message.text);
        if (!m_model.isEmpty())
            m_conversation->setAnsweredBy(m_provider.isEmpty() ? QStringLiteral("openai") : m_provider, m_model);
        m_conversation->setRunning(true);
    }
    QJsonArray input;
    for (const ClaudeImage &image : message.images)
        input << QJsonObject{{"type", "image"},
                             {"url", QStringLiteral("data:%1;base64,%2").arg(image.mediaType, QString::fromLatin1(image.data.toBase64()))}};
    input << QJsonObject{{"type", "text"}, {"text", message.text}, {"text_elements", QJsonArray()}};
    // The policy goes in every turn: a setting of the thread, or of the machine, cannot widen it.
    QJsonObject params = codex::turnPolicy();
    params.insert("threadId", m_threadId);
    params.insert("input", input);
    if (!m_model.isEmpty())
        params.insert("model", m_model);
    if (!m_effort.isEmpty() && m_efforts.value(m_model).contains(m_effort))
        params.insert("effort", m_effort);
    QPointer<CodexSession> self(this);
    AcpClient *client = m_client;
    client->call("turn/start", params, [self, client](const QJsonValue &result, const QJsonObject &error) {
        if (self && self->m_client == client)
            self->onTurnStarted(result, error);
    });
    commit();
}

void CodexSession::onTurnStarted(const QJsonValue &result, const QJsonObject &error) {
    if (!m_turnOpen)
        return;
    if (!error.isEmpty()) {
        if (error.value("code").toInt() == -1)
            return; // the process ended: onFinished says it
        fail("request", str(error.value("message")), "request_failed");
        pump();
        return;
    }
    if (m_codexTurnId.isEmpty())
        m_codexTurnId = str(result.toObject().value("turn").toObject().value("id"));
    sendInterrupt(); // an interruption asked before the turn had its id
}

void CodexSession::onTurnCompleted(const QJsonObject &turn) {
    if (!m_turnOpen)
        return;
    const QString status = str(turn.value("status"));
    if (!m_thought.isEmpty()) {
        m_conversation->addThought(m_thought);
        m_thought.clear();
    }
    const qint64 durationMs = QDateTime::currentMSecsSinceEpoch() - m_turnStartedMs;
    m_usage = {{"inputTokens", m_lastInput},
               {"outputTokens", m_lastOutput},
               {"cacheReadTokens", m_lastCached},
               {"cacheCreationTokens", 0},
               {"contextTokens", m_contextUsed},
               {"contextWindow", m_contextWindow},
               {"costUsd", 0.0},
               {"totalCostUsd", 0.0},
               {"durationMs", durationMs},
               {"model", m_model}};
    if (status == "failed") {
        const QJsonObject failure = turn.value("error").toObject();
        const QString message = str(failure.value("message"));
        const QString kind = codex::errorKind(failure.value("codexErrorInfo"), message);
        const QString command = kind == "auth" ? m_launch.loginCommand : QString();
        fail(kind, message, kind == "auth" ? QStringLiteral("auth_required") : QStringLiteral("request_failed"));
        m_error.insert("command", command);
        pump();
        return;
    }
    m_turnOpen = false;
    m_conversation->sealAnswer();
    ClaudeConversation::TurnEnd end;
    end.interrupted = status == "interrupted";
    end.durationMs = durationMs;
    end.usage = m_usage;
    m_conversation->endTurn(end);
    m_conversation->setRunning(m_turnOpen || !m_outbox.isEmpty());
    m_asks.cancelAll();
    m_asked.clear();
    m_failed.clear();
    commit();
    emit turnFinished(false, end.interrupted);
    pump();
}

void CodexSession::fail(const QString &kind, const QString &detail, const QString &errorCode, bool retryable) {
    const bool hadTurn = m_turnOpen;
    m_opening = false;
    QString turnId;
    if (hadTurn) {
        m_turnOpen = false;
        if (!m_thought.isEmpty()) {
            m_conversation->addThought(m_thought);
            m_thought.clear();
        }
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

void CodexSession::stopProcess() {
    if (!m_client)
        return;
    if (!m_stopped.contains(m_client))
        m_stopped << m_client;
    m_client->closeInput();
    m_client->terminate();
}

void CodexSession::onFinished(AcpClient *client, int exitCode, const QString &error) {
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

TraceEntry CodexSession::entryOf(const QJsonObject &item) const {
    const QString type = str(item.value("type"));
    const QString id = str(item.value("id"));
    const QString cwd = m_options.cwd;
    if (type == "commandExecution") {
        const QString command = str(item.value("command"));
        return agentToolEntry(id, QStringLiteral("Bash"), QStringLiteral("execute"), command, {{"command", command}}, {}, cwd);
    }
    if (type == "fileChange") {
        QStringList paths;
        QString diff;
        for (const QJsonValue &value : item.value("changes").toArray()) {
            const QJsonObject change = value.toObject();
            paths << str(change.value("path"));
            diff += (diff.isEmpty() ? QString() : QStringLiteral("\n")) + str(change.value("diff"));
        }
        TraceEntry entry = agentToolEntry(id, QStringLiteral("Edit"), QStringLiteral("edit"), paths.join(", "),
                                          {{"path", paths.value(0)}}, {}, cwd);
        if (!diff.isEmpty())
            entry.sections << TraceSection{"diff", clipped(diff), false, true};
        return entry;
    }
    if (type == "mcpToolCall")
        return agentToolEntry(id, str(item.value("server")) + "/" + str(item.value("tool")), QStringLiteral("other"),
                              str(item.value("tool")), item.value("arguments").toObject(), {}, cwd);
    if (type == "webSearch")
        return agentToolEntry(id, QStringLiteral("Web search"), QStringLiteral("fetch"), str(item.value("query")), {{"url", str(item.value("query"))}},
                              {}, cwd);
    if (type == "imageView")
        return agentToolEntry(id, QStringLiteral("View image"), QStringLiteral("read"), str(item.value("path")), {{"path", str(item.value("path"))}}, {},
                              cwd);
    if (type == "dynamicToolCall" || type == "imageGeneration" || type == "collabAgentToolCall")
        return agentToolEntry(id, str(item.value("tool")).isEmpty() ? type : str(item.value("tool")), QStringLiteral("other"), type, {}, {}, cwd);
    return {};
}

void CodexSession::onNotification(const QString &method, const QJsonObject &params) {
    // What does something on the computer is watched in every thread: another one (a sub-agent) answers to the same rule.
    if (method == "item/completed") {
        const QJsonObject item = params.value("item").toObject();
        const QString type = str(item.value("type"));
        const QString status = str(item.value("status"));
        const QString id = str(item.value("id"));
        // A command or a file change that ended, well or badly, did something here. Another tool that ended badly may have been refused
        // (an MCP question the app does not answer), so only one that completed counts.
        const bool did = status == "completed" || (status == "failed" && (type == "commandExecution" || type == "fileChange"));
        if (codex::itemNeedsApproval(type) && did && !id.isEmpty() && !m_allowedItems.contains(id) && !m_completed.contains(id)) {
            // Codex was told to ask about everything in this conversation, so an item that ended without the person's yes did not ask:
            // a rule, a hook or a setting of the program won. Nothing more is written to it.
            m_completed.insert(id);
            const QString detail = type == "commandExecution" ? str(item.value("command")) : type;
            if (m_conversation && m_conversation->hasTool(id))
                m_conversation->finishTool(id, true, {});
            fail("ranUnasked", detail, "permission_unasked", false);
            stopProcess();
            return;
        }
    }
    if (method == "item/autoApprovalReview/started" || method == "item/autoApprovalReview/completed") {
        fail("permission", QStringLiteral("auto-review"), "permission_unchecked", false);
        stopProcess();
        return;
    }
    const QString thread = str(params.value("threadId"));
    if (!thread.isEmpty() && !m_threadId.isEmpty() && thread != m_threadId)
        return;
    if (method == "turn/started") {
        if (m_turnOpen && m_codexTurnId.isEmpty())
            m_codexTurnId = str(params.value("turn").toObject().value("id"));
        sendInterrupt();
    } else if (method == "item/started") {
        onItemStarted(params.value("item").toObject());
    } else if (method == "item/completed") {
        onItemCompleted(params.value("item").toObject());
    } else if (method == "item/agentMessage/delta") {
        if (!m_conversation)
            return;
        if (!m_thought.isEmpty()) {
            m_conversation->addThought(m_thought);
            m_thought.clear();
        }
        m_streamedItems.insert(str(params.value("itemId")));
        m_conversation->streamAnswer(str(params.value("delta")));
    } else if (method == "item/reasoning/summaryTextDelta") {
        m_thought += str(params.value("delta"));
    } else if (method == "item/reasoning/summaryPartAdded") {
        if (!m_thought.isEmpty())
            m_thought += QStringLiteral("\n\n");
    } else if (method == "thread/tokenUsage/updated") {
        const QJsonObject usage = params.value("tokenUsage").toObject();
        const QJsonObject last = usage.value("last").toObject();
        m_lastInput = last.value("inputTokens").toInteger();
        m_lastOutput = last.value("outputTokens").toInteger();
        m_lastCached = last.value("cachedInputTokens").toInteger();
        m_contextUsed = last.value("totalTokens").toInteger();
        m_contextWindow = usage.value("modelContextWindow").toInteger();
    } else if (method == "serverRequest/resolved") {
        // The program closed a question itself (the turn was interrupted, or it ended): the card goes with it.
        const QString resolved = params.value("requestId").toVariant().toString();
        for (auto it = m_asked.begin(); it != m_asked.end(); ++it)
            if (it.value().rpcId.toVariant().toString() == resolved) {
                m_asks.withdraw(it.key());
                m_asked.erase(it);
                break;
            }
    } else if (method == "turn/completed") {
        onTurnCompleted(params.value("turn").toObject());
    } else {
        return; // warnings, status, rate limits: nothing the screen draws
    }
    commit();
}

void CodexSession::onItemStarted(const QJsonObject &item) {
    if (!m_conversation)
        return;
    const QString type = str(item.value("type"));
    if (type == "userMessage" || type == "agentMessage" || type == "reasoning" || type == "plan" || type == "contextCompaction")
        return;
    const TraceEntry entry = entryOf(item);
    if (entry.id.isEmpty())
        return;
    if (!m_thought.isEmpty()) {
        m_conversation->addThought(m_thought);
        m_thought.clear();
    }
    m_conversation->startTool(entry);
}

void CodexSession::onItemCompleted(const QJsonObject &item) {
    if (!m_conversation)
        return;
    const QString type = str(item.value("type"));
    const QString id = str(item.value("id"));
    if (type == "agentMessage") {
        // A message that never came in pieces is drawn whole.
        if (!m_streamedItems.contains(id) && !str(item.value("text")).isEmpty())
            m_conversation->streamAnswer(str(item.value("text")));
        return;
    }
    if (type == "userMessage" || type == "reasoning" || type == "plan" || type == "contextCompaction")
        return;
    const TraceEntry entry = entryOf(item);
    if (entry.id.isEmpty())
        return;
    if (!m_conversation->hasTool(id))
        m_conversation->startTool(entry);
    const QString status = str(item.value("status"));
    const bool failed = status == "failed" || status == "declined" || (item.contains("exitCode") && !item.value("exitCode").isNull() && item.value("exitCode").toInt() != 0);
    QList<TraceSection> sections;
    const QString output = str(item.value("aggregatedOutput"));
    if (!output.isEmpty())
        sections << TraceSection{"output", clipped(output), true, false};
    m_conversation->finishTool(id, failed, sections);
    m_completed.insert(id);
}

// ---- What the program asks ----

void CodexSession::onRequest(const QJsonValue &id, const QString &method, const QJsonObject &params) {
    const QString thread = str(params.value("threadId"));
    // Another thread (a sub-agent) asks for itself: the person is not asked on its behalf, and nothing is allowed.
    if (!thread.isEmpty() && thread != m_threadId) {
        m_client->respondError(id, -32000, QStringLiteral("refused"));
        return;
    }
    if (method == "item/commandExecution/requestApproval" || method == "item/fileChange/requestApproval") {
        onApproval(id, method, params);
        return;
    }
    // Anything else (a dynamic tool, a question to the person, an MCP question, a token refresh, the old approval names) is a
    // request the app does not offer: refused, which a program takes as "no".
    m_client->respondError(id, -32601, QStringLiteral("Method not found: ") + method);
}

void CodexSession::onApproval(const QJsonValue &id, const QString &method, const QJsonObject &params) {
    const bool file = method == "item/fileChange/requestApproval";
    const QString itemId = str(params.value("itemId"));
    const QString kind = str(params.value("kind"));
    // Only a command or a file change; a request of the managed kind is not the app's to answer.
    if (m_closed || !m_turnOpen || itemId.isEmpty() || (!file && !kind.isEmpty() && kind != "command" && kind != "writeStdin")) {
        m_client->respond(id, {{"decision", "decline"}});
        return;
    }
    Ask ask;
    ask.rpcId = id;
    ask.itemId = itemId;
    // "accept" is the only way to say yes the app uses. It is only taken when the program offers it (when it lists the choices).
    const QJsonValue listed = params.value("availableDecisions");
    ask.canAccept = true;
    if (listed.isArray()) {
        ask.canAccept = false;
        for (const QJsonValue &value : listed.toArray())
            if (value.isString() && value.toString() == "accept")
                ask.canAccept = true;
    }
    TraceEntry entry;
    QString description;
    if (file) {
        const QString reason = str(params.value("reason"));
        const bool known = m_conversation && m_conversation->hasTool(itemId);
        entry = known ? TraceEntry() : agentToolEntry(itemId, QStringLiteral("Edit"), QStringLiteral("edit"), str(params.value("grantRoot")), {}, {}, m_options.cwd);
        description = reason;
    } else {
        const QString command = str(params.value("command"));
        entry = agentToolEntry(itemId, QStringLiteral("Bash"), QStringLiteral("execute"), command, {{"command", command}}, {}, m_options.cwd);
        description = str(params.value("reason"));
        // The question that comes after a command failed in the protected folder: a yes runs it WITHOUT the protection.
        if (str(params.value("approvalId")).startsWith("sandbox-retry:"))
            description = tr("The command could not run in the protected folder. Allowing it runs it again without that protection.");
    }
    if (entry.id.isEmpty())
        entry = agentToolEntry(itemId, file ? QStringLiteral("Edit") : QStringLiteral("Bash"), file ? QStringLiteral("edit") : QStringLiteral("execute"),
                               description, {}, {}, m_options.cwd);
    const QString card = QStringLiteral("codex-%1").arg(++m_cardCounter);
    m_asked.insert(card, ask);
    if (!m_asks.askPermission(card, entry.label, entry, description, m_turnId)) {
        m_asked.remove(card);
        m_client->respond(id, {{"decision", "decline"}});
    }
}

void CodexSession::onReply(const QString &requestId, const QJsonObject &body) {
    const auto it = m_asked.find(requestId);
    if (it == m_asked.end())
        return;
    const Ask ask = it.value();
    m_asked.erase(it);
    if (!m_client || !m_client->alive())
        return;
    // Only `accept` and `decline`: never `acceptForSession`, never a change of the program's rules.
    if (body.value("behavior").toString() == "allow" && ask.canAccept) {
        m_allowedItems.insert(ask.itemId);
        m_client->respond(ask.rpcId, {{"decision", "accept"}});
    } else {
        m_client->respond(ask.rpcId, {{"decision", "decline"}});
    }
}

// What waits when the turn is stopped, the tab is closed or the process goes: `cancel` says no and ends the turn.
void CodexSession::answerPendingAsks() {
    if (m_client && m_client->alive())
        for (auto it = m_asked.cbegin(); it != m_asked.cend(); ++it)
            m_client->respond(it.value().rpcId, {{"decision", "cancel"}});
    m_asked.clear();
    m_asks.cancelAll();
}
