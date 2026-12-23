#include "claudecode.h"

#include <QJsonArray>
#include <QJsonDocument>
#include <QMetaObject>
#include <QUuid>

#include <algorithm>

QStringList claudeArguments(const ClaudeStartOptions &options) {
    QStringList args{"-p",
                     "--input-format", "stream-json",
                     "--output-format", "stream-json",
                     "--verbose",
                     "--include-partial-messages",
                     "--permission-prompt-tool", "stdio",
                     "--thinking-display", "summarized"};
    if (!options.resumeId.isEmpty()) {
        args << "--resume" << options.resumeId;
        if (options.fork)
            args << "--fork-session";
    }
    if (!options.sessionId.isEmpty())
        args << "--session-id" << options.sessionId;
    if (!options.name.isEmpty())
        args << "-n" << options.name;
    if (!options.model.isEmpty())
        args << "--model" << options.model;
    if (!options.effort.isEmpty())
        args << "--effort" << options.effort;
    if (!options.permissionMode.isEmpty())
        // The control request calls the ordinary mode `default`; the flag calls it `manual`.
        args << "--permission-mode" << (options.permissionMode == "default" ? QStringLiteral("manual") : options.permissionMode);
    args << options.extraArgs;
    // Last: `-w` takes an optional name, which must not swallow another option.
    if (options.useWorktree) {
        args << "-w";
        if (!options.worktree.isEmpty())
            args << options.worktree;
    }
    return args;
}

// What `claude` gets of the app's environment: the server's list (ADR 0037,
// packages/claude-code/src/claude-code-env.ts), which test/arquitetura holds equal to this one. It is
// a list of what passes because `claude` runs commands: a list of what is dropped lets through the
// secret nobody thought of naming.
static const QStringList kClaudeEnvNames{
    // Who and where: `claude` finds its login in ~/.claude, its commands need a shell and PATH.
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "COLORTERM", "LANG", "LANGUAGE", "TZ", "TMPDIR", "TMP", "TEMP",
    // Which login `claude` uses.
    "CLAUDE_CONFIG_DIR",
    // The user's key agent (git over ssh). The session bus, `XDG_RUNTIME_DIR` (where the bus and
    // graphical session sockets live) and the graphical session stay out: the commands of `claude`
    // should reach neither the keyring nor the screen.
    "SSH_AUTH_SOCK",
    // The network: proxy and certificates of the machine.
    "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy",
    "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR"};
// Whole families that hold no secret: the locale and the folders of the session.
static const QStringList kClaudeEnvPrefixes{"LC_", "XDG_"};
// The exception in `XDG_*`: the bus and the graphical session.
static const QStringList kClaudeEnvDenied{"XDG_RUNTIME_DIR"};

QProcessEnvironment claudeEnvironment(const QProcessEnvironment &inherited, const ClaudeStartOptions &options) {
    QProcessEnvironment env;
    for (const QString &key : inherited.keys()) {
        if (kClaudeEnvDenied.contains(key))
            continue;
        const bool family = std::any_of(kClaudeEnvPrefixes.cbegin(), kClaudeEnvPrefixes.cend(),
                                        [&key](const QString &prefix) { return key.startsWith(prefix); });
        if (family || kClaudeEnvNames.contains(key))
            env.insert(key, inherited.value(key));
    }
    env.insert("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS", "1");
    for (auto it = options.extraEnv.cbegin(); it != options.extraEnv.cend(); ++it)
        env.insert(it.key(), it.value());
    return env;
}

// ---- ClaudeProcess ----

void ClaudeProcess::markStarted(qint64 pid) {
    if (m_started || m_finished)
        return;
    m_started = true;
    m_pid = pid;
    const QList<QByteArray> held = m_held;
    m_held.clear();
    for (const QByteArray &bytes : held)
        write(bytes);
    // Deferred: the caller that made the process connects after it returns.
    QMetaObject::invokeMethod(this, [this, pid] { emit started(pid); }, Qt::QueuedConnection);
}

void ClaudeProcess::markFinished(int exitCode, const QString &error, bool startFailed) {
    if (m_finished)
        return;
    if (!m_buffer.trimmed().isEmpty())
        receive("\n");
    m_finished = true;
    m_startFailed = startFailed;
    m_held.clear();
    const auto pending = m_pending;
    m_pending.clear();
    for (const ControlCallback &done : pending) {
        if (!done)
            continue;
        ClaudeControlReply reply;
        reply.errorCode = "process_exited";
        reply.error = error.isEmpty() ? QStringLiteral("The process ended") : error;
        done(reply);
    }
    emit finished(exitCode, error);
}

void ClaudeProcess::receive(const QByteArray &chunk) {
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

void ClaudeProcess::receiveLine(const QJsonObject &object) {
    const QString type = object.value("type").toString();
    if (type == "control_response") {
        const QJsonObject envelope = object.value("response").toObject();
        const QString id = envelope.value("request_id").toString();
        const auto it = m_pending.find(id);
        if (it == m_pending.end())
            return;
        const ControlCallback done = it.value();
        m_pending.erase(it);
        if (!done)
            return;
        ClaudeControlReply reply;
        reply.ok = envelope.value("subtype").toString() == "success";
        reply.response = envelope.value("response").toObject();
        if (!reply.ok) {
            reply.errorCode = envelope.value("error_code").toString();
            reply.error = envelope.value("error").toString();
        }
        done(reply);
    } else if (type == "control_request") {
        emit controlRequest(object.value("request_id").toString(), object.value("request").toObject());
    } else if (type == "control_cancel_request") {
        emit controlCancelled(object.value("request_id").toString());
    } else {
        emit line(object);
    }
}

void ClaudeProcess::send(const QJsonObject &object) {
    if (m_finished)
        return;
    const QByteArray bytes = QJsonDocument(object).toJson(QJsonDocument::Compact) + '\n';
    if (m_started)
        write(bytes);
    else
        m_held << bytes;
}

void ClaudeProcess::writeLine(const QJsonObject &object) {
    send(object);
}

QString ClaudeProcess::sendUser(const QJsonValue &content, const QString &uuid) {
    const QString id = uuid.isEmpty() ? QUuid::createUuid().toString(QUuid::WithoutBraces) : uuid;
    send({{"type", "user"},
          {"message", QJsonObject{{"role", "user"}, {"content", content}}},
          {"uuid", id}});
    return id;
}

QString ClaudeProcess::request(const QString &subtype, const QJsonObject &args, ControlCallback done) {
    if (m_finished) {
        if (done) {
            ClaudeControlReply reply;
            reply.errorCode = "process_exited";
            reply.error = QStringLiteral("The process ended");
            done(reply);
        }
        return {};
    }
    const QString id = QStringLiteral("cd-%1-%2").arg(++m_counter).arg(QUuid::createUuid().toString(QUuid::Id128).left(8));
    QJsonObject body = args;
    body.insert("subtype", subtype);
    m_pending.insert(id, std::move(done));
    send({{"type", "control_request"}, {"request_id", id}, {"request", body}});
    return id;
}

void ClaudeProcess::respond(const QString &requestId, const QJsonObject &body) {
    send({{"type", "control_response"},
          {"response", QJsonObject{{"subtype", "success"}, {"request_id", requestId}, {"response", body}}}});
}

void ClaudeProcess::respondError(const QString &requestId, const QString &error) {
    send({{"type", "control_response"},
          {"response", QJsonObject{{"subtype", "error"}, {"request_id", requestId}, {"error", error}}}});
}
