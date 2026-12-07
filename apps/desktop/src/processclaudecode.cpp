#include "processclaudecode.h"

#include <QDir>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStandardPaths>
#include <QTimer>

namespace {

// How long a process gets to leave after SIGTERM before SIGKILL.
constexpr int kKillAfterMs = 4000;

// Where `claude` runs when no folder was chosen. Never the app's own current folder: it may
// have been removed since the app started (a worktree), and `claude` refuses to run there.
QString folderOr(const QString &cwd) {
    return cwd.isEmpty() ? QDir::homePath() : cwd;
}

// A short command (`claude --version`), collected whole.
void runShort(const QString &program, const QStringList &args, QObject *context,
              std::function<void(bool started, int exitCode, const QString &out)> done) {
    auto *process = new QProcess(context);
    process->setWorkingDirectory(folderOr({}));
    process->setProcessEnvironment(claudeEnvironment(QProcessEnvironment::systemEnvironment(), {}));
    auto finished = std::make_shared<bool>(false);
    auto finish = [process, done, finished](bool started, int code) {
        if (*finished)
            return;
        *finished = true;
        const QString out = QString::fromUtf8(process->readAllStandardOutput());
        process->deleteLater();
        done(started, code, out);
    };
    QObject::connect(process, &QProcess::errorOccurred, process, [finish](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            finish(false, -1);
    });
    QObject::connect(process, &QProcess::finished, process, [finish](int code, QProcess::ExitStatus) { finish(true, code); });
    QTimer::singleShot(15000, process, [process] { process->kill(); });
    process->start(program, args);
}

} // namespace

// ---- ProcessClaudeProcess ----

ProcessClaudeProcess::ProcessClaudeProcess(const QString &program, const ClaudeStartOptions &options, QObject *parent)
    : ClaudeProcess(parent), m_process(this) {
    m_kill.setSingleShot(true);
    m_kill.setInterval(kKillAfterMs);
    connect(&m_kill, &QTimer::timeout, this, [this] { m_process.kill(); });

    m_process.setProgram(program);
    m_process.setArguments(claudeArguments(options));
    m_process.setWorkingDirectory(folderOr(options.cwd));
    m_process.setProcessEnvironment(claudeEnvironment(QProcessEnvironment::systemEnvironment(), options));

    connect(&m_process, &QProcess::started, this, [this] { markStarted(m_process.processId()); });
    connect(&m_process, &QProcess::readyReadStandardOutput, this, [this] { receive(m_process.readAllStandardOutput()); });
    connect(&m_process, &QProcess::readyReadStandardError, this,
            [this] { emit stderrText(QString::fromUtf8(m_process.readAllStandardError())); });
    connect(&m_process, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            markFinished(-1, m_process.errorString(), true);
    });
    connect(&m_process, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        receive(m_process.readAllStandardOutput());
        if (const QByteArray rest = m_process.readAllStandardError(); !rest.isEmpty())
            emit stderrText(QString::fromUtf8(rest));
        m_kill.stop();
        const QString error = status == QProcess::CrashExit && !m_terminating ? QStringLiteral("The process crashed or was killed") : QString();
        markFinished(status == QProcess::CrashExit ? -1 : code, error);
        deleteLater();
    });
    m_process.start();
}

ProcessClaudeProcess::~ProcessClaudeProcess() {
    if (m_process.state() != QProcess::NotRunning) {
        m_process.closeWriteChannel();
        m_process.terminate();
        if (!m_process.waitForFinished(1500)) {
            m_process.kill();
            m_process.waitForFinished(1000);
        }
    }
}

void ProcessClaudeProcess::write(const QByteArray &bytes) {
    if (m_process.state() == QProcess::Running)
        m_process.write(bytes);
}

void ProcessClaudeProcess::closeInput() {
    if (m_process.state() == QProcess::Running)
        m_process.closeWriteChannel();
}

void ProcessClaudeProcess::terminate() {
    if (m_process.state() != QProcess::Running)
        return;
    m_terminating = true;
    m_process.terminate();
    m_kill.start();
}

// ---- ProcessClaudeCode ----

ProcessClaudeCode::~ProcessClaudeCode() {
    for (const QPointer<ProcessClaudeProcess> &process : std::as_const(m_live))
        delete process.data(); // closes it (the destructor ends the program)
}

QString ProcessClaudeCode::executable() {
    if (const QString chosen = qEnvironmentVariable("CANDEIA_CLAUDE"); !chosen.isEmpty())
        // A path is resolved here: `claude` runs in another folder. A bare name stays for PATH.
        return chosen.contains('/') ? QFileInfo(chosen).absoluteFilePath() : chosen;
    const QString found = QStandardPaths::findExecutable("claude");
    return found.isEmpty() ? QStringLiteral("claude") : found;
}

ClaudeProcess *ProcessClaudeCode::start(const ClaudeStartOptions &options) {
    auto *process = new ProcessClaudeProcess(executable(), options, this);
    m_live.removeAll(nullptr);
    m_live << process;
    return process;
}

void ProcessClaudeCode::checkSetup(std::function<void(const ClaudeSetup &)> done) {
    const QString program = executable();
    runShort(program, {"--version"}, this, [this, program, done](bool started, int code, const QString &out) {
        if (!started || code != 0) {
            done({ClaudeSetup::Missing, {}});
            return;
        }
        const QString version = out.trimmed();
        // Only `loggedIn: false` means signed out (the rest of the JSON has the account and is
        // not read). Any other failure goes on to the start, which shows its own error.
        runShort(program, {"auth", "status"}, this, [version, done](bool, int, const QString &out) {
            const QJsonValue loggedIn = QJsonDocument::fromJson(out.toUtf8()).object().value("loggedIn");
            const bool signedOut = loggedIn.isBool() && !loggedIn.toBool();
            done({signedOut ? ClaudeSetup::NotLoggedIn : ClaudeSetup::Ready, version});
        });
    });
}
