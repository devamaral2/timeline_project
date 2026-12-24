#include "machineprograms.h"

#include <QRegularExpression>

#include "agentprograms.h"
#include "agentsession.h"

namespace MachinePrograms {

QString versionToken(const QString &text) {
    static const QRegularExpression token("^[0-9A-Za-z][0-9A-Za-z.+_-]*");
    const auto match = token.match(text.trimmed());
    const QString found = match.hasMatch() ? match.captured(0) : QString();
    return found.size() <= 32 ? found : QString(); // the API's MAX_MACHINE_VERSION
}

MachineProgram of(AgentClient *client) {
    return {client->program(), [client](std::function<void(const MachineProgramReport &)> done) {
                client->checkSetup([done = std::move(done)](const AgentSetup &setup) {
                    MachineProgramReport report;
                    switch (setup.state) {
                    case AgentSetup::Ready:
                        report.state = QStringLiteral("ready");
                        break;
                    case AgentSetup::NotLoggedIn:
                        report.state = QStringLiteral("signed_out");
                        break;
                    case AgentSetup::Missing:
                        report.state = QStringLiteral("missing");
                        break;
                    case AgentSetup::Unsupported:
                    case AgentSetup::Outdated:
                        break;
                    }
                    if (setup.state != AgentSetup::Missing)
                        report.version = versionToken(setup.version);
                    done(report);
                });
            }};
}

QList<MachineProgram> reported(const std::function<AgentClient *(const QString &)> &clientOf) {
    QList<MachineProgram> programs;
    for (const AgentProgram &program : AgentPrograms::all())
        if (program.reportedAsAgent)
            if (AgentClient *client = clientOf(program.id))
                programs << of(client);
    return programs;
}

} // namespace MachinePrograms
