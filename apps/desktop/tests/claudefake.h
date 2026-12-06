#pragma once

// A fake Claude Code data folder (and a fake /proc) in a directory the test
// owns, for ClaudeSessions' tests and the window tests. Nothing here touches
// the real ~/.claude. Header-only so a test needs no CMake line.

#include <QByteArray>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QString>
#include <QStringList>
#include <QTest>
#include <QVariantMap>

namespace testsupport {

class FakeClaudeFolder {
public:
    // `root` is a directory the caller owns (a QTemporaryDir path).
    explicit FakeClaudeFolder(const QString &root) : m_data(root + "/claude"), m_proc(root + "/proc") {
        QDir().mkpath(m_data + "/sessions");
        QDir().mkpath(m_data + "/projects");
        QDir().mkpath(m_proc);
    }

    QString data() const { return m_data; }
    QString proc() const { return m_proc; }

    // Claude Code's rule for the folder name of a working directory.
    static QString slug(const QString &cwd) {
        QString out = cwd;
        for (QChar &ch : out)
            if (!ch.isLetterOrNumber() || ch.unicode() > 127)
                ch = '-';
        return out;
    }

    static QByteArray fixture(const QString &relative) {
        const QString path = QFINDTESTDATA("fixtures/claude/" + relative);
        QFile file(path);
        return file.open(QIODevice::ReadOnly) ? file.readAll() : QByteArray();
    }

    // Writes `contents` as projects/<slug(cwd)>/<id>.jsonl, with this modification time.
    QString addTranscriptText(const QString &sessionId, const QString &cwd, const QByteArray &contents,
                              const QDateTime &modified) {
        const QString directory = m_data + "/projects/" + slug(cwd);
        QDir().mkpath(directory);
        const QString path = directory + "/" + sessionId + ".jsonl";
        QFile file(path);
        if (!file.open(QIODevice::WriteOnly))
            return {};
        file.write(contents);
        file.setFileTime(modified, QFileDevice::FileModificationTime);
        file.close();
        return path;
    }
    // A recorded transcript (tests/fixtures/claude/transcripts/<name>.jsonl).
    QString addTranscript(const QString &fixtureName, const QString &sessionId, const QString &cwd,
                          const QDateTime &modified) {
        return addTranscriptText(sessionId, cwd, fixture("transcripts/" + fixtureName + ".jsonl"), modified);
    }
    static bool append(const QString &path, const QByteArray &bytes) {
        QFile file(path);
        if (!file.open(QIODevice::Append))
            return false;
        file.write(bytes);
        return true;
    }

    // sessions/<pid>.json from a recorded entry, with fields overridden. In
    // place, like a process rewriting its file.
    QString addRegistry(const QString &fixtureName, qint64 pid, const QVariantMap &overrides = {}) {
        QJsonObject object = QJsonDocument::fromJson(fixture("sessions/" + fixtureName + ".json")).object();
        object["pid"] = double(pid);
        for (auto it = overrides.begin(); it != overrides.end(); ++it)
            object[it.key()] = QJsonValue::fromVariant(it.value());
        const QString path = m_data + "/sessions/" + QString::number(pid) + ".json";
        QFile file(path);
        if (!file.open(QIODevice::WriteOnly | QIODevice::Truncate))
            return {};
        file.write(QJsonDocument(object).toJson(QJsonDocument::Compact));
        return path;
    }
    // The same, written beside it and renamed over it (an atomic replace).
    QString replaceRegistry(const QString &fixtureName, qint64 pid, const QVariantMap &overrides = {}) {
        const QString path = m_data + "/sessions/" + QString::number(pid) + ".json";
        const QByteArray before = registryBytes(pid);
        QJsonObject object = QJsonDocument::fromJson(before.isEmpty() ? fixture("sessions/" + fixtureName + ".json")
                                                                      : before).object();
        object["pid"] = double(pid);
        for (auto it = overrides.begin(); it != overrides.end(); ++it)
            object[it.key()] = QJsonValue::fromVariant(it.value());
        const QString temp = path + ".tmp";
        QFile file(temp);
        if (!file.open(QIODevice::WriteOnly | QIODevice::Truncate))
            return {};
        file.write(QJsonDocument(object).toJson(QJsonDocument::Compact));
        file.close();
        QFile::remove(path);
        QFile::rename(temp, path);
        return path;
    }
    QByteArray registryBytes(qint64 pid) const {
        QFile file(m_data + "/sessions/" + QString::number(pid) + ".json");
        return file.open(QIODevice::ReadOnly) ? file.readAll() : QByteArray();
    }
    bool removeRegistry(qint64 pid) { return QFile::remove(m_data + "/sessions/" + QString::number(pid) + ".json"); }

    // /proc/<pid>/stat as Linux writes it: field 22 is the start time, and the
    // name in field 2 may hold spaces and parentheses.
    void setLive(qint64 pid, const QString &procStart, const QString &state = "S") {
        QDir().mkpath(m_proc + "/" + QString::number(pid));
        QFile file(m_proc + "/" + QString::number(pid) + "/stat");
        if (!file.open(QIODevice::WriteOnly | QIODevice::Truncate))
            return;
        file.write(QByteArray::number(pid) + " (claude (x) y) " + state.toUtf8()
                   + " 1 1 1 0 -1 4194560 100 0 0 0 1 1 0 0 20 0 1 0 " + procStart.toUtf8() + " 123456 789 18446744073709551615\n");
    }
    void kill(qint64 pid) { QDir(m_proc + "/" + QString::number(pid)).removeRecursively(); }

    // The start time recorded in a registry entry, so a test can make it live.
    QString procStartOf(qint64 pid) const {
        return QJsonDocument::fromJson(registryBytes(pid)).object().value("procStart").toString();
    }

    // Ticket 271: `<transcript minus .jsonl>/subagents/agent-<id>.meta.json`,
    // as Claude Code writes it for a subagent of that session; `meta` overrides
    // the recorded fields (agentType, description, toolUseId, requestShape,
    // model, finished). In place, like a process rewriting its file.
    static QString addSubagentMeta(const QString &transcriptPath, const QString &agentId, const QVariantMap &meta) {
        QString base = transcriptPath;
        base.chop(6); // ".jsonl"
        const QString directory = base + "/subagents";
        QDir().mkpath(directory);
        QJsonObject object = QJsonDocument::fromJson(fixture("transcripts/subagents/agent-ac724e567936e8958.meta.json")).object();
        for (auto it = meta.begin(); it != meta.end(); ++it)
            object[it.key()] = QJsonValue::fromVariant(it.value());
        const QString path = directory + "/agent-" + agentId + ".meta.json";
        QFile file(path);
        if (!file.open(QIODevice::WriteOnly | QIODevice::Truncate))
            return {};
        file.write(QJsonDocument(object).toJson(QJsonDocument::Compact));
        return path;
    }

private:
    QString m_data;
    QString m_proc;
};

} // namespace testsupport
