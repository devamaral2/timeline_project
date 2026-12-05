#include "claudetranscript.h"

#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QList>

namespace ClaudeTranscript {

namespace {

// A line bigger than this is a harness blob (api-request and friends), never a
// line with a prompt, title or cwd worth the parse.
constexpr int kMaxParsedLine = 256 * 1024;
constexpr int kMaxPromptChars = 140;

QJsonObject object(const QByteArray &line) {
    if (line.isEmpty() || line.size() > kMaxParsedLine)
        return {};
    QJsonParseError error;
    const QJsonDocument document = QJsonDocument::fromJson(line, &error);
    return error.error == QJsonParseError::NoError && document.isObject() ? document.object() : QJsonObject();
}

QString text(const QJsonValue &value) {
    return value.isString() ? value.toString() : QString();
}

QString oneLine(QString value) {
    value = value.simplified();
    if (value.size() > kMaxPromptChars)
        value = value.left(kMaxPromptChars - 1).trimmed() + QChar(0x2026);
    return value;
}

// The text between <tag> and </tag>, or empty.
QString between(const QString &source, const QString &tag) {
    const QString open = "<" + tag + ">";
    const int start = int(source.indexOf(open));
    if (start < 0)
        return {};
    const int end = int(source.indexOf("</" + tag + ">", start + open.size()));
    return end < 0 ? QString() : source.mid(start + open.size(), end - start - open.size()).trimmed();
}

// A slash command is recorded as <command-message>x</command-message>
// <command-name>/x</command-name><command-args>args</command-args>.
QString commandText(const QString &content) {
    QString name = between(content, "command-name");
    if (name.isEmpty())
        name = between(content, "command-message");
    if (name.isEmpty())
        return {};
    if (!name.startsWith('/'))
        name.prepend('/');
    const QString args = between(content, "command-args");
    return args.isEmpty() ? name : name + " " + args;
}

QString promptOf(const QJsonObject &line, bool cut = true) {
    if (text(line.value("type")) != "user" || line.value("isMeta").toBool() || line.value("isSidechain").toBool()
        || line.value("isCompactSummary").toBool())
        return {};
    const QJsonValue content = line.value("message").toObject().value("content");
    QString value;
    if (content.isString()) {
        value = content.toString();
    } else if (content.isArray()) {
        for (const QJsonValue &block : content.toArray()) {
            const QJsonObject item = block.toObject();
            if (text(item.value("type")) == "tool_result")
                return {};
            if (value.isEmpty() && text(item.value("type")) == "text")
                value = text(item.value("text"));
        }
    }
    value = value.trimmed();
    if (value.isEmpty() || value.startsWith("<local-command-") || value.startsWith("<system-reminder>")
        || value.startsWith("Caveat:"))
        return {};
    if (value.startsWith("<command-name>") || value.startsWith("<command-message>"))
        return cut ? oneLine(commandText(value)) : commandText(value);
    return cut ? oneLine(value) : value;
}

QList<QByteArray> lines(const QByteArray &window, bool dropFirstLine) {
    QList<QByteArray> out = window.split('\n');
    // The last element has no newline after it yet: a line still being written
    // (or the empty string after the final newline).
    if (!out.isEmpty())
        out.removeLast();
    if (dropFirstLine && !out.isEmpty())
        out.removeFirst();
    return out;
}

} // namespace

QString promptText(const QByteArray &line) {
    return promptOf(object(line));
}

QString promptTextFull(const QJsonObject &line) {
    return promptOf(line, false);
}

Tail parseTail(const QByteArray &window, bool dropFirstLine) {
    Tail tail;
    QString customTitle, agentName, aiTitle, summary;
    for (const QByteArray &line : lines(window, dropFirstLine)) {
        if (line.size() > kMaxParsedLine || line.isEmpty())
            continue;
        const bool metadata = line.contains("\"type\":\"custom-title\"") || line.contains("\"type\":\"agent-name\"")
                              || line.contains("\"type\":\"ai-title\"") || line.contains("\"type\":\"last-prompt\"")
                              || line.contains("\"type\":\"summary\"");
        const bool located = line.contains("\"cwd\":\"") || line.contains("\"gitBranch\":\"");
        if (!metadata && !located)
            continue;
        const QJsonObject parsed = object(line);
        if (parsed.isEmpty())
            continue;
        const QString type = text(parsed.value("type"));
        if (type == "custom-title" && !text(parsed.value("customTitle")).isEmpty())
            customTitle = text(parsed.value("customTitle"));
        else if (type == "agent-name" && !text(parsed.value("agentName")).isEmpty())
            agentName = text(parsed.value("agentName"));
        else if (type == "ai-title" && !text(parsed.value("aiTitle")).isEmpty())
            aiTitle = text(parsed.value("aiTitle"));
        else if (type == "summary" && !text(parsed.value("summary")).isEmpty())
            summary = text(parsed.value("summary"));
        else if (type == "last-prompt" && !text(parsed.value("lastPrompt")).isEmpty())
            tail.lastPrompt = oneLine(text(parsed.value("lastPrompt")));
        if (const QString cwd = text(parsed.value("cwd")); !cwd.isEmpty())
            tail.cwd = cwd;
        if (parsed.value("gitBranch").isString()) {
            tail.branch = text(parsed.value("gitBranch"));
            tail.hasBranch = true;
        }
    }
    tail.title = !customTitle.isEmpty() ? customTitle : !agentName.isEmpty() ? agentName : !aiTitle.isEmpty() ? aiTitle : summary;
    if (tail.branch == "HEAD")
        tail.branch.clear();
    return tail;
}

Tail readTail(const QString &path) {
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return {};
    const qint64 size = file.size();
    const qint64 start = qMax<qint64>(0, size - kTailBytes);
    if (!file.seek(start))
        return {};
    return parseTail(file.read(kTailBytes), start > 0);
}

Head readHead(const QString &path) {
    Head head;
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return head;
    QByteArray pending;
    qint64 read = 0;
    while (!file.atEnd() && read < kHeadLimitBytes) {
        const QByteArray chunk = file.read(64 * 1024);
        if (chunk.isEmpty())
            break;
        read += chunk.size();
        pending += chunk;
        qsizetype from = 0;
        for (qsizetype newline; (newline = pending.indexOf('\n', from)) >= 0; from = newline + 1) {
            const QByteArray line = pending.mid(from, newline - from);
            if (head.cwd.isEmpty() && line.contains("\"cwd\":\"") && line.size() <= kMaxParsedLine)
                head.cwd = text(object(line).value("cwd"));
            if (!line.contains("\"type\":\"user\""))
                continue;
            const QString prompt = promptText(line);
            if (!prompt.isEmpty()) {
                head.firstPrompt = prompt;
                head.found = true;
                if (head.cwd.isEmpty())
                    head.cwd = text(object(line).value("cwd"));
                return head;
            }
        }
        pending.remove(0, from);
        // A line that never ends is a blob; do not hold on to it.
        if (pending.size() > 4 * kMaxParsedLine)
            pending.clear();
    }
    return head;
}

} // namespace ClaudeTranscript
