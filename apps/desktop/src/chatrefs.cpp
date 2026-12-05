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

    bool terminal = false;
    bool files = false;
    QStringList mentions{turn.message};
    for (const TraceEntry &entry : turn.traceEntries) {
        if (entry.kind == "tool") {
            terminal = terminal || isShell(entry);
            files = files || (!isShell(entry) && isFileTool(entry));
        }
        mentions << entry.summary;
    }
    const QString haystack = mentions.join('\n');

    static const QRegularExpression worktreeWords("\\b(worktree|deploy|branch|preview)\\b",
                                                  QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression localUrl("https?://(localhost|127\\.0\\.0\\.1|\\[::1\\]|[\\w.-]+\\.braid\\.local)\\b",
                                             QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression artifactWord("\\bartefatos?\\b", QRegularExpression::CaseInsensitiveOption);

    auto tool = [&refs](const QString &name) { refs << ChatRef{ChatRef::Tool, name, {}, {}}; };
    if (terminal)
        tool("terminal");
    if (files)
        tool("files");
    if (haystack.contains(worktreeWords))
        tool("worktree");
    if (haystack.contains(localUrl))
        tool("browser");
    // A mention of "artefatos" with no artifact of its own opens the panel.
    if (artifacts.isEmpty() && haystack.contains(artifactWord))
        tool("artifacts");
    return refs;
}
