#include "codexclient.h"

#include <QDir>
#include <QProcess>
#include <QTimer>

#include <memory>

#include "agentprograms.h"
#include "codexpolicy.h"
#include "codexsession.h"

namespace {

QString executable() {
    return AgentPrograms::executableOf(*AgentPrograms::find("codex"));
}

// A short command, collected whole, with the environment the program is given (never the app's own).
void runShort(QObject *context, const QStringList &args, std::function<void(bool started, int exitCode, const QString &out)> done) {
    auto *process = new QProcess(context);
    process->setWorkingDirectory(QDir::homePath());
    process->setProcessEnvironment(codex::environment(QProcessEnvironment::systemEnvironment()));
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
    QObject::connect(process, &QProcess::finished, process, [finish](int code, QProcess::ExitStatus status) {
        finish(true, status == QProcess::NormalExit ? code : -1);
    });
    QTimer::singleShot(15000, process, [process] { process->kill(); });
    process->start(executable(), args);
}

} // namespace

AgentSession *CodexClient::openSession(ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent) {
    CodexLaunch launch;
    launch.program = program();
    launch.executable = executable();
    launch.arguments = {"app-server"};
    launch.environment = codex::environment(QProcessEnvironment::systemEnvironment());
    launch.loginCommand = AgentPrograms::find("codex")->loginCommand;
    // The folders of rule files, where the program looks for them: read in memory by name and form, never kept.
    const QString codexHome = qEnvironmentVariable("CODEX_HOME");
    launch.rulesGate = [codexHome](const QString &folder) { return codex::rulesReason(folder, codexHome, QDir::homePath()); };
    return new CodexSession(launch, conversation, options, parent);
}

void CodexClient::checkSetup(std::function<void(const AgentSetup &)> done) {
    runShort(this, {"--version"}, [this, done](bool started, int code, const QString &out) {
        if (!started || code != 0) {
            done({AgentSetup::Missing, {}});
            return;
        }
        const QString version = codex::parseVersion(out);
        if (!codex::versionServes(version)) {
            done({codex::versionIsOlder(version) ? AgentSetup::Outdated : AgentSetup::Unsupported, version});
            return;
        }
        // Without an account the command ends with a failure; with one it ends well. The login file itself is never opened here.
        runShort(this, {"login", "status"}, [version, done](bool, int status, const QString &) {
            done({status == 0 ? AgentSetup::Ready : AgentSetup::NotLoggedIn, version});
        });
    });
}
