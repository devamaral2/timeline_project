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

QString promptOf(const QJsonObject &line) {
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
        return commandText(value);
    return value;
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

QString promptTextFull(const QJsonObject &line) {
    return promptOf(line);
}

Place readPlace(const QString &path) {
    Place place;
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return place;
    const qint64 start = qMax<qint64>(0, file.size() - kTailBytes);
    if (!file.seek(start))
        return place;
    for (const QByteArray &line : lines(file.read(kTailBytes), start > 0)) {
        if (!line.contains("\"cwd\":\"") && !line.contains("\"gitBranch\":\""))
            continue;
        const QJsonObject parsed = object(line);
        if (const QString cwd = text(parsed.value("cwd")); !cwd.isEmpty())
            place.cwd = cwd;
        if (parsed.value("gitBranch").isString())
            place.branch = text(parsed.value("gitBranch"));
    }
    if (place.branch == "HEAD")
        place.branch.clear();
    return place;
}

} // namespace ClaudeTranscript
