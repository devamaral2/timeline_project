#include "machineprograms.h"

#include <QRegularExpression>

#include "claudecode.h"

namespace MachinePrograms {

QString versionToken(const QString &text) {
    static const QRegularExpression token("^[0-9A-Za-z][0-9A-Za-z.+_-]*");
    const auto match = token.match(text.trimmed());
    const QString found = match.hasMatch() ? match.captured(0) : QString();
    return found.size() <= 32 ? found : QString(); // the API's MAX_MACHINE_VERSION
}

MachineProgram claude(ClaudeCode *code) {
    return {QStringLiteral("claude"), [code](std::function<void(const MachineProgramReport &)> done) {
                code->checkSetup([done = std::move(done)](const ClaudeSetup &setup) {
                    MachineProgramReport report;
                    report.program = QStringLiteral("claude");
                    switch (setup.state) {
                    case ClaudeSetup::Ready:
                        report.state = QStringLiteral("ready");
                        break;
                    case ClaudeSetup::NotLoggedIn:
                        report.state = QStringLiteral("signed_out");
                        break;
                    case ClaudeSetup::Missing:
                        report.state = QStringLiteral("missing");
                        break;
                    }
                    if (setup.state != ClaudeSetup::Missing)
                        report.version = versionToken(setup.version);
                    done(report);
                });
            }};
}

} // namespace MachinePrograms
