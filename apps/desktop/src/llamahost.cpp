#include "llamahost.h"

#include <QCoreApplication>
#include <QDir>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QPointer>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QStandardPaths>
#include <QTcpServer>
#include <QUrl>

#include <memory>

#include <signal.h>
#include <sys/prctl.h>
#include <unistd.h>

#include "agentprograms.h"
#include "llamainstall.h"

namespace {

constexpr int kOutputTail = 8000;
constexpr int kStopGraceMs = 4000;

QString programId() {
    return QStringLiteral("local-model");
}

// What the program gets of the person's environment: where it is, who it runs as, how to read the terminal's language, and the
// variables that choose or find a graphics card or its drivers (llama.cpp reads the families below). Everything else is left out,
// so a token exported in the shell does not reach it. `LLAMA_ARG_*` is never let through: it can set the address, the key and the
// web interface the app turns off.
bool allowedName(const QString &name) {
    static const QStringList exact = {"PATH", "HOME", "USER", "LOGNAME", "LANG", "LANGUAGE", "TZ", "TMPDIR", "TMP", "TEMP",
                                      "LD_LIBRARY_PATH", "VK_ICD_FILENAMES", "VK_DRIVER_FILES", "OCL_ICD_VENDORS"};
    static const QStringList prefixes = {"LC_",   "XDG_",  "GGML_", "CUDA_", "HIP_",  "ROCR_", "HSA_",
                                         "MUSA_", "SYCL_", "ONEAPI_", "ZE_", "MESA_", "RADV_", "AMD_"};
    if (name == QLatin1String("XDG_RUNTIME_DIR")) // the session bus is not needed to compute, and it is a way to the person's session
        return false;
    if (exact.contains(name))
        return true;
    for (const QString &prefix : prefixes)
        if (name.startsWith(prefix))
            return true;
    return false;
}

QString randomKey() {
    QByteArray bytes(32, 0);
    QRandomGenerator::system()->fillRange(reinterpret_cast<quint32 *>(bytes.data()), bytes.size() / int(sizeof(quint32)));
    return QString::fromLatin1(bytes.toHex());
}

} // namespace

LlamaHost::LlamaHost(QObject *parent) : QObject(parent) {
    // The server is on this computer: a proxy of the person's environment must never see the prompt or the key.
    m_http.setProxy(QNetworkProxy::NoProxy);
    m_idle.setSingleShot(true);
    m_idle.setInterval(kIdleMs);
    connect(&m_idle, &QTimer::timeout, this, [this] {
        if (m_state == State::Ready && m_leases == 0 && m_waiters.isEmpty())
            stop();
    });
    m_loadTimer.setSingleShot(true);
    connect(&m_loadTimer, &QTimer::timeout, this, [this] {
        if (m_state != State::Starting)
            return;
        const QString output = m_output;
        failStart(QStringLiteral("timeout"), tidy(output));
    });
    m_pollTimer.setInterval(m_pollMs);
    connect(&m_pollTimer, &QTimer::timeout, this, &LlamaHost::poll);
    if (QCoreApplication::instance())
        connect(QCoreApplication::instance(), &QCoreApplication::aboutToQuit, this, [this] {
            m_waiters.clear();
            if (m_process && m_process->state() != QProcess::NotRunning) {
                m_process->terminate();
                if (!m_process->waitForFinished(kStopGraceMs)) {
                    m_process->kill();
                    m_process->waitForFinished(1000);
                }
            }
        });
}

LlamaHost::~LlamaHost() {
    m_waiters.clear();
    for (QProcess *process : {m_process.data()}) {
        if (!process || process->state() == QProcess::NotRunning)
            continue;
        process->disconnect(this);
        process->terminate();
        if (!process->waitForFinished(kStopGraceMs)) {
            process->kill();
            process->waitForFinished(1000);
        }
    }
}

// ---- What is static ----

QList<LlamaHost::Candidate> LlamaHost::candidateList(const std::function<QString()> &app) {
    const AgentProgram *row = AgentPrograms::find(programId());
    if (!row)
        return {};
    // The tests' (or the person's own) variable names THE program: nothing else is looked at.
    if (const QString chosen = qEnvironmentVariable(row->pathVariable.toUtf8().constData()); !chosen.isEmpty()) {
        const QString path = chosen.contains('/') ? QFileInfo(chosen).absoluteFilePath() : QStandardPaths::findExecutable(chosen);
        return !path.isEmpty() && QFileInfo(path).isExecutable() ? QList<Candidate>{{path, QStringLiteral("env")}} : QList<Candidate>{};
    }
    QList<Candidate> list;
    if (const QString onPath = QStandardPaths::findExecutable(row->executable); !onPath.isEmpty())
        list << Candidate{onPath, QStringLiteral("path")};
    const QString own = app ? app() : LlamaInstall::appExecutable();
    if (!own.isEmpty() && (list.isEmpty() || list.first().path != own))
        list << Candidate{own, QStringLiteral("app")};
    return list;
}

QString LlamaHost::executable() {
    const QList<Candidate> list = candidateList({});
    return list.isEmpty() ? QString() : list.first().path;
}

int LlamaHost::buildOf(const QString &versionText) {
    static const QRegularExpression build(QStringLiteral("\\(build\\s+(\\d+)"));
    const auto match = build.match(versionText);
    return match.hasMatch() ? match.captured(1).toInt() : -1;
}

bool LlamaHost::isAllowedVariable(const QString &name) {
    return allowedName(name);
}

QProcessEnvironment LlamaHost::environmentFor(const QProcessEnvironment &app, const QByteArray &key) {
    QProcessEnvironment out;
    for (const QString &name : app.keys())
        if (allowedName(name))
            out.insert(name, app.value(name));
    if (!key.isEmpty())
        out.insert(QStringLiteral("LLAMA_API_KEY"), QString::fromLatin1(key));
    return out;
}

QStringList LlamaHost::argumentsFor(const LocalModel &model, const QString &file, int port) {
    return {QStringLiteral("-m"),      file,
            QStringLiteral("--host"),  QStringLiteral("127.0.0.1"),
            QStringLiteral("--port"),  QString::number(port),
            QStringLiteral("-c"),      QString::number(model.contextTokens > 0 ? model.contextTokens : LocalModels::kDefaultContext),
            // One slot: with more, the server splits the context between them and a chat would get a fraction of it.
            QStringLiteral("-np"),     QStringLiteral("1"),
            QStringLiteral("--no-webui"), QStringLiteral("--jinja")};
}

QString LlamaHost::classifyExit(const QString &output, int exitCode, QProcess::ExitStatus status) {
    // Seen with the real program (b13368, `-c` far over what the memory holds): "failed to initialize the context: std::bad_alloc",
    // exit 1. The others are the messages of the backends it is built on (ggml's allocator, CUDA, Vulkan) for the same thing, and
    // the kernel's own way of ending a process that took too much memory (SIGKILL).
    static const QRegularExpression memory(
        QStringLiteral("bad_alloc|out of memory|failed to allocate|unable to allocate|cannot allocate memory|not enough memory|"
                       "insufficient memory|ErrorOutOfDeviceMemory|ErrorOutOfHostMemory|cudaMalloc failed"),
        QRegularExpression::CaseInsensitiveOption);
    if (memory.match(output).hasMatch())
        return QStringLiteral("memory");
    if (status == QProcess::CrashExit && exitCode == SIGKILL)
        return QStringLiteral("memory");
    return QStringLiteral("process");
}

QString LlamaHost::tidy(const QString &output) {
    static const QRegularExpression folders(QStringLiteral("(?<![\\w.-])/(?:[^\\s'\":]+/)+"));
    QStringList lines;
    for (QString line : output.split('\n')) {
        line = line.trimmed();
        if (line.isEmpty())
            continue;
        line.replace(folders, QString());
        // The program's lines start with a clock ("0.00.016.101 E ..."): the words are what matters.
        static const QRegularExpression clock(QStringLiteral("^\\d+(\\.\\d+)+\\s+[A-Z]\\s+"));
        line.remove(clock);
        lines << line;
    }
    const QString joined = lines.mid(qMax(0, int(lines.size()) - 3)).join(QStringLiteral(" | "));
    return joined.left(300);
}

// ---- The version ----

// Runs a program of the list and calls back with whether it started and what it said (both streams): the version, the devices.
void LlamaHost::runProgram(const QString &path, const QStringList &arguments, int timeoutMs,
                           std::function<void(bool started, const QString &text)> done) {
    auto *process = new QProcess(this);
    process->setProcessChannelMode(QProcess::MergedChannels); // the real one writes the version on stderr
    process->setProcessEnvironment(environmentFor(QProcessEnvironment::systemEnvironment(), {}));
    process->setWorkingDirectory(QDir::tempPath());
    auto finished = std::make_shared<bool>(false);
    QPointer<LlamaHost> self(this);
    auto finish = [self, process, done, finished](bool started) {
        if (*finished)
            return;
        *finished = true;
        const QString text = QString::fromUtf8(process->readAll());
        process->deleteLater();
        if (self)
            done(started, text);
    };
    connect(process, &QProcess::errorOccurred, process, [finish](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            finish(false);
    });
    connect(process, &QProcess::finished, process, [finish](int, QProcess::ExitStatus) { finish(true); });
    QTimer::singleShot(timeoutMs, process, [process] { process->kill(); });
    process->start(path, arguments);
}

void LlamaHost::ensureVersion(std::function<void(bool, int, const QString &)> then) {
    if (m_versionRead) {
        then(true, m_build, m_versionText);
        return;
    }
    const QList<Candidate> list = candidates();
    if (list.isEmpty()) {
        then(false, -1, {});
        return;
    }
    tryProgram(list, 0, false, -1, {}, std::move(then));
}

// The person's program first; the next one only when it is not there or is a build the app does not use.
void LlamaHost::tryProgram(QList<Candidate> list, int index, bool anyFound, int firstBuild, QString firstText,
                           std::function<void(bool, int, const QString &)> then) {
    QPointer<LlamaHost> self(this);
    const QString path = list.at(index).path;
    runProgram(path, {QStringLiteral("--version")}, 15000,
               [self, list, index, anyFound, firstBuild, firstText, then](bool started, const QString &text) mutable {
                   if (!self)
                       return;
                   const int build = started ? buildOf(text) : -1;
                   if (build >= LocalModels::kMinServerBuild) {
                       // Only a build the app can use is remembered: the person may install or update the program with the window open.
                       const bool changed = self->m_program != list.at(index).path;
                       self->m_versionRead = true;
                       self->m_versionText = text;
                       self->m_build = build;
                       self->m_program = list.at(index).path;
                       self->m_programBuild = build;
                       self->m_programSource = list.at(index).source;
                       if (changed)
                           emit self->programChanged();
                       then(true, build, text);
                       return;
                   }
                   if (started && !anyFound) { // the first program that exists is the one the error is about
                       anyFound = true;
                       firstBuild = build;
                       firstText = text;
                   }
                   if (index + 1 < list.size()) {
                       self->tryProgram(list, index + 1, anyFound, firstBuild, firstText, then);
                       return;
                   }
                   self->m_versionRead = false;
                   self->m_versionText = firstText;
                   self->m_build = firstBuild;
                   if (!self->m_program.isEmpty()) {
                       self->m_program.clear();
                       self->m_programSource.clear();
                       self->m_programBuild = -1;
                       emit self->programChanged();
                   }
                   then(anyFound, firstBuild, firstText);
               });
}

void LlamaHost::forgetProgram() {
    m_versionRead = false;
}

void LlamaHost::listDevices(std::function<void(const QString &)> done) {
    ensureVersion([this, done = std::move(done)](bool found, int build, const QString &) {
        if (!found || build < LocalModels::kMinServerBuild || m_program.isEmpty()) {
            done({});
            return;
        }
        runProgram(m_program, {QStringLiteral("--list-devices")}, 30000, [done](bool started, const QString &text) { done(started ? text : QString()); });
    });
}

void LlamaHost::checkSetup(std::function<void(const AgentSetup &)> done) {
    ensureVersion([done = std::move(done)](bool found, int build, const QString &) {
        if (!found) {
            done({AgentSetup::Missing, {}});
            return;
        }
        if (build < LocalModels::kMinServerBuild) {
            done({AgentSetup::Unsupported, build < 0 ? QStringLiteral("?") : QString::number(build)});
            return;
        }
        done({AgentSetup::Ready, QString::number(build)});
    });
}

// ---- Leases ----

void LlamaHost::acquire(const LocalModel &model, QObject *owner, std::function<void(const LlamaReady &)> done) {
    m_waiters.append({model, owner, std::move(done)});
    m_idle.stop();
    pump();
}

void LlamaHost::release() {
    if (m_leases > 0) {
        --m_leases;
        emit leasesChanged();
    }
    if (m_leases > 0)
        return;
    if (m_state == State::Ready && m_waiters.isEmpty())
        m_idle.start();
    pump(); // another model may be waiting for the one that just stopped being used
}

void LlamaHost::pump() {
    // Someone that went away is not waited for.
    m_waiters.removeIf([](const Waiter &waiter) { return !waiter.owner; });
    if (m_waiters.isEmpty())
        return;
    const LocalModel target = m_waiters.first().model;
    switch (m_state) {
    case State::Stopped:
        startFor(target);
        break;
    case State::Starting:
    case State::Stopping:
        break; // the end of either runs pump() again
    case State::Ready:
        if (m_modelId == target.id)
            deliver();
        else if (m_leases == 0)
            stop();
        break;
    }
}

void LlamaHost::deliver() {
    // Every waiter for the model that runs; the others stay for their turn.
    QList<Waiter> mine, others;
    for (const Waiter &waiter : std::as_const(m_waiters))
        (waiter.model.id == m_modelId ? mine : others) << waiter;
    m_waiters = others;
    for (const Waiter &waiter : mine) {
        if (!waiter.owner)
            continue;
        LlamaReady ready;
        ready.ok = true;
        ready.model = m_modelId;
        ready.contextTokens = m_contextTokens;
        ready.efforts = m_efforts;
        ++m_leases;
        emit leasesChanged();
        waiter.done(ready);
    }
    m_idle.stop();
}

// ---- Starting ----

void LlamaHost::startFor(const LocalModel &model) {
    m_death.clear();
    m_deathDetail.clear();
    m_modelId = model.id;
    if (!LocalModels::isDownloaded(model)) {
        failStart(QStringLiteral("modelFile"), model.name);
        return;
    }
    m_state = State::Starting;
    m_output.clear();
    emit stateChanged();
    QPointer<LlamaHost> self(this);
    ensureVersion([self, model](bool found, int build, const QString &) {
        if (!self || self->m_state != State::Starting || self->m_modelId != model.id)
            return;
        if (!found) {
            self->failStart(QStringLiteral("missing"), {});
            return;
        }
        if (build < model.requiredBuild()) {
            self->failStart(QStringLiteral("version"), build < 0 ? QStringLiteral("?") : QString::number(build));
            return;
        }
        QTcpServer probe;
        if (!probe.listen(QHostAddress::LocalHost, 0)) {
            self->failStart(QStringLiteral("process"), QStringLiteral("no free port"));
            return;
        }
        self->m_port = probe.serverPort();
        probe.close();
        self->m_key = randomKey().toLatin1();

        auto *process = new QProcess(self);
        process->setProcessChannelMode(QProcess::MergedChannels);
        process->setProcessEnvironment(environmentFor(QProcessEnvironment::systemEnvironment(), self->m_key));
        process->setWorkingDirectory(QDir::tempPath());
        // The kernel ends it when the app does, also when the app is killed: nothing is left holding the memory of a model. The
        // lambda runs in the child, between fork and exec: only calls that are safe there.
        const pid_t parent = ::getpid();
        process->setChildProcessModifier([parent] {
            ::prctl(PR_SET_PDEATHSIG, SIGKILL);
            if (::getppid() != parent) // the app died before the line above
                ::_exit(1);
        });
        self->m_process = process;
        connect(process, &QProcess::readyRead, self, [self, process] {
            if (!self || self->m_process != process)
                return;
            self->m_output += QString::fromUtf8(process->readAll());
            if (self->m_output.size() > kOutputTail)
                self->m_output = self->m_output.right(kOutputTail);
        });
        connect(process, &QProcess::errorOccurred, self, [self, process](QProcess::ProcessError error) {
            if (error == QProcess::FailedToStart && self && self->m_process == process && self->m_state == State::Starting)
                self->failStart(QStringLiteral("missing"), {});
        });
        connect(process, &QProcess::finished, self, [self, process](int code, QProcess::ExitStatus status) {
            if (self)
                self->onFinished(process, code, status);
        });
        process->start(self->m_program, argumentsFor(model, LocalModels::pathOf(model), self->m_port));
        self->m_loadTimer.start(self->m_loadMs);
        self->m_pollTimer.start(self->m_pollMs);
    });
}

void LlamaHost::failStart(const QString &kind, const QString &detail) {
    m_loadTimer.stop();
    m_pollTimer.stop();
    const QString model = m_modelId;
    // A process that is still there (a timeout) is ended; what it leaves is not a death.
    if (m_process && m_process->state() != QProcess::NotRunning) {
        m_stopped << m_process;
        m_process->terminate();
        QPointer<QProcess> process = m_process;
        QTimer::singleShot(kStopGraceMs, process, [process] {
            if (process && process->state() != QProcess::NotRunning)
                process->kill();
        });
        m_state = State::Stopping;
    } else {
        m_state = State::Stopped;
    }
    m_process = nullptr;
    emit stateChanged();
    // Everyone that waited for this model is told; the others get their turn.
    QList<Waiter> mine, others;
    for (const Waiter &waiter : std::as_const(m_waiters))
        (waiter.model.id == model ? mine : others) << waiter;
    m_waiters = others;
    for (const Waiter &waiter : mine) {
        if (!waiter.owner)
            continue;
        LlamaReady failed;
        failed.kind = kind;
        failed.detail = detail;
        failed.model = model;
        waiter.done(failed);
    }
    m_modelId.clear();
    pump();
}

void LlamaHost::poll() {
    if (m_state != State::Starting || m_polling || m_port == 0)
        return;
    m_polling = true;
    QNetworkReply *reply = send(QStringLiteral("GET"), QStringLiteral("/health"), {}, false, 3000);
    QPointer<LlamaHost> self(this);
    connect(reply, &QNetworkReply::finished, reply, [self, reply] {
        reply->deleteLater();
        if (!self)
            return;
        self->m_polling = false;
        if (self->m_state != State::Starting || reply->error() != QNetworkReply::NoError)
            return; // 503 "Loading model", or not listening yet
        // It is up. What it opened comes from its own mouth: the context of the slot and the effort levels of the template.
        QNetworkReply *props = self->send(QStringLiteral("GET"), QStringLiteral("/props"), {}, false, 10000);
        connect(props, &QNetworkReply::finished, props, [self, props] {
            props->deleteLater();
            if (!self || self->m_state != State::Starting)
                return;
            if (props->error() != QNetworkReply::NoError) {
                self->failStart(QStringLiteral("process"), tidy(self->m_output));
                return;
            }
            self->becameReady(QJsonDocument::fromJson(props->readAll()).object());
        });
    });
}

void LlamaHost::becameReady(const QJsonObject &props) {
    m_loadTimer.stop();
    m_pollTimer.stop();
    m_contextTokens = props.value("default_generation_settings").toObject().value("n_ctx").toInt();
    m_efforts.clear();
    for (const QJsonValue &level : props.value("chat_template_caps").toObject().value("reasoning_effort_levels").toArray())
        if (level.isString())
            m_efforts << level.toString();
    m_state = State::Ready;
    emit stateChanged();
    deliver();
    if (m_leases == 0 && m_waiters.isEmpty())
        m_idle.start();
    pump();
}

void LlamaHost::onFinished(QProcess *process, int exitCode, QProcess::ExitStatus status) {
    const bool asked = m_stopped.contains(process);
    m_stopped.removeAll(process);
    m_stopped.removeAll(nullptr);
    const QString output = m_process == process ? m_output : QString();
    process->deleteLater();
    if (asked) {
        // What the app ended on purpose: a stop, or a start it gave up on.
        if (m_process == nullptr && m_state == State::Stopping) {
            m_state = State::Stopped;
            emit stateChanged();
            pump();
        }
        return;
    }
    if (m_process != process)
        return;
    m_loadTimer.stop();
    m_pollTimer.stop();
    m_idle.stop();
    m_process = nullptr;
    const QString kind = classifyExit(output, exitCode, status);
    const QString detail = tidy(output);
    if (m_state == State::Starting) {
        failStart(kind, detail); // nobody is left to stop: the process is gone
        return;
    }
    // It ended while the app thought it was serving: the sessions find out from their requests, and ask for the reason here.
    m_death = kind;
    m_deathDetail = detail;
    m_state = State::Stopped;
    m_modelId.clear();
    emit stateChanged();
    pump();
}

void LlamaHost::stop() {
    m_idle.stop();
    m_loadTimer.stop();
    m_pollTimer.stop();
    if (!m_process || m_process->state() == QProcess::NotRunning) {
        m_process = nullptr;
        m_state = State::Stopped;
        m_modelId.clear();
        emit stateChanged();
        pump();
        return;
    }
    QPointer<QProcess> process = m_process;
    m_stopped << process;
    m_process = nullptr;
    m_state = State::Stopping;
    m_modelId.clear();
    emit stateChanged();
    process->terminate();
    QTimer::singleShot(kStopGraceMs, process, [process] {
        if (process && process->state() != QProcess::NotRunning)
            process->kill();
    });
}

qint64 LlamaHost::pid() const {
    return m_process && m_process->state() == QProcess::Running ? m_process->processId() : 0;
}

QString LlamaHost::baseUrl() const {
    return m_port ? QStringLiteral("http://127.0.0.1:%1").arg(m_port) : QString();
}

// ---- HTTP ----

QNetworkReply *LlamaHost::send(const QString &method, const QString &path, const QJsonObject &body, bool stream, int timeoutMs) {
    QNetworkRequest request(QUrl(baseUrl() + path));
    request.setRawHeader("Authorization", "Bearer " + m_key);
    request.setTransferTimeout(timeoutMs);
    request.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
    if (stream)
        request.setRawHeader("Accept", "text/event-stream");
    if (method == QLatin1String("GET"))
        return m_http.get(request);
    request.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    return m_http.post(request, QJsonDocument(body).toJson(QJsonDocument::Compact));
}

QNetworkReply *LlamaHost::get(const QString &path) {
    return m_state == State::Ready ? send(QStringLiteral("GET"), path, {}, false, 30000) : nullptr;
}

QNetworkReply *LlamaHost::post(const QString &path, const QJsonObject &body, bool stream) {
    // A stream may wait a long time for its first word (a big prompt on a slow processor): no timeout of idleness.
    return m_state == State::Ready ? send(QStringLiteral("POST"), path, body, stream, stream ? 0 : 60000) : nullptr;
}
