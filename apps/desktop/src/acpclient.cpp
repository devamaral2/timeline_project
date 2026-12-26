#include "acpclient.h"

#include <QJsonDocument>
#include <QMetaObject>

namespace {
constexpr int kKillAfterMs = 4000;
}

AcpClient::AcpClient(const QString &program, const QStringList &arguments, const QProcessEnvironment &environment, const QString &folder,
                     QObject *parent)
    : QObject(parent), m_process(this) {
    m_kill.setSingleShot(true);
    m_kill.setInterval(kKillAfterMs);
    connect(&m_kill, &QTimer::timeout, this, [this] { m_process.kill(); });

    m_process.setProgram(program);
    m_process.setArguments(arguments);
    m_process.setWorkingDirectory(folder);
    m_process.setProcessEnvironment(environment);

    connect(&m_process, &QProcess::started, this, [this] {
        m_started = true;
        m_pid = m_process.processId();
        const QList<QByteArray> held = m_held; // written before the program was up
        m_held.clear();
        for (const QByteArray &bytes : held)
            m_process.write(bytes);
        emit started(m_pid);
    });
    connect(&m_process, &QProcess::readyReadStandardOutput, this, [this] { receive(m_process.readAllStandardOutput()); });
    connect(&m_process, &QProcess::readyReadStandardError, this,
            [this] { emit stderrText(QString::fromUtf8(m_process.readAllStandardError())); });
    connect(&m_process, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        // Later, never inside the constructor: whoever made the client has not connected to it yet.
        if (error == QProcess::FailedToStart)
            QMetaObject::invokeMethod(
                this, [this, text = m_process.errorString()] { markFinished(-1, text, true); }, Qt::QueuedConnection);
    });
    connect(&m_process, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        receive(m_process.readAllStandardOutput());
        if (const QByteArray rest = m_process.readAllStandardError(); !rest.isEmpty())
            emit stderrText(QString::fromUtf8(rest));
        m_kill.stop();
        const QString error = status == QProcess::CrashExit && !m_terminating ? QStringLiteral("The process crashed or was killed") : QString();
        markFinished(status == QProcess::CrashExit ? -1 : code, error, false);
    });
    m_process.start();
}

AcpClient::~AcpClient() {
    if (m_process.state() != QProcess::NotRunning) {
        m_process.closeWriteChannel();
        m_process.terminate();
        if (!m_process.waitForFinished(1500)) {
            m_process.kill();
            m_process.waitForFinished(1000);
        }
    }
}

void AcpClient::markFinished(int exitCode, const QString &error, bool startFailed) {
    if (m_finished)
        return;
    if (!m_buffer.trimmed().isEmpty())
        receive("\n");
    m_finished = true;
    m_startFailed = startFailed;
    const auto pending = m_pending;
    m_pending.clear();
    for (const Reply &done : pending)
        if (done)
            done({}, QJsonObject{{"code", -1}, {"message", error.isEmpty() ? QStringLiteral("process_exited") : error}});
    emit finished(exitCode, error);
}

void AcpClient::receive(const QByteArray &chunk) {
    m_buffer += chunk;
    int newline;
    while ((newline = m_buffer.indexOf('\n')) >= 0) {
        const QByteArray text = m_buffer.left(newline).trimmed();
        m_buffer.remove(0, newline + 1);
        if (text.isEmpty())
            continue;
        QJsonParseError parse;
        const QJsonDocument document = QJsonDocument::fromJson(text, &parse);
        if (parse.error == QJsonParseError::NoError && document.isObject())
            receiveLine(document.object());
    }
}

void AcpClient::receiveLine(const QJsonObject &object) {
    const bool hasMethod = object.contains("method");
    const bool hasId = object.contains("id") && !object.value("id").isNull();
    if (hasMethod && hasId) {
        emit request(object.value("id"), object.value("method").toString(), object.value("params").toObject());
    } else if (hasMethod) {
        emit notification(object.value("method").toString(), object.value("params").toObject());
    } else if (hasId) {
        const int id = object.value("id").toInt(-1);
        const auto it = m_pending.find(id);
        if (it == m_pending.end())
            return;
        const Reply done = it.value();
        m_pending.erase(it);
        if (done)
            done(object.value("result"), object.value("error").toObject());
    }
}

void AcpClient::write(const QJsonObject &object) {
    if (m_finished)
        return;
    const QByteArray bytes = QJsonDocument(object).toJson(QJsonDocument::Compact) + '\n';
    if (m_started)
        m_process.write(bytes);
    else
        m_held << bytes;
}

int AcpClient::call(const QString &method, const QJsonObject &params, Reply done) {
    const int id = ++m_counter;
    if (m_finished) {
        if (done)
            QMetaObject::invokeMethod(this, [done] { done({}, QJsonObject{{"code", -1}, {"message", QStringLiteral("process_exited")}}); },
                                      Qt::QueuedConnection);
        return id;
    }
    m_pending.insert(id, std::move(done));
    write({{"jsonrpc", "2.0"}, {"id", id}, {"method", method}, {"params", params}});
    return id;
}

void AcpClient::notify(const QString &method, const QJsonObject &params) {
    write({{"jsonrpc", "2.0"}, {"method", method}, {"params", params}});
}

void AcpClient::respond(const QJsonValue &id, const QJsonObject &result) {
    write({{"jsonrpc", "2.0"}, {"id", id}, {"result", result}});
}

void AcpClient::respondError(const QJsonValue &id, int code, const QString &message) {
    write({{"jsonrpc", "2.0"}, {"id", id}, {"error", QJsonObject{{"code", code}, {"message", message}}}});
}

void AcpClient::closeInput() {
    if (m_process.state() == QProcess::Running)
        m_process.closeWriteChannel();
}

void AcpClient::terminate() {
    if (m_process.state() != QProcess::Running)
        return;
    m_terminating = true;
    m_process.terminate();
    m_kill.start();
}
