#include "agentprograms.h"

#include <QObject>
#include <QFileInfo>
#include <QStandardPaths>

namespace {

QList<AgentProgram> build() {
    return {
        AgentProgram{"claude", "Claude Code", "Claude (local)", "claude", "CANDEIA_CLAUDE", "claude auth login", true, true, true, {}},
        AgentProgram{"opencode", "OpenCode", "OpenCode (local)", "opencode", "CANDEIA_OPENCODE", "opencode auth login", false, false, false, {}},
        AgentProgram{"codex", "Codex", "Codex (local)", "codex", "CANDEIA_CODEX", "codex login", false, false, false,
                     "npm install -g @openai/codex@0.180"},
    };
}

// Old conversations with a model of a computer (ADR 0091) are still read: their program is no row any more, only a name.
QString oldName(const QString &id) {
    return id == QLatin1String("local-model") ? QObject::tr("Model on this computer") : id;
}

} // namespace

// Claude Code, OpenCode and the like are brand names: the same in every language.
QString AgentProgram::displayName() const {
    return name;
}

QString AgentProgram::displayLabel() const {
    return label;
}

QVariantMap AgentProgram::toVariant() const {
    return {{"id", id},
            {"name", displayName()},
            {"label", displayLabel()},
            {"executable", executable},
            {"loginCommand", loginCommand},
            {"startOptions", startOptions},
            {"updateCommand", updateCommand}};
}

QList<AgentProgram> AgentPrograms::all() {
    static const QList<AgentProgram> programs = build();
    return programs;
}

const AgentProgram *AgentPrograms::find(const QString &id) {
    static const QList<AgentProgram> programs = build();
    for (const AgentProgram &program : programs)
        if (program.id == id)
            return &program;
    return nullptr;
}

QString AgentPrograms::defaultId() {
    return QStringLiteral("claude");
}

QString AgentPrograms::labelOf(const QString &id) {
    const AgentProgram *program = find(id);
    return program ? program->displayLabel() : oldName(id);
}

QString AgentPrograms::nameOf(const QString &id) {
    const AgentProgram *program = find(id);
    return program ? program->displayName() : oldName(id);
}

QString AgentPrograms::executableOf(const AgentProgram &program) {
    if (const QString chosen = qEnvironmentVariable(program.pathVariable.toUtf8().constData()); !chosen.isEmpty())
        // A path is resolved here: the program runs in another folder. A bare name stays for PATH.
        return chosen.contains('/') ? QFileInfo(chosen).absoluteFilePath() : chosen;
    const QString found = QStandardPaths::findExecutable(program.executable);
    return found.isEmpty() ? program.executable : found;
}
