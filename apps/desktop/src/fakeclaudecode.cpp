#include "fakeclaudecode.h"

#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QTimer>

FakeClaudeProcess::FakeClaudeProcess(const ClaudeStartOptions &options, qint64 pid, QObject *parent)
    : ClaudeProcess(parent), m_options(options) {
    if (pid > 0)
        markStarted(pid);
}

void FakeClaudeProcess::write(const QByteArray &bytes) {
    const QJsonObject object = QJsonDocument::fromJson(bytes.trimmed()).object();
    if (object.isEmpty())
        return;
    m_sent << object;
    const QString type = object.value("type").toString();
    if (!m_awaiting.isEmpty()
        && ((type == "control_response" && object.value("response").toObject().value("request_id").toString() == m_awaiting)
            || (type == "control_request" && object.value("request").toObject().value("subtype").toString() == "interrupt")))
        releaseHold();
    if (type == "control_request" && m_answerControl)
        reply(object);
    else if (type == "user" && m_autoAnswer)
        QTimer::singleShot(0, this, [this] { playThroughResult(); });
}

void FakeClaudeProcess::releaseHold() {
    m_awaiting.clear();
    if (m_autoAnswer)
        QTimer::singleShot(0, this, [this] { playThroughResult(); });
}

void FakeClaudeProcess::reply(const QJsonObject &request) {
    const QString id = request.value("request_id").toString();
    const QString subtype = request.value("request").toObject().value("subtype").toString();
    QJsonObject envelope{{"request_id", id}};
    if (m_errors.contains(subtype)) {
        envelope.insert("subtype", "error");
        envelope.insert("error_code", m_errors.value(subtype).first);
        envelope.insert("error", m_errors.value(subtype).second);
    } else {
        envelope.insert("subtype", "success");
        QJsonObject body = m_replies.value(subtype);
        if (subtype == "initialize" && !m_replies.contains(subtype))
            body = {{"commands", QJsonArray()},
                    {"models", QJsonArray()},
                    {"pid", double(pid())},
                    {"session_state", "idle"},
                    {"account", QJsonObject{{"email", "user@example.com"}}}};
        if (subtype == "interrupt" && !m_replies.contains(subtype))
            body = {{"still_queued", QJsonArray()}};
        envelope.insert("response", body);
    }
    // Later, like a process: never inside the write that asked.
    QTimer::singleShot(0, this, [this, envelope] { receiveLine({{"type", "control_response"}, {"response", envelope}}); });
}

QStringList FakeClaudeProcess::requestSubtypes() const {
    QStringList out;
    for (const QJsonObject &object : m_sent)
        if (object.value("type").toString() == "control_request")
            out << object.value("request").toObject().value("subtype").toString();
    return out;
}

QList<QJsonObject> FakeClaudeProcess::requests(const QString &subtype) const {
    QList<QJsonObject> out;
    for (const QJsonObject &object : m_sent)
        if (object.value("type").toString() == "control_request"
            && object.value("request").toObject().value("subtype").toString() == subtype)
            out << object.value("request").toObject();
    return out;
}

QStringList FakeClaudeProcess::userTexts() const {
    QStringList out;
    for (const QJsonObject &object : m_sent) {
        if (object.value("type").toString() != "user")
            continue;
        const QJsonValue content = object.value("message").toObject().value("content");
        if (content.isString()) {
            out << content.toString();
            continue;
        }
        QStringList parts;
        for (const QJsonValue &block : content.toArray())
            if (block.toObject().value("type").toString() == "text")
                parts << block.toObject().value("text").toString();
        out << parts.join('\n');
    }
    return out;
}

QStringList FakeClaudeProcess::userUuids() const {
    QStringList out;
    for (const QJsonObject &object : m_sent)
        if (object.value("type").toString() == "user")
            out << object.value("uuid").toString();
    return out;
}

QList<QList<QJsonObject>> FakeClaudeProcess::userImages() const {
    QList<QList<QJsonObject>> out;
    for (const QJsonObject &object : m_sent) {
        if (object.value("type").toString() != "user")
            continue;
        QList<QJsonObject> images;
        const QJsonValue content = object.value("message").toObject().value("content");
        if (content.isArray())
            for (const QJsonValue &block : content.toArray())
                if (block.toObject().value("type").toString() == "image")
                    images << block.toObject().value("source").toObject();
        out << images;
    }
    return out;
}

QJsonObject FakeClaudeProcess::responseTo(const QString &requestId) const {
    for (const QJsonObject &object : m_sent)
        if (object.value("type").toString() == "control_response"
            && object.value("response").toObject().value("request_id").toString() == requestId)
            return object.value("response").toObject();
    return {};
}

QString FakeClaudeProcess::askHost(const QJsonObject &request) {
    const QString id = QStringLiteral("cli-%1").arg(m_sent.size() + 1000);
    emitLine({{"type", "control_request"}, {"request_id", id}, {"request", request}});
    return id;
}

bool FakeClaudeProcess::loadFixture(const QString &path) {
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return false;
    m_fixture.clear();
    m_fixtureUuids.clear();
    m_position = 0;
    while (!file.atEnd()) {
        const QJsonObject object = QJsonDocument::fromJson(file.readLine().trimmed()).object();
        // Recorded with --replay-user-messages, which the app does not ask for.
        if (object.isEmpty() || object.value("type").toString() == "control_response" || object.value("isReplay").toBool())
            continue;
        if (object.value("type").toString() == "command_lifecycle") {
            const QString uuid = object.value("command_uuid").toString();
            if (!m_fixtureUuids.contains(uuid))
                m_fixtureUuids << uuid;
        }
        m_fixture << object;
    }
    return !m_fixture.isEmpty();
}

void FakeClaudeProcess::rewrite(QJsonObject &object) {
    if (object.value("type").toString() != "command_lifecycle")
        return;
    const int index = int(m_fixtureUuids.indexOf(object.value("command_uuid").toString()));
    const QStringList mine = userUuids();
    if (index >= 0 && index < mine.size())
        object.insert("command_uuid", mine.at(index));
}

void FakeClaudeProcess::play(int count) {
    for (int i = 0; i < count && m_position < m_fixture.size() && m_awaiting.isEmpty(); ++i) {
        QJsonObject object = m_fixture.at(m_position++);
        rewrite(object);
        if (object.value("type").toString() == "control_request"
            && object.value("request").toObject().value("subtype").toString() == "can_use_tool")
            m_awaiting = object.value("request_id").toString();
        receiveLine(object);
    }
}

void FakeClaudeProcess::playUntilResult() {
    while (m_position < m_fixture.size() && m_awaiting.isEmpty() && m_fixture.at(m_position).value("type").toString() != "result")
        play(1);
}

void FakeClaudeProcess::playThroughResult() {
    playUntilResult();
    if (!m_awaiting.isEmpty())
        return;
    play(1);
    while (m_position < m_fixture.size()) {
        const QJsonObject &next = m_fixture.at(m_position);
        const QString type = next.value("type").toString();
        const QString state = next.value("state").toString();
        const bool closing = (type == "command_lifecycle" && state != "started")
                             || (type == "system" && next.value("subtype").toString() == "session_state_changed" && state == "idle");
        if (!closing)
            break;
        play(1);
    }
}

void FakeClaudeProcess::playRest() {
    play(int(m_fixture.size()) - m_position);
}

void FakeClaudeProcess::setControlReply(const QString &subtype, const QJsonObject &response) {
    m_errors.remove(subtype);
    m_replies.insert(subtype, response);
}

void FakeClaudeProcess::setControlError(const QString &subtype, const QString &code, const QString &message) {
    m_errors.insert(subtype, {code, message});
}

void FakeClaudeProcess::closeInput() {
    m_inputClosed = true;
}

void FakeClaudeProcess::terminate() {
    m_terminated = true;
}

// ---- FakeClaudeCode ----

void FakeClaudeCode::setSetup(ClaudeSetup::State state, const QString &version) {
    m_setup.state = state;
    m_setup.version = version;
}

void FakeClaudeCode::holdSetup(bool hold) {
    m_holdSetup = hold;
    if (hold)
        return;
    const auto held = m_heldSetup;
    m_heldSetup.clear();
    for (const auto &reply : held)
        reply();
}

ClaudeProcess *FakeClaudeCode::start(const ClaudeStartOptions &options) {
    auto *process = new FakeClaudeProcess(options, m_startFailure.isEmpty() && !m_holdStart ? m_nextPid++ : 0, this);
    m_processes << process;
    if (!m_startFailure.isEmpty()) {
        const QString reason = m_startFailure;
        QTimer::singleShot(0, process, [process, reason] { process->finish(-1, reason, true); });
    } else if (!m_answer.isEmpty() && process->loadFixture(m_answer)) {
        // Each user message the app writes is answered by the next turn of the recording.
        process->setAutoAnswer(true);
    }
    if (m_onStart)
        m_onStart(process);
    return process;
}

void FakeClaudeCode::checkSetup(std::function<void(const ClaudeSetup &)> done) {
    ++m_setupChecks;
    const ClaudeSetup setup = m_setup;
    auto reply = [done = std::move(done), setup] { done(setup); };
    if (m_holdSetup)
        m_heldSetup << reply;
    else
        QTimer::singleShot(0, this, reply);
}
