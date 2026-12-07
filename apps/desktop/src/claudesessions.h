#pragma once

#include <QDateTime>
#include <QFileSystemWatcher>
#include <QHash>
#include <QObject>
#include <QSet>
#include <QSocketNotifier>
#include <QString>
#include <QStringList>
#include <QTimer>
#include <QVariantList>
#include <QVariantMap>
#include <functional>

#include "claudetranscript.h"
#include "workspace.h"

// The catalog of Claude Code Sessions on this machine (context object
// `claudeSessions`): the ones open right now, from the registry the running
// `claude` processes keep, and the saved ones, from the transcripts on disk.
// It only reads the Claude Code data folder (`$CLAUDE_CONFIG_DIR`, else
// `~/.claude`; injected, so the tests and `--demo` use a fake one) and never
// writes it, never reads its `*.key` files and never talks to a session's
// socket. The formats are Claude Code's own and change between versions: see
// .agents/local/claude-code/files.md.
//
// A row is a QVariantMap with every key always present (a missing key bound in
// QML is a warning):
//   id              the Claude Code session id (the transcript's file name)
//   title           the name: the name the person gave, else the first message
//   subtitle        the latest message, one line (may be empty)
//   cwd, folderLabel  the folder it runs in (a worktree is a folder) and its last segment
//   branch          git branch, "" when none
//   lastActivityMs  ms since epoch; timeLabel "HH:mm" today, "dd/MM" otherwise
//   open            a live process has it; status "busy" | "idle" | "waiting", "" when saved
//   origin          "terminal" | "claudeApp" | "candeia" | "sdk" | "other", "" when saved
//   pid             the live process (0 when saved)
//   transcriptPath, hasTranscript   the file the history is read from (the path a
//                   session with no history yet will get, hasTranscript false)
//
// Changes arrive by watching files (inotify through QFileSystemWatcher) and,
// for a process that dies without cleaning up, by a pidfd: there is no timer
// that asks again. A burst of events is coalesced (a short delay, not a loop).
class ClaudeSessions : public QObject {
    Q_OBJECT
    // Open now, then the saved ones that are not open, after the search of the
    // left bar (Workspace::sidebarSearch: name, folder or branch). The groups
    // are {folder, folderLabel, rows} in order of the newest row.
    Q_PROPERTY(QVariantList openRows READ openRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList openGroups READ openGroups NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList recentRows READ recentRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList recentGroups READ recentGroups NOTIFY rowsChanged)
    Q_PROPERTY(int openCount READ openCount NOTIFY rowsChanged)
    // Every match, even when recentRows shows only the first recentLimit.
    Q_PROPERTY(int recentCount READ recentCount NOTIFY rowsChanged)
    Q_PROPERTY(int recentHidden READ recentHidden NOTIFY rowsChanged)
    // The sessions working now (status busy; a session waiting for you is not
    // working), without the search: the execution drawer adds them to the tasks.
    Q_PROPERTY(QVariantList workingRows READ workingRows NOTIFY rowsChanged)
    Q_PROPERTY(int workingCount READ workingCount NOTIFY rowsChanged)
    // Open sessions that wait for the user (a permission, a question), never filtered by the search.
    Q_PROPERTY(QVariantList waitingRows READ waitingRows NOTIFY rowsChanged)
    Q_PROPERTY(int waitingCount READ waitingCount NOTIFY rowsChanged)
    // The folders of the sessions, open or saved, newest first (Ctrl+O's recent folders).
    Q_PROPERTY(QStringList recentFolders READ recentFolders NOTIFY rowsChanged)
    Q_PROPERTY(bool searching READ searching NOTIFY rowsChanged)
    Q_PROPERTY(bool noMatches READ noMatches NOTIFY rowsChanged)
    // No session at all, open or saved (once loaded).
    Q_PROPERTY(bool empty READ empty NOTIFY rowsChanged)
    // The first read of the folder is done (it is chunked so the window never stalls).
    Q_PROPERTY(bool loaded READ loaded NOTIFY loadedChanged)

public:
    using Clock = std::function<QDateTime()>;
    static constexpr int kRecentLimit = 200;

    // The data folder: `$CLAUDE_CONFIG_DIR`, else `~/.claude`.
    static QString defaultDataDir();
    // `procRoot` is where /proc/<pid>/stat is read to tell a live process from
    // a stale registry entry: a fake in the tests and `--demo`. `workspace` is
    // optional: with one, the search text and the window activity are followed.
    explicit ClaudeSessions(const QString &dataDir, const QString &procRoot = "/proc", Workspace *workspace = nullptr,
                            QObject *parent = nullptr);
    ~ClaudeSessions() override;

    // The folder name Claude Code gives a working directory under projects/:
    // every character that is not an ASCII letter or digit becomes '-'.
    static QString projectSlug(const QString &cwd);
    // "HH:mm" for a time on the same day as `now`, "dd/MM" for another day, in
    // America/Sao_Paulo like the agenda; empty for 0.
    static QString timeLabel(qint64 ms, const QDateTime &now);

    QString dataDir() const { return m_dataDir; }
    QVariantList openRows() const { return m_openRows; }
    QVariantList openGroups() const { return m_openGroups; }
    QVariantList recentRows() const { return m_recentRows; }
    QVariantList recentGroups() const { return m_recentGroups; }
    int openCount() const { return int(m_openRows.size()); }
    int recentCount() const { return m_recentTotal; }
    int recentHidden() const { return m_recentTotal - int(m_recentRows.size()); }
    QVariantList workingRows() const { return m_workingRows; }
    int workingCount() const { return int(m_workingRows.size()); }
    QVariantList waitingRows() const { return m_waitingRows; }
    int waitingCount() const { return int(m_waitingRows.size()); }
    QStringList recentFolders() const { return m_recentFolders; }
    bool searching() const { return !query().isEmpty(); }
    bool noMatches() const { return m_loaded && searching() && m_openRows.isEmpty() && m_recentTotal == 0 && !empty(); }
    bool empty() const { return m_loaded && m_openAll.isEmpty() && m_savedAll.isEmpty(); }
    bool loaded() const { return m_loaded; }

    // One session by id (open or saved, the search does not apply); an empty
    // map when unknown.
    Q_INVOKABLE QVariantMap session(const QString &id) const;
    // Where the history of a session is (or will be), "" when the id is unknown.
    Q_INVOKABLE QString transcriptPath(const QString &id) const;
    // Reads everything again now (the watchers do it by themselves).
    Q_INVOKABLE void refresh();

    // Processes this app started: their entries are "candeia" whatever the
    // entrypoint they registered. The part of the app that starts a `claude`
    // calls these with its pid.
    Q_INVOKABLE void addOwnedPid(qint64 pid);
    Q_INVOKABLE void removeOwnedPid(qint64 pid);

    void setClock(Clock clock);

signals:
    void rowsChanged();
    void loadedChanged();

private:
    struct Registered {
        qint64 pid = 0;
        QString sessionId, cwd, entrypoint, name, nameSource, status, file;
        qint64 startedAt = 0, updatedAt = 0;
        QString procStart;
    };
    struct Saved {
        QString path, id;
        qint64 size = -1, modifiedMs = 0;
        ClaudeTranscript::Tail tail;
        ClaudeTranscript::Head head;
    };

    QString query() const;
    QDateTime now() const { return m_clock ? m_clock() : QDateTime::currentDateTimeUtc(); }
    void scheduleScan();
    void scan();
    void readRegistry();
    bool isAlive(qint64 pid, const QString &procStart) const;
    // Lists the transcripts of these project folders (names under projects/)
    // and queues the new or changed ones; `collect` does the same for known
    // paths (a transcript an event named).
    void listTranscripts(const QStringList &folders, bool pruneOthers);
    void collect(const QStringList &paths);
    void processPending();
    void rebuild();
    void applyFilter();
    void syncWatches();
    QVariantMap openRow(const Registered &entry, const Saved *saved) const;
    QVariantMap savedRow(const Saved &saved) const;
    QString expectedPath(const QString &cwd, const QString &id) const;
    QString originOf(const Registered &entry) const;

    QString m_dataDir, m_procRoot;
    Workspace *m_workspace;
    Clock m_clock;
    QFileSystemWatcher m_watcher;
    QTimer m_scanTimer, m_chunkTimer;
    QList<Registered> m_live;                  // entries whose process is alive
    QHash<QString, Saved> m_saved;             // by path
    QStringList m_pending;                     // paths to read, newest first
    QSet<qint64> m_owned;
    struct PidWatch {
        int fd = -1;
        QSocketNotifier *notifier = nullptr;
        QString procStart;
    };
    QHash<qint64, PidWatch> m_pidWatches;
    QList<QVariantMap> m_openAll, m_savedAll;  // every row, newest first
    QVariantList m_openRows, m_openGroups, m_recentRows, m_recentGroups, m_workingRows, m_waitingRows;
    QStringList m_recentFolders;
    int m_recentTotal = 0;
    bool m_loaded = false;
    bool m_firstScanDone = false;
    // What the file events said changed since the last read.
    bool m_dirtyAll = true, m_dirtyRegistry = true;
    QSet<QString> m_dirtyFolders, m_touchedFiles;
};
