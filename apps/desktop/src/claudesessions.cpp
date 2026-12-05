#include "claudesessions.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QTimeZone>
#include <algorithm>
#include <cerrno>
#include <sys/syscall.h>
#include <unistd.h>

#include "agenda.h"

#ifndef SYS_pidfd_open
#define SYS_pidfd_open 434
#endif

namespace {

// A burst of file events (a session writing a line, then its state) makes one read.
constexpr int kCoalesceMs = 60;
// Transcripts read per turn of the event loop, so the window never stalls on
// the first read of hundreds of files.
constexpr int kChunk = 8;
constexpr qint64 kMaxRegistryBytes = 64 * 1024;

QString folderLabelOf(const QString &cwd) {
    if (cwd.isEmpty())
        return {};
    const QString clean = QDir::cleanPath(cwd);
    return clean == "/" ? clean : QFileInfo(clean).fileName();
}

// Newest activity first; the id settles a tie, so the order never shuffles between reads.
bool newer(const QVariantMap &a, const QVariantMap &b) {
    const qint64 left = a.value("lastActivityMs").toLongLong(), right = b.value("lastActivityMs").toLongLong();
    return left != right ? left > right : a.value("id").toString() < b.value("id").toString();
}

QVariantList groupsOf(const QVariantList &rows) {
    QVariantList groups;
    QHash<QString, int> index;
    for (const QVariant &value : rows) {
        const QVariantMap row = value.toMap();
        const QString folder = row.value("cwd").toString();
        if (!index.contains(folder)) {
            index.insert(folder, int(groups.size()));
            groups << QVariantMap{{"folder", folder}, {"folderLabel", row.value("folderLabel")}, {"rows", QVariantList()}};
        }
        QVariantMap group = groups[index.value(folder)].toMap();
        QVariantList members = group.value("rows").toList();
        members << row;
        group["rows"] = members;
        groups[index.value(folder)] = group;
    }
    return groups;
}

} // namespace

QString ClaudeSessions::defaultDataDir() {
    const QString configured = qEnvironmentVariable("CLAUDE_CONFIG_DIR");
    return configured.isEmpty() ? QDir::homePath() + "/.claude" : configured;
}

QString ClaudeSessions::projectSlug(const QString &cwd) {
    QString slug = cwd;
    for (QChar &ch : slug)
        if (ch.unicode() > 127 || !ch.isLetterOrNumber())
            ch = '-';
    return slug;
}

QString ClaudeSessions::timeLabel(qint64 ms, const QDateTime &now) {
    if (ms <= 0)
        return {};
    const QTimeZone zone(Agenda::zoneName());
    const QDateTime when = QDateTime::fromMSecsSinceEpoch(ms, zone);
    return when.date() == now.toTimeZone(zone).date() ? when.toString("HH:mm") : when.toString("dd/MM");
}

ClaudeSessions::ClaudeSessions(const QString &dataDir, const QString &procRoot, Workspace *workspace, QObject *parent)
    : QObject(parent), m_dataDir(QDir::cleanPath(dataDir)), m_procRoot(procRoot), m_workspace(workspace) {
    m_scanTimer.setSingleShot(true);
    m_scanTimer.setInterval(kCoalesceMs);
    m_chunkTimer.setSingleShot(true);
    m_chunkTimer.setInterval(0);
    connect(&m_scanTimer, &QTimer::timeout, this, &ClaudeSessions::scan);
    connect(&m_chunkTimer, &QTimer::timeout, this, &ClaudeSessions::processPending);
    connect(&m_watcher, &QFileSystemWatcher::directoryChanged, this, [this] { scheduleScan(); });
    connect(&m_watcher, &QFileSystemWatcher::fileChanged, this, [this] { scheduleScan(); });
    if (m_workspace) {
        connect(m_workspace, &Workspace::sidebarSearchChanged, this, &ClaudeSessions::applyFilter);
        // Coming back to the window re-checks the processes (a registry file a
        // killed process left behind has no event; on /proc a pidfd covers it).
        connect(m_workspace, &Workspace::windowActiveChanged, this, [this] {
            if (m_workspace->windowActive())
                scheduleScan();
        });
    }
    m_scanTimer.start(0);
}

ClaudeSessions::~ClaudeSessions() {
    for (const PidWatch &watch : std::as_const(m_pidWatches)) {
        delete watch.notifier;
        ::close(watch.fd);
    }
}

QString ClaudeSessions::query() const {
    return m_workspace ? m_workspace->sidebarSearch().trimmed().toLower() : QString();
}

void ClaudeSessions::setClock(Clock clock) {
    m_clock = std::move(clock);
    rebuild();
}

void ClaudeSessions::refresh() {
    scan();
}

void ClaudeSessions::addOwnedPid(qint64 pid) {
    if (m_owned.contains(pid))
        return;
    m_owned.insert(pid);
    rebuild();
}

void ClaudeSessions::removeOwnedPid(qint64 pid) {
    if (m_owned.remove(pid))
        rebuild();
}

QVariantMap ClaudeSessions::session(const QString &id) const {
    for (const QVariantMap &row : m_openAll)
        if (row.value("id").toString() == id)
            return row;
    for (const QVariantMap &row : m_savedAll)
        if (row.value("id").toString() == id)
            return row;
    return {};
}

QString ClaudeSessions::transcriptPath(const QString &id) const {
    return session(id).value("transcriptPath").toString();
}

void ClaudeSessions::scheduleScan() {
    // Not restarted: a session appending all the time must not postpone the read forever.
    if (!m_scanTimer.isActive())
        m_scanTimer.start();
}

void ClaudeSessions::scan() {
    m_scanTimer.stop();
    readRegistry();
    listTranscripts();
    m_firstScanDone = true;
    rebuild();
    syncWatches();
    if (m_pending.isEmpty()) {
        if (!m_loaded) {
            m_loaded = true;
            emit loadedChanged();
            emit rowsChanged();
        }
    } else {
        m_chunkTimer.start();
    }
}

bool ClaudeSessions::isAlive(qint64 pid, const QString &procStart) const {
    // The process exists and is the one that registered: field 22 of
    // /proc/<pid>/stat (its start time) equals `procStart`, so a reused pid is
    // not taken for it. Fields count after the last ')', since the name in
    // field 2 may hold anything. A zombie has exited.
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

void ClaudeSessions::readRegistry() {
    m_live.clear();
    const QString directory = m_dataDir + "/sessions";
    static const QRegularExpression entry("^\\d+\\.json$");
    for (const QString &name : QDir(directory).entryList(QDir::Files, QDir::Name)) {
        if (!entry.match(name).hasMatch())
            continue; // a `<pid>.<hash>.key` is never opened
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
        item.name = object.value("name").toString();
        item.nameSource = object.value("nameSource").toString();
        item.status = object.value("status").toString();
        item.startedAt = qint64(object.value("startedAt").toDouble());
        item.updatedAt = qint64(object.value("updatedAt").toDouble());
        const QJsonValue start = object.value("procStart");
        item.procStart = start.isString() ? start.toString() : start.isDouble() ? QString::number(start.toInteger()) : QString();
        item.file = directory + "/" + name;
        if (item.pid > 0 && !item.sessionId.isEmpty() && isAlive(item.pid, item.procStart))
            m_live << item;
    }
}

void ClaudeSessions::listTranscripts() {
    const QString projects = m_dataDir + "/projects";
    QSet<QString> seen;
    QList<QFileInfo> changed;
    for (const QString &folder : QDir(projects).entryList(QDir::Dirs | QDir::NoDotAndDotDot)) {
        // One level only: `<slug>/<id>/subagents`, `<slug>/memory` and the like are not sessions.
        for (const QFileInfo &info : QDir(projects + "/" + folder).entryInfoList({"*.jsonl"}, QDir::Files)) {
            seen.insert(info.filePath());
            const auto cached = m_saved.constFind(info.filePath());
            if (cached == m_saved.constEnd() || cached->size != info.size()
                || cached->modifiedMs != info.lastModified().toMSecsSinceEpoch())
                changed << info;
        }
    }
    for (auto it = m_saved.begin(); it != m_saved.end();)
        it = seen.contains(it.key()) ? std::next(it) : m_saved.erase(it);
    std::sort(changed.begin(), changed.end(),
              [](const QFileInfo &a, const QFileInfo &b) { return a.lastModified() > b.lastModified(); });
    m_pending.clear();
    for (const QFileInfo &info : changed)
        m_pending << info.filePath();
}

void ClaudeSessions::processPending() {
    for (int i = 0; i < kChunk && !m_pending.isEmpty(); ++i) {
        const QString path = m_pending.takeFirst();
        const QFileInfo info(path);
        if (!info.exists())
            continue;
        Saved saved = m_saved.value(path);
        saved.path = path;
        saved.id = info.completeBaseName();
        // Stat before reading: a line appended meanwhile makes the next scan read again.
        saved.size = info.size();
        saved.modifiedMs = info.lastModified().toMSecsSinceEpoch();
        saved.tail = ClaudeTranscript::readTail(path);
        if (!saved.head.found)
            saved.head = ClaudeTranscript::readHead(path);
        m_saved.insert(path, saved);
    }
    rebuild();
    if (!m_pending.isEmpty()) {
        m_chunkTimer.start();
    } else if (!m_loaded) {
        m_loaded = true;
        emit loadedChanged();
        emit rowsChanged();
    }
}

QString ClaudeSessions::expectedPath(const QString &cwd, const QString &id) const {
    return m_dataDir + "/projects/" + projectSlug(cwd) + "/" + id + ".jsonl";
}

QString ClaudeSessions::originOf(const Registered &entry) const {
    if (m_owned.contains(entry.pid) || entry.entrypoint == "candeia")
        return "candeia";
    if (entry.entrypoint == "cli")
        return "terminal";
    if (entry.entrypoint == "claude-desktop")
        return "claudeApp";
    if (entry.entrypoint.startsWith("sdk"))
        return "sdk";
    return "other";
}

QVariantMap ClaudeSessions::savedRow(const Saved &saved) const {
    const QString cwd = !saved.tail.cwd.isEmpty() ? saved.tail.cwd : saved.head.cwd;
    QString title = !saved.tail.title.isEmpty() ? saved.tail.title
                    : !saved.head.firstPrompt.isEmpty() ? saved.head.firstPrompt : saved.tail.lastPrompt;
    if (title.isEmpty())
        title = saved.id.left(8);
    const QString subtitle = saved.tail.lastPrompt != title ? saved.tail.lastPrompt : QString();
    return {{"id", saved.id},
            {"title", title},
            {"subtitle", subtitle},
            {"cwd", cwd},
            {"folderLabel", folderLabelOf(cwd)},
            {"branch", saved.tail.branch},
            {"lastActivityMs", saved.modifiedMs},
            {"timeLabel", timeLabel(saved.modifiedMs, now())},
            {"open", false},
            {"status", QString()},
            {"origin", QString()},
            {"pid", 0},
            {"transcriptPath", saved.path},
            {"hasTranscript", true}};
}

QVariantMap ClaudeSessions::openRow(const Registered &entry, const Saved *saved) const {
    const QString cwd = !entry.cwd.isEmpty() ? entry.cwd : saved ? (!saved->tail.cwd.isEmpty() ? saved->tail.cwd : saved->head.cwd) : QString();
    // `derived` is a placeholder (`<folder>-NN`), not a name the person chose.
    QString title = entry.nameSource != "derived" ? entry.name : QString();
    if (title.isEmpty() && saved)
        title = !saved->tail.title.isEmpty() ? saved->tail.title
                : !saved->head.firstPrompt.isEmpty() ? saved->head.firstPrompt : saved->tail.lastPrompt;
    if (title.isEmpty())
        title = !entry.name.isEmpty() ? entry.name : entry.sessionId.left(8);
    const qint64 modified = saved ? saved->modifiedMs : 0;
    const qint64 activity = qMax(modified, entry.updatedAt);
    const QString status = entry.status == "busy" || entry.status == "waiting" ? entry.status : QString("idle");
    const QString subtitle = saved && saved->tail.lastPrompt != title ? saved->tail.lastPrompt : QString();
    return {{"id", entry.sessionId},
            {"title", title},
            {"subtitle", subtitle},
            {"cwd", cwd},
            {"folderLabel", folderLabelOf(cwd)},
            {"branch", saved ? saved->tail.branch : QString()},
            {"lastActivityMs", activity},
            {"timeLabel", timeLabel(activity, now())},
            {"open", true},
            {"status", status},
            {"origin", originOf(entry)},
            {"pid", entry.pid},
            {"transcriptPath", saved ? saved->path : expectedPath(cwd, entry.sessionId)},
            {"hasTranscript", saved != nullptr}};
}

void ClaudeSessions::rebuild() {
    if (!m_firstScanDone)
        return;
    // The newest file for an id (a forked session writes a new file, a moved
    // folder could leave two).
    QHash<QString, const Saved *> byId;
    for (const Saved &saved : std::as_const(m_saved)) {
        const auto found = byId.constFind(saved.id);
        if (found == byId.constEnd() || (*found)->modifiedMs < saved.modifiedMs)
            byId.insert(saved.id, &saved);
    }
    // Several processes can hold one session: the most recently updated entry speaks for it.
    QHash<QString, const Registered *> bestById;
    for (const Registered &entry : std::as_const(m_live)) {
        const auto found = bestById.constFind(entry.sessionId);
        if (found == bestById.constEnd() || (*found)->updatedAt < entry.updatedAt
            || ((*found)->updatedAt == entry.updatedAt && (*found)->pid < entry.pid))
            bestById.insert(entry.sessionId, &entry);
    }
    m_openAll.clear();
    for (auto it = bestById.constBegin(); it != bestById.constEnd(); ++it)
        m_openAll << openRow(**it, byId.value(it.key(), nullptr));
    m_savedAll.clear();
    for (auto it = byId.constBegin(); it != byId.constEnd(); ++it) {
        const Saved &saved = **it;
        const bool nothingToShow = saved.tail.title.isEmpty() && saved.head.firstPrompt.isEmpty() && saved.tail.lastPrompt.isEmpty();
        if (!bestById.contains(saved.id) && !nothingToShow)
            m_savedAll << savedRow(saved);
    }
    std::sort(m_openAll.begin(), m_openAll.end(), newer);
    std::sort(m_savedAll.begin(), m_savedAll.end(), newer);
    applyFilter();
}

void ClaudeSessions::applyFilter() {
    const QString needle = query();
    const auto matches = [&needle](const QVariantMap &row) {
        return needle.isEmpty() || row.value("title").toString().toLower().contains(needle)
               || row.value("cwd").toString().toLower().contains(needle)
               || row.value("branch").toString().toLower().contains(needle);
    };
    QVariantList open, recent, working;
    int recentTotal = 0;
    for (const QVariantMap &row : std::as_const(m_openAll)) {
        if (matches(row))
            open << row;
        if (row.value("status").toString() == "busy")
            working << row;
    }
    for (const QVariantMap &row : std::as_const(m_savedAll)) {
        if (!matches(row))
            continue;
        ++recentTotal;
        if (recent.size() < kRecentLimit)
            recent << row;
    }
    // Folders of every session, search aside, newest first.
    QList<QVariantMap> everything = m_openAll + m_savedAll;
    std::stable_sort(everything.begin(), everything.end(), newer);
    QStringList folders;
    for (const QVariantMap &row : everything) {
        const QString cwd = row.value("cwd").toString();
        if (!cwd.isEmpty() && !folders.contains(cwd) && folders.size() < 30)
            folders << cwd;
    }
    const QVariantList openGroups = groupsOf(open), recentGroups = groupsOf(recent);
    if (open == m_openRows && recent == m_recentRows && working == m_workingRows && folders == m_recentFolders
        && recentTotal == m_recentTotal && openGroups == m_openGroups && recentGroups == m_recentGroups)
        return;
    m_openRows = open;
    m_openGroups = openGroups;
    m_recentRows = recent;
    m_recentGroups = recentGroups;
    m_workingRows = working;
    m_recentFolders = folders;
    m_recentTotal = recentTotal;
    emit rowsChanged(); // rows arrive as they are read; `loaded` says when it is complete
}

void ClaudeSessions::syncWatches() {
    QStringList directories, files;
    if (QFileInfo::exists(m_dataDir))
        directories << m_dataDir;
    for (const QString &sub : {QStringLiteral("/sessions"), QStringLiteral("/projects")})
        if (QFileInfo(m_dataDir + sub).isDir())
            directories << m_dataDir + sub;
    for (const QString &folder : QDir(m_dataDir + "/projects").entryList(QDir::Dirs | QDir::NoDotAndDotDot))
        directories << m_dataDir + "/projects/" + folder;
    // Files change in place without telling their directory: watch the ones
    // that do (a live process's entry, and the history of an open session).
    QHash<QString, const Saved *> byId;
    for (const Saved &saved : std::as_const(m_saved))
        byId.insert(saved.id, &saved);
    for (const Registered &entry : std::as_const(m_live)) {
        files << entry.file;
        if (const Saved *saved = byId.value(entry.sessionId, nullptr))
            files << saved->path;
        else
            files << expectedPath(entry.cwd, entry.sessionId);
    }
    files.removeIf([](const QString &path) { return !QFileInfo::exists(path); });

    const QStringList watchedDirs = m_watcher.directories(), watchedFiles = m_watcher.files();
    QStringList stale;
    for (const QString &path : watchedDirs)
        if (!directories.contains(path))
            stale << path;
    for (const QString &path : watchedFiles)
        if (!files.contains(path))
            stale << path;
    if (!stale.isEmpty())
        m_watcher.removePaths(stale);
    QStringList missing;
    for (const QString &path : directories)
        if (!watchedDirs.contains(path))
            missing << path;
    for (const QString &path : files)
        if (!watchedFiles.contains(path))
            missing << path;
    if (!missing.isEmpty())
        m_watcher.addPaths(missing);

    // A process that was killed leaves its file behind and no event; its pidfd
    // becomes readable when it exits, which is an event too.
    if (m_procRoot != "/proc")
        return;
    QSet<qint64> live;
    for (const Registered &entry : std::as_const(m_live)) {
        live.insert(entry.pid);
        const auto have = m_pidWatches.constFind(entry.pid);
        if (have != m_pidWatches.constEnd() && have->procStart == entry.procStart)
            continue;
        if (have != m_pidWatches.constEnd()) {
            delete have->notifier;
            ::close(have->fd);
            m_pidWatches.erase(m_pidWatches.find(entry.pid));
        }
        const int fd = int(::syscall(SYS_pidfd_open, entry.pid, 0));
        if (fd < 0) {
            if (errno == ESRCH)
                scheduleScan(); // it is already gone
            continue;
        }
        auto *notifier = new QSocketNotifier(fd, QSocketNotifier::Read, this);
        connect(notifier, &QSocketNotifier::activated, this, [this, notifier] {
            notifier->setEnabled(false);
            scheduleScan();
        });
        m_pidWatches.insert(entry.pid, {fd, notifier, entry.procStart});
    }
    for (auto it = m_pidWatches.begin(); it != m_pidWatches.end();) {
        if (live.contains(it.key())) {
            ++it;
            continue;
        }
        delete it->notifier;
        ::close(it->fd);
        it = m_pidWatches.erase(it);
    }
}
