#include "opencodeclient.h"

#include <QDir>
#include <QPointer>
#include <QProcess>
#include <QTimer>

#include <memory>

#include "acpsession.h"
#include "agentprograms.h"
#include "opencodepolicy.h"

namespace {

QString executable() {
    return AgentPrograms::executableOf(*AgentPrograms::find("opencode"));
}

// A short command, collected whole, with the environment the program is given (never the app's own).
void runShort(QObject *context, const QStringList &args, const QString &folder,
              std::function<void(bool started, int exitCode, const QString &out)> done) {
    auto *process = new QProcess(context);
    process->setWorkingDirectory(folder.isEmpty() ? QDir::homePath() : folder);
    process->setProcessEnvironment(opencode::environment(QProcessEnvironment::systemEnvironment()));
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

AgentSession *OpenCodeClient::openSession(ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent) {
    AcpLaunch launch;
    launch.program = program();
    launch.executable = executable();
    launch.arguments = {"acp"};
    launch.environment = opencode::environment(QProcessEnvironment::systemEnvironment());
    launch.loginCommand = AgentPrograms::find("opencode")->loginCommand;
    launch.versionServes = opencode::versionServes;
    launch.isAuthError = opencode::isAuthError;
    QPointer<OpenCodeClient> self(this);
    launch.gate = [self](const QString &folder, std::function<void(const QString &)> done) {
        if (!self) {
            done(QStringLiteral("gone"));
            return;
        }
        // The sources of the configuration, as the program itself reads them for this folder: ours must be the last, and no other
        // may say anything about letting a tool run on its own. Read in memory; nothing of it is kept.
        runShort(self, {"debug", "config", "--standalone"}, folder, [done](bool started, int code, const QString &out) {
            if (!started || code != 0) {
                done(QStringLiteral("unreadable"));
                return;
            }
            done(opencode::judgeConfigSources(out.toUtf8()).reason);
        });
    };
    return new AcpSession(launch, conversation, options, parent);
}

void OpenCodeClient::checkSetup(std::function<void(const AgentSetup &)> done) {
    runShort(this, {"--version"}, {}, [this, done](bool started, int code, const QString &out) {
        if (!started || code != 0) {
            done({AgentSetup::Missing, {}});
            return;
        }
        const QString version = opencode::parseVersion(out);
        if (!opencode::versionServes(version)) {
            done({AgentSetup::Unsupported, version});
            return;
        }
        runShort(this, {"auth", "list", "--standalone"}, {}, [version, done](bool, int, const QString &list) {
            done({opencode::listsNoAccount(list) ? AgentSetup::NotLoggedIn : AgentSetup::Ready, version});
        });
    });
}
