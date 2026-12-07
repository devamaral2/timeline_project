#include "claudestore.h"

#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <algorithm>

#include "claudetranscript.h"
#include "workspace.h"

namespace {

constexpr int kCoalesceMs = 60;
constexpr qint64 kMaxRegistryBytes = 64 * 1024;

// `<pid>.json`: a `<pid>.<hash>.key` beside it is never opened.
bool isRegistryName(const QString &name) {
    static const QRegularExpression entry("^\\d+\\.json$");
    return entry.match(name).hasMatch();
}

} // namespace

QString ClaudeStore::defaultDataDir() {
    const QString configured = qEnvironmentVariable("CLAUDE_CONFIG_DIR");
    return configured.isEmpty() ? QDir::homePath() + "/.claude" : configured;
}

QString ClaudeStore::projectSlug(const QString &cwd) {
    QString slug = cwd;
    for (QChar &ch : slug)
        if (ch.unicode() > 127 || !ch.isLetterOrNumber())
            ch = '-';
    return slug;
}

ClaudeStore::ClaudeStore(const QString &dataDir, const QString &procRoot, Workspace *workspace, QObject *parent)
    : QObject(parent), m_dataDir(QDir::cleanPath(dataDir)), m_procRoot(procRoot) {
    m_delay.setSingleShot(true);
    m_delay.setInterval(kCoalesceMs);
    connect(&m_delay, &QTimer::timeout, this, &ClaudeStore::refresh);
    // Not restarted: a process writing all the time must not postpone the read forever.
    const auto later = [this] {
        if (!m_delay.isActive())
            m_delay.start();
    };
    connect(&m_watcher, &QFileSystemWatcher::directoryChanged, this, later);
    connect(&m_watcher, &QFileSystemWatcher::fileChanged, this, later);
    // A process that was killed leaves its file behind and no event: coming back to the window checks.
    if (workspace)
        connect(workspace, &Workspace::windowActiveChanged, this, [workspace, later] {
            if (workspace->windowActive())
                later();
        });
}

bool ClaudeStore::isAlive(qint64 pid, const QString &procStart) const {
    // The process exists and is the one that registered: field 22 of /proc/<pid>/stat (its start
    // time) equals `procStart`, so a reused pid is not taken for it. Fields count after the last
    // ')', since the name in field 2 may hold anything. A zombie has exited.
    QFile file(m_procRoot + "/" + QString::number(pid) + "/stat");
    if (procStart.isEmpty() || !file.open(QIODevice::ReadOnly))
        return false;
    const QByteArray line = file.read(4096);
    const qsizetype close = line.lastIndexOf(')');
    if (close < 0)
        return false;
    const QList<QByteArray> fields = line.mid(close + 2).trimmed().split(' ');
    if (fields.size() < 20)
        return false;
    const QByteArray state = fields.at(0);
    return state != "Z" && state != "X" && QString::fromLatin1(fields.at(19)) == procStart;
}

QList<ClaudeStore::Registered> ClaudeStore::registry() const {
    QList<Registered> live;
    const QString directory = m_dataDir + "/sessions";
    for (const QString &name : QDir(directory).entryList(QDir::Files, QDir::Name)) {
        if (!isRegistryName(name))
            continue;
        QFile file(directory + "/" + name);
        if (!file.open(QIODevice::ReadOnly) || file.size() > kMaxRegistryBytes)
            continue;
        QJsonParseError error;
        const QJsonObject object = QJsonDocument::fromJson(file.readAll(), &error).object();
        if (error.error != QJsonParseError::NoError)
            continue; // half written: the next event brings the whole file
        Registered item;
        item.pid = object.value("pid").toInteger(name.section('.', 0, 0).toLongLong());
        item.sessionId = object.value("sessionId").toString();
        item.cwd = object.value("cwd").toString();
        item.entrypoint = object.value("entrypoint").toString();
        item.status = object.value("status").toString();
        item.updatedAt = qint64(object.value("updatedAt").toDouble());
        const QJsonValue start = object.value("procStart");
        const QString procStart = start.isString()   ? start.toString()
                                  : start.isDouble() ? QString::number(start.toInteger())
                                                     : QString();
        if (item.pid > 0 && !item.sessionId.isEmpty() && isAlive(item.pid, procStart))
            live << item;
    }
    return live;
}

// The newest `projects/<slug>/<id>.jsonl`: a worktree session is under the worktree's own folder.
QString ClaudeStore::transcriptOf(const QString &id) const {
    const QString projects = m_dataDir + "/projects/";
    QString found;
    QDateTime newest;
    for (const QString &folder : QDir(projects).entryList(QDir::Dirs | QDir::NoDotAndDotDot)) {
        const QFileInfo info(projects + folder + "/" + id + ".jsonl");
        if (info.isFile() && (found.isEmpty() || info.lastModified() > newest)) {
            found = info.filePath();
            newest = info.lastModified();
        }
    }
    return found;
}

QVariantMap ClaudeStore::look(const QString &id, const QList<Registered> &live) const {
    // Several processes can hold one session: the most recently updated entry speaks for it.
    const Registered *entry = nullptr;
    for (const Registered &candidate : live)
        if (candidate.sessionId == id
            && (!entry || candidate.updatedAt > entry->updatedAt
                || (candidate.updatedAt == entry->updatedAt && candidate.pid > entry->pid)))
            entry = &candidate;
    const QString transcript = transcriptOf(id);
    if (!entry && transcript.isEmpty())
        return {};
    const ClaudeTranscript::Place place = transcript.isEmpty() ? ClaudeTranscript::Place() : ClaudeTranscript::readPlace(transcript);
    const QString cwd = entry && !entry->cwd.isEmpty() ? entry->cwd : place.cwd;
    QString status, origin;
    if (entry) {
        status = entry->status == "busy" || entry->status == "waiting" ? entry->status : QString("idle");
        origin = entry->entrypoint == "candeia"          ? QString("candeia")
                 : entry->entrypoint == "cli"            ? QString("terminal")
                 : entry->entrypoint == "claude-desktop" ? QString("claudeApp")
                 : entry->entrypoint.startsWith("sdk")   ? QString("sdk")
                                                         : QString("other");
    }
    return {{"id", id},
            {"cwd", cwd},
            {"folderLabel", cwd.isEmpty() ? QString() : QFileInfo(QDir::cleanPath(cwd)).fileName()},
            {"branch", place.branch},
            {"open", entry != nullptr},
            {"status", status},
            {"origin", origin},
            {"pid", entry ? entry->pid : qint64(0)},
            {"transcriptPath", !transcript.isEmpty() ? transcript
                                                     : m_dataDir + "/projects/" + projectSlug(cwd) + "/" + id + ".jsonl"},
            {"hasTranscript", !transcript.isEmpty()}};
}

QVariantMap ClaudeStore::session(const QString &id) {
    const auto kept = m_followed.constFind(id);
    return kept != m_followed.constEnd() ? *kept : read(id);
}

QVariantMap ClaudeStore::read(const QString &id) {
    // The id is a file name: nothing that could walk out of the folder.
    if (id.isEmpty() || id.contains('/') || id.startsWith('.'))
        return {};
    const QVariantMap row = look(id, registry());
    m_followed.insert(id, row);
    watch();
    return row;
}

void ClaudeStore::refresh() {
    m_delay.stop();
    const QList<Registered> live = registry();
    bool differs = false;
    for (auto it = m_followed.begin(); it != m_followed.end(); ++it) {
        const QVariantMap row = look(it.key(), live);
        if (row != it.value()) {
            it.value() = row;
            differs = true;
        }
    }
    watch();
    if (differs)
        emit changed();
}

// The registry's folder (a process starting or ending) and its files (a process changing in place,
// which its folder does not tell). The data folder too, so a registry made later is seen.
void ClaudeStore::watch() {
    QStringList wanted;
    if (QFileInfo(m_dataDir).isDir())
        wanted << m_dataDir;
    const QString sessions = m_dataDir + "/sessions";
    if (QFileInfo(sessions).isDir()) {
        wanted << sessions;
        for (const QString &name : QDir(sessions).entryList(QDir::Files))
            if (isRegistryName(name))
                wanted << sessions + "/" + name;
    }
    const QStringList watched = m_watcher.directories() + m_watcher.files();
    QStringList missing;
    for (const QString &path : std::as_const(wanted))
        if (!watched.contains(path))
            missing << path;
    if (!missing.isEmpty())
        m_watcher.addPaths(missing);
}

QStringList ClaudeStore::recentFolders(int limit) const {
    // One folder of projects/ per working directory: its newest transcript says where and when.
    QList<QPair<qint64, QString>> newest;
    const QString projects = m_dataDir + "/projects/";
    for (const QString &folder : QDir(projects).entryList(QDir::Dirs | QDir::NoDotAndDotDot)) {
        QDirIterator it(projects + folder, {"*.jsonl"}, QDir::Files);
        qint64 modified = -1;
        QString path;
        while (it.hasNext()) {
            it.next();
            if (const qint64 at = it.fileInfo().lastModified().toMSecsSinceEpoch(); at > modified) {
                modified = at;
                path = it.filePath();
            }
        }
        if (!path.isEmpty())
            newest << qMakePair(modified, path);
    }
    std::sort(newest.begin(), newest.end(), [](const auto &a, const auto &b) { return a.first > b.first; });
    QStringList folders;
    for (const auto &entry : std::as_const(newest)) {
        if (folders.size() >= limit)
            break;
        const QString cwd = ClaudeTranscript::readPlace(entry.second).cwd;
        if (!cwd.isEmpty() && !folders.contains(cwd))
            folders << cwd;
    }
    return folders;
}
