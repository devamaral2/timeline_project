#include "chatrefs.h"

#include <QRegularExpression>
#include <QSet>

QVariantMap ChatRef::toVariant() const {
    return {{"kind", kind == Artifact ? "artifact" : "tool"}, {"tool", tool}, {"id", id}, {"name", name}};
}

namespace {

// Trace sources and labels that mean "ran a shell command" or "read or wrote
// a file"; the server writes the labels in Portuguese.
bool isShell(const TraceEntry &entry) {
    static const QSet<QString> sources = {"bash", "shell", "sh", "terminal", "exec", "execute_command", "run_command"};
    return sources.contains(entry.source.toLower()) || entry.label.contains("comando", Qt::CaseInsensitive);
}

bool isFileTool(const TraceEntry &entry) {
    static const QSet<QString> sources = {"read",  "edit",      "write",      "multiedit", "read_file", "write_file",
                                          "edit_file", "patch", "apply_patch", "glob",      "grep",      "ls"};
    return sources.contains(entry.source.toLower()) || entry.label.contains("arquivo", Qt::CaseInsensitive);
}

} // namespace

QList<ChatRef> ChatRefs::of(const Turn &turn) {
    QList<ChatRef> refs;
    QSet<QString> artifacts;
    for (const TurnEntity &entity : turn.entities)
        if (entity.kind == "artifact" && !entity.id.isEmpty() && !artifacts.contains(entity.id)) {
            artifacts.insert(entity.id);
            refs << ChatRef{ChatRef::Artifact, "artifacts", entity.id, entity.name};
        }

    // Only what the agent actually did counts: a tool entry of the trace (the
    // command it ran, the file it touched, what came back). The words of the
    // user's message or of the agent's own answer and thoughts never do.
    bool terminal = false;
    bool files = false;
    QStringList commands, evidence; // what it ran; and everything that came back too
    QStringList mentions{turn.message};
    for (const TraceEntry &entry : turn.traceEntries) {
        mentions << entry.summary;
        if (entry.kind != "tool")
            continue;
        terminal = terminal || isShell(entry);
        files = files || (!isShell(entry) && isFileTool(entry));
        commands << entry.summary;
        evidence << entry.summary;
        for (const TraceField &field : entry.fields) {
            commands << field.value;
            evidence << field.value;
        }
        for (const TraceSection &section : entry.sections)
            evidence << section.text;
    }
    const QString ran = commands.join('\n'), traced = evidence.join('\n');

    // A command or tool that touches the worktree, a deploy or the dev servers
    // (judged by the command, not by whatever a file or a command printed).
    static const QRegularExpression worktreeWork(
        "\\bgit\\s+(-C\\s+\\S+\\s+)?(worktree|branch|checkout|switch|commit|merge|rebase|push|pull|fetch|stash|status|diff|log)\\b"
        "|\\bworktree(:\\w+)?\\b|\\bdeploy\\b|\\bpnpm\\s+dev\\b|\\bdev\\.(log|pid)\\b|\\.agents/runtime",
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression localUrl("https?://(localhost|127\\.0\\.0\\.1|\\[::1\\]|[\\w.-]+\\.braid\\.local)\\b",
                                             QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression artifactWord("\\bartefatos?\\b", QRegularExpression::CaseInsensitiveOption);

    auto tool = [&refs](const QString &name) { refs << ChatRef{ChatRef::Tool, name, {}, {}}; };
    if (terminal)
        tool("terminal");
    if (files)
        tool("files");
    if (ran.contains(worktreeWork))
        tool("worktree");
    if (traced.contains(localUrl))
        tool("browser");
    // A mention of "artefatos" with no artifact of its own opens the panel.
    if (artifacts.isEmpty() && mentions.join('\n').contains(artifactWord))
        tool("artifacts");
    return refs;
}
