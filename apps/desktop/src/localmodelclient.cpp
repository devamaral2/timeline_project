#include "localmodelclient.h"

#include <QDateTime>
#include <QJsonDocument>
#include <QJsonObject>
#include <QNetworkReply>
#include <QUuid>

#include <algorithm>

#include "llamahost.h"

namespace {

QString str(const QJsonValue &value) {
    return value.isString() ? value.toString() : QString();
}

// The server's own words for an error: `{"error": {"message": ...}}`.
QString errorMessageOf(const QByteArray &body) {
    const QJsonObject error = QJsonDocument::fromJson(body).object().value("error").toObject();
    return LlamaHost::tidy(error.value("message").toString());
}

} // namespace

// ---- The client ----

AgentSession *LocalModelClient::openSession(ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent) {
    return new LocalModelSession(m_host, conversation, options, parent);
}

void LocalModelClient::checkSetup(std::function<void(const AgentSetup &)> done) {
    m_host->checkSetup(std::move(done));
}

bool LocalModelClient::offered() const {
    return !LocalModels::downloaded().isEmpty();
}

bool LocalModelClient::canResume(const QString &sessionId) const {
    return LocalChatStore::exists(sessionId);
}

// ---- The session ----

qint64 LocalModelSession::tokenBound(const QString &text) {
    return text.toUtf8().size();
}

QString LocalModelSession::instructions(const QString &modelName) {
    // Not shown to the person, so not translated. The history does go to the account (`LocalChatReporter`): the model must not promise
    // that nothing leaves the computer.
    return QStringLiteral(
               "You are %1, a language model installed on the person's own computer and run there by the Candeia app. Your answers are "
               "written on this computer, not in the cloud. The messages are also saved on the Candeia server, in the person's "
               "account, so that they can read the conversation on other devices. Here you only read and write text: you cannot see files, folders or programs, search the internet, or change "
               "anything. If asked to, say that you cannot do it in this conversation. Answer in the language the person writes in.")
        .arg(modelName);
}

QJsonArray LocalModelSession::messagesOf(const QList<Pair> &pairs, int dropped, const QString &question) const {
    QJsonArray messages{QJsonObject{{"role", "system"}, {"content", instructions(model() ? model()->name : m_modelId)}}};
    for (int i = dropped; i < pairs.size(); ++i) {
        messages << QJsonObject{{"role", "user"}, {"content", pairs[i].user}};
        messages << QJsonObject{{"role", "assistant"}, {"content", pairs[i].assistant}};
    }
    messages << QJsonObject{{"role", "user"}, {"content", question}};
    return messages;
}

qint64 LocalModelSession::answerReserve(qint64 window) {
    return qMax<qint64>(256, window / 4);
}

LocalModelSession::LocalModelSession(LlamaHost *host, ClaudeConversation *conversation, const AgentOpenOptions &options,
                                     QObject *parent)
    : AgentSession(parent), m_host(host), m_conversation(conversation), m_options(options) {
    m_sessionId = !options.resumeId.isEmpty() ? options.resumeId : options.sessionId;
    if (m_sessionId.isEmpty())
        m_sessionId = QUuid::createUuid().toString(QUuid::WithoutBraces);
    m_startedAtMs = QDateTime::currentMSecsSinceEpoch();
    m_commitTimer.setSingleShot(true);
    m_commitTimer.setInterval(30);
    connect(&m_commitTimer, &QTimer::timeout, this, &LocalModelSession::commit);

    if (!options.resumeId.isEmpty())
        m_chat = LocalChatStore::load(m_sessionId);
    m_modelId = !options.model.isEmpty() ? options.model : m_chat.model;
    if (!LocalModels::find(m_modelId)) {
        const QList<LocalModel> ready = LocalModels::downloaded();
        m_modelId = ready.isEmpty() ? LocalModels::all().first().id : ready.first().id;
    }
    m_started = !m_chat.turns.isEmpty();

    // What was said before the app was closed shows again, as the turns it was. A turn that never got its end (the app died in the
    // middle of it) was cut off.
    if (m_conversation) {
        const LocalModel *current = model();
        for (LocalChatStore::Turn &turn : m_chat.turns) {
            if (turn.status == QLatin1String("open"))
                turn.status = QStringLiteral("interrupted");
            m_conversation->addPrompt(turn.id, turn.text);
            if (current)
                m_conversation->setAnsweredBy(current->companyId, current->name);
            m_conversation->streamAnswer(turn.answer);
            m_conversation->sealAnswer();
            ClaudeConversation::TurnEnd end;
            end.failed = turn.status == QLatin1String("failed");
            end.interrupted = turn.status == QLatin1String("interrupted");
            end.errorCode = end.failed ? QStringLiteral("request_failed") : QString();
            m_conversation->endTurn(end);
        }
        m_conversation->setRunning(false);
        m_conversation->commit();
    }
}

LocalModelSession::~LocalModelSession() {
    if (m_reply) {
        m_reply->disconnect(this);
        m_reply->abort();
    }
    giveBackLease();
}

// ---- Writing ----

QString LocalModelSession::send(const QString &text, const QList<ClaudeImage> &images) {
    Q_UNUSED(images) // a model of this app reads text only
    return sendAs(QUuid::createUuid().toString(QUuid::WithoutBraces), text);
}

QString LocalModelSession::sendAs(const QString &uuid, const QString &text) {
    Outgoing message{uuid, text, false};
    m_error.clear();
    m_failed.clear();
    m_started = true;
    const bool idle = !m_turnOpen && m_outbox.isEmpty();
    if (idle && m_conversation) {
        m_conversation->addPrompt(message.uuid, text);
        m_conversation->setRunning(true);
        message.shown = true;
    }
    m_outbox << message;
    pump();
    commit();
    return message.uuid;
}

QString LocalModelSession::turnStatus(const QString &uuid) const {
    for (const Outgoing &message : m_outbox)
        if (message.uuid == uuid)
            return QStringLiteral("queued");
    if (m_turnOpen && m_turnId == uuid)
        return QStringLiteral("open");
    for (const LocalChatStore::Turn &turn : m_chat.turns)
        if (turn.id == uuid)
            return turn.status;
    return {};
}

QString LocalModelSession::turnAnswer(const QString &uuid) const {
    if (m_turnOpen && m_turnId == uuid)
        return m_answer;
    for (const LocalChatStore::Turn &turn : m_chat.turns)
        if (turn.id == uuid)
            return turn.answer;
    return {};
}

bool LocalModelSession::stopTurn(const QString &uuid) {
    if (m_turnOpen && m_turnId == uuid) {
        interrupt();
        return true;
    }
    for (int i = 0; i < m_outbox.size(); ++i)
        if (m_outbox[i].uuid == uuid) {
            m_outbox.removeAt(i);
            commit();
            return true;
        }
    return false;
}

QList<QPair<QString, QString>> LocalModelSession::retry() {
    const QList<Outgoing> again = m_failed;
    m_failed.clear();
    m_error.clear();
    QList<QPair<QString, QString>> sent;
    for (const Outgoing &message : again)
        sent << qMakePair(send(message.text), message.text);
    return sent;
}

void LocalModelSession::removeQueued(const QString &uuid) {
    for (int i = 0; i < m_outbox.size(); ++i)
        if (m_outbox[i].uuid == uuid && !m_outbox[i].shown) {
            m_outbox.removeAt(i);
            commit();
            return;
        }
}

void LocalModelSession::setHeld(bool held) {
    m_held = held;
    if (!held)
        pump();
}

void LocalModelSession::start() {
    // Nothing to start: the model opens with the first message, so a chat nobody writes in holds no memory.
    if (m_error.value("turnId").toString().isEmpty())
        m_error.clear();
    m_started = true;
    emit changed();
}

void LocalModelSession::close() {
    if (m_closed)
        return;
    m_closed = true;
    m_outbox.clear();
    if (m_turnOpen) {
        m_interrupted = true;
        if (m_reply) {
            m_reply->abort();
        } else {
            ++m_seq;
            finishTurn(true);
        }
    }
    giveBackLease();
}

void LocalModelSession::interrupt() {
    if (!m_turnOpen || m_interrupted)
        return;
    m_interrupted = true;
    if (m_reply) {
        m_reply->abort(); // the server stops generating when the connection closes (probed on b13368); requestFinished ends the turn
        return;
    }
    // Still opening the model, or still counting what fits: nothing is running to stop. The answers that arrive for it are dropped.
    ++m_seq;
    finishTurn(true);
}

// ---- State ----

QString LocalModelSession::state() const {
    if (m_closed)
        return QStringLiteral("ended");
    if (m_opening)
        return QStringLiteral("starting");
    if (m_turnOpen)
        return QStringLiteral("running");
    return m_started ? QStringLiteral("idle") : QStringLiteral("none");
}

bool LocalModelSession::alive() const {
    return !m_closed && m_started;
}

QVariantList LocalModelSession::queue() const {
    QVariantList out;
    for (const Outgoing &message : m_outbox)
        if (!message.shown)
            out << QVariantMap{{"uuid", message.uuid}, {"text", message.text}};
    return out;
}

QVariantList LocalModelSession::models() const {
    QVariantList out;
    QList<LocalModel> offered = LocalModels::downloaded();
    // The model the chat is on stays listed even when its file went away since: it would otherwise vanish from under the chip.
    const bool listed = std::any_of(offered.cbegin(), offered.cend(), [this](const LocalModel &item) { return item.id == m_modelId; });
    if (!listed)
        if (const LocalModel *current = model())
            offered.prepend(*current);
    for (const LocalModel &item : offered) {
        const bool isCurrent = item.id == m_modelId;
        out << QVariantMap{{"value", item.id},
                           {"name", item.name},
                           {"description", item.company},
                           {"resolvedModel", item.name},
                           {"supportsEffort", isCurrent && !m_efforts.isEmpty()},
                           {"efforts", isCurrent ? m_efforts : QStringList()}};
    }
    return out;
}

void LocalModelSession::setModel(const QString &value) {
    // The next message goes to it; a turn that is running keeps the one it began with.
    if (value == m_modelId || m_turnOpen || !LocalModels::find(value))
        return;
    m_modelId = value;
    m_efforts.clear(); // what the levels are is what the new model's own template says when it opens
    m_effort.clear();
    emit changed();
}

void LocalModelSession::setEffort(const QString &level) {
    if (level.isEmpty() || m_efforts.contains(level)) {
        m_effort = level;
        emit changed();
        return;
    }
    emit settingRefused(QStringLiteral("effort"), QString());
}

// ---- A turn ----

void LocalModelSession::pump() {
    if (m_closed || m_held || m_turnOpen || m_outbox.isEmpty())
        return;
    beginTurn(m_outbox.takeFirst());
}

void LocalModelSession::beginTurn(Outgoing message) {
    m_turnOpen = true;
    m_interrupted = false;
    m_streamError.clear();
    m_current = message;
    m_turnId = message.uuid;
    m_turnModelId = m_modelId;
    m_turnStartedMs = QDateTime::currentMSecsSinceEpoch();
    ++m_seq;
    m_answer.clear();
    m_thought.clear();
    m_finish.clear();
    m_buffer.clear();
    m_promptTokens = -1;
    m_completionTokens = -1;
    m_dropped = 0;
    const LocalModel *chosen = LocalModels::find(m_turnModelId);
    if (m_conversation) {
        if (!message.shown)
            m_conversation->addPrompt(message.uuid, message.text);
        if (chosen)
            m_conversation->setAnsweredBy(chosen->companyId, chosen->name);
        m_conversation->setRunning(true);
    }
    // Kept before the model answers: the question is not lost if the app dies in the middle of the turn.
    m_chat.model = m_turnModelId;
    m_chat.turns << LocalChatStore::Turn{message.uuid, message.text, QString(), QStringLiteral("open")};
    saveHistory();
    m_opening = true;
    commit();
    if (!chosen) {
        fail(QStringLiteral("modelFile"), m_turnModelId, QStringLiteral("model_missing"), false);
        return;
    }
    const int seq = m_seq;
    m_host->acquire(*chosen, this, [this, seq](const LlamaReady &ready) { opened(seq, ready); });
}

void LocalModelSession::opened(int seq, const LlamaReady &ready) {
    if (seq != m_seq || !m_turnOpen || m_closed) {
        if (ready.ok)
            m_host->release(); // the turn it was for is over: the lease is not wanted
        return;
    }
    m_opening = false;
    if (!ready.ok) {
        const QString kind = ready.kind == QLatin1String("timeout") ? QStringLiteral("process") : ready.kind;
        const QString code = kind == QLatin1String("memory")    ? QStringLiteral("out_of_memory")
                             : kind == QLatin1String("modelFile") ? QStringLiteral("model_missing")
                             : kind == QLatin1String("missing")   ? QStringLiteral("program_missing")
                             : kind == QLatin1String("version")   ? QStringLiteral("program_version")
                                                                  : QStringLiteral("process_failed");
        fail(kind, ready.detail, code, kind != QLatin1String("modelFile"));
        return;
    }
    m_leased = true;
    m_contextTokens = ready.contextTokens;
    m_efforts = ready.efforts;
    if (!m_efforts.contains(m_effort))
        m_effort.clear();
    emit changed();
    prepareRequest(seq);
}

QList<LocalModelSession::Pair> LocalModelSession::pairsOf() const {
    // What the model is told of the past: the turns it answered (a stopped one only when it said something). A failed turn, or one
    // still open (this one), is not part of it.
    QList<Pair> pairs;
    for (const LocalChatStore::Turn &turn : m_chat.turns) {
        if (turn.id == m_turnId)
            continue;
        const bool usable = turn.status == QLatin1String("completed") || turn.status == QLatin1String("interrupted");
        if (usable && !turn.answer.trimmed().isEmpty())
            pairs << Pair{turn.text, turn.answer};
    }
    return pairs;
}

void LocalModelSession::prepareRequest(int seq) {
    const QList<Pair> pairs = pairsOf();
    const QString question = m_current.text;
    fit(seq, pairs, question, [this, seq, pairs, question](int dropped, int verdict) {
        if (seq != m_seq || !m_turnOpen)
            return;
        if (verdict < 0) {
            failFromReply(QStringLiteral("process"), QString(), QStringLiteral("process_exited"));
            return;
        }
        const qint64 window = m_contextTokens > 0 ? m_contextTokens : (model() ? model()->contextTokens : LocalModels::kDefaultContext);
        if (verdict == 0) {
            // The question alone does not fit: it is never cut and never dropped without a word.
            fail(QStringLiteral("context"), QString::number(window), QStringLiteral("context_full"), false);
            return;
        }
        m_dropped = dropped;
        if (dropped > 0 && m_conversation)
            m_conversation->addThought(tr("%n older messages did not fit the context of the model and were left out of this answer", "", dropped * 2));
        sendRequest(seq, messagesOf(pairs, dropped, question));
    });
}

// Does the conversation, from the pair `dropped` on and with the question, fit the context with room left for the answer? Never more
// than a text's bytes (no token is shorter than a byte) is needed to say yes; only what that cannot settle is counted by the server
// itself, which knows the template and the tokenizer of the model: `/apply-template` writes the prompt, `/tokenize` counts it.
void LocalModelSession::fits(int seq, const QList<Pair> &pairs, int dropped, const QString &question, std::function<void(int)> done) {
    const qint64 window = m_contextTokens > 0 ? m_contextTokens : (model() ? model()->contextTokens : LocalModels::kDefaultContext);
    const qint64 budget = window - answerReserve(window) - kTemplateMargin;
    qint64 bound = tokenBound(instructions(model() ? model()->name : m_modelId)) + tokenBound(question) + 16;
    for (int i = dropped; i < pairs.size(); ++i)
        bound += tokenBound(pairs[i].user) + tokenBound(pairs[i].assistant) + 16;
    if (bound <= budget) {
        done(1);
        return;
    }
    QNetworkReply *template_ = m_host->post(QStringLiteral("/apply-template"), {{"messages", messagesOf(pairs, dropped, question)}}, false);
    if (!template_) {
        done(-1);
        return;
    }
    QPointer<LocalModelSession> self(this);
    connect(template_, &QNetworkReply::finished, template_, [self, seq, template_, budget, done]() {
        template_->deleteLater();
        if (!self || seq != self->m_seq)
            return;
        const QString prompt = template_->error() == QNetworkReply::NoError
                                   ? QJsonDocument::fromJson(template_->readAll()).object().value("prompt").toString()
                                   : QString();
        if (prompt.isEmpty()) {
            // The server could not write the prompt: the bytes are the safe rule (it did not fit by them).
            done(self->m_host->running() ? 0 : -1);
            return;
        }
        QNetworkReply *count = self->m_host->post(QStringLiteral("/tokenize"),
                                                  {{"content", prompt}, {"add_special", true}, {"parse_special", true}}, false);
        if (!count) {
            done(-1);
            return;
        }
        connect(count, &QNetworkReply::finished, count, [self, seq, count, budget, done]() {
            count->deleteLater();
            if (!self || seq != self->m_seq)
                return;
            if (count->error() != QNetworkReply::NoError) {
                done(self->m_host->running() ? 0 : -1);
                return;
            }
            const qint64 tokens = QJsonDocument::fromJson(count->readAll()).object().value("tokens").toArray().size();
            done(tokens > 0 && tokens <= budget ? 1 : 0);
        });
    });
}

// The fewest oldest pairs to drop for the rest to fit (by halves: the server is asked about log2 of the history, not all of it).
void LocalModelSession::fit(int seq, const QList<Pair> &pairs, const QString &question, std::function<void(int, int)> done) {
    fits(seq, pairs, 0, question, [this, seq, pairs, question, done](int whole) {
        if (whole != 0) {
            done(0, whole);
            return;
        }
        fits(seq, pairs, int(pairs.size()), question, [this, seq, pairs, question, done](int alone) {
            if (alone != 1) {
                done(int(pairs.size()), alone); // not even the question alone (0), or the server is gone (-1)
                return;
            }
            narrow(seq, pairs, question, 0, int(pairs.size()), done);
        });
    });
}

// Dropping `low` pairs does not fit, dropping `high` does: halves the distance until they are neighbours.
void LocalModelSession::narrow(int seq, const QList<Pair> &pairs, const QString &question, int low, int high,
                               std::function<void(int, int)> done) {
    if (high - low <= 1) {
        done(high, 1);
        return;
    }
    const int middle = (low + high) / 2;
    fits(seq, pairs, middle, question, [this, seq, pairs, question, low, high, middle, done](int verdict) {
        if (verdict < 0)
            done(0, -1);
        else
            narrow(seq, pairs, question, verdict == 1 ? low : middle, verdict == 1 ? middle : high, done);
    });
}

void LocalModelSession::sendRequest(int seq, const QJsonArray &messages) {
    QJsonObject body{{"model", m_turnModelId},
                     {"messages", messages},
                     {"stream", true},
                     {"stream_options", QJsonObject{{"include_usage", true}}},
                     {"cache_prompt", true}};
    if (!m_effort.isEmpty())
        body.insert("reasoning_effort", m_effort);
    m_reply = m_host->post(QStringLiteral("/v1/chat/completions"), body, true);
    if (!m_reply) {
        failFromReply(QStringLiteral("process"), QString(), QStringLiteral("process_exited"));
        return;
    }
    QNetworkReply *reply = m_reply;
    connect(reply, &QNetworkReply::readyRead, this, [this, seq] { readStream(seq); });
    connect(reply, &QNetworkReply::finished, this, [this, seq] { requestFinished(seq); });
}

void LocalModelSession::readStream(int seq) {
    if (seq != m_seq || !m_reply || !m_turnOpen)
        return;
    if (m_reply->isOpen()) // a stopped request is closed: nothing more is read from it
        m_buffer += m_reply->readAll();
    const int status = m_reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
    if (status != 200)
        return; // an error is a JSON document, read whole when the request ends
    int newline;
    while ((newline = int(m_buffer.indexOf('\n'))) >= 0) {
        const QByteArray line = m_buffer.left(newline).trimmed();
        m_buffer.remove(0, newline + 1);
        if (!line.startsWith("data:"))
            continue; // a comment, a blank line
        const QByteArray payload = line.mid(5).trimmed();
        if (payload.isEmpty() || payload == "[DONE]")
            continue;
        const QJsonObject chunk = QJsonDocument::fromJson(payload).object();
        if (chunk.contains("error")) {
            m_streamError = errorMessageOf(payload);
            if (m_streamError.isEmpty())
                m_streamError = QStringLiteral("error");
            continue;
        }
        const QJsonArray choices = chunk.value("choices").toArray();
        const QJsonObject choice = choices.isEmpty() ? QJsonObject() : choices.at(0).toObject();
        const QJsonObject delta = choice.value("delta").toObject();
        if (const QString thought = str(delta.value("reasoning_content")); !thought.isEmpty())
            m_thought += thought;
        if (const QString content = str(delta.value("content")); !content.isEmpty())
            deltaContent(content);
        if (const QString finish = str(choice.value("finish_reason")); !finish.isEmpty())
            m_finish = finish;
        if (const QJsonObject usage = chunk.value("usage").toObject(); !usage.isEmpty()) {
            m_promptTokens = usage.value("prompt_tokens").toInteger(-1);
            m_completionTokens = usage.value("completion_tokens").toInteger(-1);
        }
    }
}

void LocalModelSession::deltaContent(const QString &text) {
    if (!m_thought.isEmpty() && m_conversation) {
        m_conversation->addThought(m_thought); // the model thought before it spoke: it comes first
        m_thought.clear();
    }
    m_answer += text;
    if (m_conversation)
        m_conversation->streamAnswer(text);
    commitSoon();
}

void LocalModelSession::requestFinished(int seq) {
    if (seq != m_seq || !m_turnOpen || !m_reply)
        return;
    QNetworkReply *reply = m_reply;
    readStream(seq);
    const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
    const QNetworkReply::NetworkError error = reply->error();
    const QByteArray rest = status != 200 ? m_buffer : QByteArray();
    const QString networkText = reply->errorString();
    m_reply = nullptr;
    reply->deleteLater();
    if (m_interrupted) {
        finishTurn(true);
        return;
    }
    if (status == 200 && error == QNetworkReply::NoError && m_streamError.isEmpty()) {
        finishTurn(false);
        return;
    }
    if (status >= 400) {
        const QJsonObject body = QJsonDocument::fromJson(rest).object().value("error").toObject();
        const QString message = LlamaHost::tidy(body.value("message").toString());
        if (body.value("type").toString() == QLatin1String("exceed_context_size_error")) {
            fail(QStringLiteral("context"), QString::number(body.value("n_ctx").toInt()), QStringLiteral("context_full"), false);
            return;
        }
        fail(status >= 500 ? QStringLiteral("server") : QStringLiteral("request"), message, QStringLiteral("request_failed"));
        return;
    }
    if (!m_streamError.isEmpty()) {
        fail(QStringLiteral("request"), m_streamError, QStringLiteral("request_failed"));
        return;
    }
    // The connection broke with no answer: when the program is gone, why it went is the host's to say, and its own end arrives a
    // moment after the connection closes.
    Q_UNUSED(networkText)
    QTimer::singleShot(400, this, [this, seq] {
        if (seq != m_seq || !m_turnOpen)
            return;
        failFromReply(QStringLiteral("process"), QString(), QStringLiteral("process_exited"));
    });
}

void LocalModelSession::failFromReply(const QString &fallbackKind, const QString &fallbackDetail, const QString &fallbackCode) {
    const QString death = m_host->lastDeath();
    const QString kind = death.isEmpty() ? fallbackKind : death;
    const QString detail = death.isEmpty() ? fallbackDetail : m_host->lastDeathDetail();
    // The program that died on the person is a turn cut off, and a failure only when it never got to answer at all.
    fail(kind, detail, kind == QLatin1String("memory") ? QStringLiteral("out_of_memory") : fallbackCode);
}

void LocalModelSession::finishTurn(bool interrupted) {
    const bool hadTurn = m_turnOpen;
    if (!hadTurn)
        return;
    m_turnOpen = false;
    m_opening = false;
    if (m_reply) {
        m_reply->disconnect(this);
        m_reply->abort();
        m_reply->deleteLater();
        m_reply = nullptr;
    }
    const qint64 durationMs = QDateTime::currentMSecsSinceEpoch() - m_turnStartedMs;
    const LocalModel *used = LocalModels::find(m_turnModelId);
    if (m_conversation) {
        if (!m_thought.isEmpty()) {
            m_conversation->addThought(m_thought);
            m_thought.clear();
        }
        if (!interrupted && m_finish == QLatin1String("length"))
            m_conversation->addThought(tr("The answer stopped here: the context of the model is full."));
        m_conversation->sealAnswer();
    }
    const qint64 prompt = qMax<qint64>(0, m_promptTokens);
    const qint64 completion = qMax<qint64>(0, m_completionTokens);
    m_usage = {{"inputTokens", prompt},
               {"outputTokens", completion},
               {"cacheReadTokens", 0},
               {"cacheCreationTokens", 0},
               {"contextTokens", prompt + completion},
               {"contextWindow", m_contextTokens},
               {"costUsd", 0.0},
               {"totalCostUsd", 0.0},
               {"durationMs", durationMs},
               {"model", used ? used->name : m_turnModelId}};
    if (m_conversation) {
        ClaudeConversation::TurnEnd end;
        end.interrupted = interrupted;
        end.durationMs = durationMs;
        end.usage = m_usage;
        m_conversation->endTurn(end);
        m_conversation->setRunning(!m_outbox.isEmpty());
    }
    for (LocalChatStore::Turn &turn : m_chat.turns)
        if (turn.id == m_turnId) {
            turn.answer = m_answer;
            turn.status = interrupted ? QStringLiteral("interrupted") : QStringLiteral("completed");
        }
    saveHistory();
    m_failed.clear();
    giveBackLease();
    m_commitTimer.stop();
    commit();
    emit turnFinished(false, interrupted);
    pump();
}

void LocalModelSession::fail(const QString &kind, const QString &detail, const QString &errorCode, bool retryable) {
    const bool hadTurn = m_turnOpen;
    m_opening = false;
    QString turnId;
    if (m_reply) {
        m_reply->disconnect(this);
        m_reply->abort();
        m_reply->deleteLater();
        m_reply = nullptr;
    }
    if (hadTurn) {
        m_turnOpen = false;
        ++m_seq;
        if (m_conversation) {
            m_conversation->sealAnswer();
            ClaudeConversation::TurnEnd end;
            end.failed = true;
            end.errorCode = errorCode;
            end.durationMs = QDateTime::currentMSecsSinceEpoch() - m_turnStartedMs;
            m_conversation->endTurn(end);
        }
        for (LocalChatStore::Turn &turn : m_chat.turns)
            if (turn.id == m_turnId) {
                turn.answer = m_answer;
                turn.status = QStringLiteral("failed");
            }
        saveHistory();
        m_failed << m_current;
        turnId = m_current.uuid;
    }
    giveBackLease();
    // What never started is drawn as failed turns behind it, and sent again, in order, by "try again".
    const QList<Outgoing> waiting = m_outbox;
    m_outbox.clear();
    for (const Outgoing &message : waiting) {
        if (m_conversation) {
            if (!message.shown)
                m_conversation->addPrompt(message.uuid, message.text);
            m_conversation->failLastTurn(errorCode);
        }
        m_failed << message;
        if (turnId.isEmpty())
            turnId = message.uuid;
    }
    if (m_conversation)
        m_conversation->setRunning(false);
    m_error = {{"kind", kind},
               {"detail", detail},
               {"command", QString()},
               {"turnId", turnId},
               {"retryable", retryable && !m_failed.isEmpty()}};
    m_commitTimer.stop();
    commit();
    if (hadTurn)
        emit turnFinished(true, false);
}

void LocalModelSession::giveBackLease() {
    if (!m_leased)
        return;
    m_leased = false;
    m_host->release();
}

void LocalModelSession::saveHistory() {
    if (!LocalChatStore::save(m_sessionId, m_chat))
        qWarning("Could not keep the history of a local chat on this computer");
}

void LocalModelSession::commit() {
    if (m_conversation)
        m_conversation->commit();
    emit changed();
}

void LocalModelSession::commitSoon() {
    if (!m_commitTimer.isActive())
        m_commitTimer.start();
}
