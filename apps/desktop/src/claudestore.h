#pragma once

#include <QFileSystemWatcher>
#include <QHash>
#include <QObject>
#include <QString>
#include <QStringList>
#include <QTimer>
#include <QVariantMap>

class Workspace;

// What the app reads of Claude Code's own folder (`$CLAUDE_CONFIG_DIR`, else `~/.claude`; injected,
// so the tests and `--demo` use a fake one). It answers about ONE session at a time, by its id (the
// session of a local chat: where its history and folder are, and whether another program has it
// open), and gives the folder picker the folders Claude Code worked in. It lists no session: the
// ones made outside Candeia are not shown anywhere (spec #282). It only reads: it never writes the
// folder, never reads its `*.key` files and never talks to a session's socket. The formats are
// Claude Code's own and change between versions: see .agents/local/claude-code/files.md.
//
// `session(id)` is a QVariantMap, empty when nothing is known of the id, else with every key:
//   id, cwd, folderLabel, branch ("" when none)
//   open            a live process has it; status "busy" | "idle" | "waiting", "" when saved
//   origin          "terminal" | "claudeApp" | "candeia" | "sdk" | "other", "" when saved
//   pid             the live process (0 when saved)
//   transcriptPath, hasTranscript   the file the history is read from (the path a session
//                   with no history yet will get, hasTranscript false)
//
// An id once asked about is followed: its answer is kept, read again when the registry of the
// running processes changes (inotify) or the window comes back to the front, and `changed` says
// when it differs. There is no timer that asks again.
class ClaudeStore : public QObject {
    Q_OBJECT

public:
    static constexpr int kRecentFolders = 30;

    static QString defaultDataDir();
    // The folder name Claude Code gives a working directory under projects/:
    // every character that is not an ASCII letter or digit becomes '-'.
    static QString projectSlug(const QString &cwd);

    // `procRoot` is where /proc/<pid>/stat is read to tell a live process from a stale
    // registry entry: a fake in the tests and `--demo`. `workspace` is optional.
    explicit ClaudeStore(const QString &dataDir, const QString &procRoot = "/proc", Workspace *workspace = nullptr,
                         QObject *parent = nullptr);

    // What is known of the session (kept, see above).
    QVariantMap session(const QString &id);
    // The same, read from the disk now.
    QVariantMap read(const QString &id);
    // The folders of the saved sessions, newest first, each once.
    QStringList recentFolders(int limit = kRecentFolders) const;
    // Reads the followed sessions again now (the watchers do it by themselves).
    void refresh();

signals:
    void changed();

private:
    struct Registered {
        qint64 pid = 0;
        QString sessionId, cwd, entrypoint, status;
        qint64 updatedAt = 0;
    };

    QList<Registered> registry() const;
    bool isAlive(qint64 pid, const QString &procStart) const;
    QVariantMap look(const QString &id, const QList<Registered> &live) const;
    QString transcriptOf(const QString &id) const;
    void watch();

    QString m_dataDir, m_procRoot;
    QFileSystemWatcher m_watcher;
    QTimer m_delay; // a burst of events makes one read
    QHash<QString, QVariantMap> m_followed;
};
