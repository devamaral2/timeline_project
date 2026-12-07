#pragma once

#include <QHash>
#include <QObject>
#include <QSettings>
#include <QStringList>
#include <QTimer>
#include <QUrl>
#include <QVariantList>
#include <functional>

#include "localrunner.h"
#include "workspace.h"

class FolderLinks;
class QNetworkAccessManager;

// The local git worktree behind the conversation in front: which branch it is
// on, its commits, and the state of its preview environment (dev servers, the
// https://<slug>.braid.local:8443 address, the tail of its log). The API knows
// nothing about worktrees, so this lives on the desktop: it follows
// `Workspace::activeConversationId / activeProjectName`, finds the project's
// repository under the search roots, lists its worktrees, and remembers the
// worktree chosen for each conversation (the main checkout until chosen).
//
// With a Claude Code Session in front (`Workspace::activeClaudeSessionId`) the
// worktree is the one that holds the session's folder instead (ticket 273): git
// is asked from that folder, and the worktree it sits in is the one shown (its
// own folder if it is a linked worktree, its checkout if it is a subfolder). The folder is
// resolved through its symlinks, as git prints physical paths. A worktree picked in the panel
// overrides that for as long as the session has the folder it was made for (memory only), also
// across other sessions being in front meanwhile; in another folder the folder selects again.
// Everything after that is the same: branch, commits, preview, and the files and
// the terminal rooted at `path`.
//
// All reads go through a LocalRunner (git, files), none of it on the GUI
// thread. Every refresh is stamped with a generation, so the late answer of a
// conversation that is no longer in front is dropped.
class Worktree : public QObject {
    Q_OBJECT
    // False when no worktree is associated; then errorCode / errorText say why.
    Q_PROPERTY(bool available READ available NOTIFY availableChanged)
    // "" | "noProject" | "repoNotFound" | "notGitRepo" | "gitFailed" ("noProject" is
    // also a session with no folder, "notGitRepo" its folder outside any repository)
    Q_PROPERTY(QString errorCode READ errorCode NOTIFY errorChanged)
    Q_PROPERTY(QString errorText READ errorText NOTIFY errorChanged)
    // True from the start of a (re)load until the first git answers arrive.
    Q_PROPERTY(bool loading READ loading NOTIFY loadingChanged)
    Q_PROPERTY(QString projectName READ projectName NOTIFY availableChanged)
    // The main checkout of the project's repository.
    Q_PROPERTY(QString repoPath READ repoPath NOTIFY availableChanged)
    // The chosen worktree: its folder, the folder's name and its branch
    // ("(detached abc1234)" without one).
    Q_PROPERTY(QString path READ path NOTIFY worktreeChanged)
    Q_PROPERTY(QString name READ name NOTIFY worktreeChanged)
    Q_PROPERTY(QString branch READ branch NOTIFY worktreeChanged)
    Q_PROPERTY(bool isMain READ isMain NOTIFY worktreeChanged)
    // Every worktree of the repository: {path, name, branch, isMain, current}.
    Q_PROPERTY(QVariantList worktrees READ worktrees NOTIFY worktreesChanged)
    // Commits of the branch not in its base (origin/main if it exists, else
    // main); on `main` itself (or without a base) the commits of the last
    // recentDays days. commitsScope says which: "branch" | "recent".
    Q_PROPERTY(int commitCount READ commitCount NOTIFY commitsChanged)
    // [{hash (7 chars), fullHash, subject, summary, author, time (ms since epoch)}],
    // newest first, at most kMaxCommits. summary = first line of the body.
    Q_PROPERTY(QVariantList commits READ commits NOTIFY commitsChanged)
    Q_PROPERTY(QString commitsScope READ commitsScope NOTIFY commitsChanged)
    Q_PROPERTY(QString commitsBase READ commitsBase NOTIFY commitsChanged)
    Q_PROPERTY(int recentDays READ recentDays CONSTANT)
    // The preview address, or empty when the worktree has none (no
    // WORKTREE_SLUG in its .env.local and not the main checkout).
    Q_PROPERTY(QString previewUrl READ previewUrl NOTIFY previewChanged)
    // "checking" (nothing known yet) | "ready" (servers up, preview answers) |
    // "starting" (servers up, preview not answering yet) | "stopped"
    Q_PROPERTY(QString environment READ environment NOTIFY environmentChanged)
    // The environment is coming up: servers alive but the preview not answering.
    // Stays as it was while a refresh is in flight, so it never flickers.
    Q_PROPERTY(bool deployRunning READ deployRunning NOTIFY environmentChanged)
    // [{key, state, detail}] in order; key: "git" | "modules" | "database" |
    // "servers" | "preview"; state: "done" | "checking" | "failed".
    Q_PROPERTY(QVariantList steps READ steps NOTIFY stepsChanged)
    // The last kMaxLogBytes of .agents/runtime/dev.log, without colour codes.
    Q_PROPERTY(QString logText READ logText NOTIFY logChanged)

public:
    static constexpr int kMaxCommits = 100;
    static constexpr int kRecentDays = 14;
    static constexpr qint64 kMaxLogBytes = 256 * 1024;

    // `settings` remembers the chosen worktree per conversation (null: not
    // remembered). `roots` are the folders searched for a repository named
    // like the project.
    Worktree(LocalRunner *runner, Workspace *workspace, QSettings *settings, QStringList roots,
             QObject *parent = nullptr);

    // The folders linked to projects (ticket 286): a project's repository is looked for in its
    // linked folder first, and by name under the roots only when it has none (or it is gone).
    void setFolderLinks(FolderLinks *links);

    // ~/Documents/projects, ~/Work and ~/Projects, or CANDEIA_REPOS (a
    // colon-separated list) when it is set.
    static QStringList defaultSearchRoots();
    // GET `url`: true when anything answered below 500 (Caddy answers 502
    // while the dev servers are down). Async; `done` runs on the GUI thread.
    using Probe = std::function<void(const QUrl &url, std::function<void(bool)> done)>;
    void setProbe(Probe probe) { m_probe = std::move(probe); }
    // The real probe (QNetworkAccessManager).
    static Probe networkProbe(QObject *owner);
    // Re-read on a timer: 3 s while a panel of ours is open or the environment
    // is starting, 30 s otherwise. Off in tests.
    void setPolling(bool on);
    // What opens the full dev log (default: QDesktopServices::openUrl), replaceable for tests and --demo.
    using Opener = std::function<bool(const QUrl &)>;
    void setLogOpener(Opener opener) { m_logOpener = std::move(opener); }
    // <worktree>/.agents/runtime/dev.log, "" without a worktree. `logText` is only its last kMaxLogBytes.
    QString logPath() const;
    // Opens the whole log with the system's default app. False without a worktree or when it failed.
    Q_INVOKABLE bool openFullLog();
    // The timer's interval while it runs, 0 while polling is paused (window inactive, no repository).
    int pollInterval() const { return m_timer.isActive() ? m_timer.interval() : 0; }

    bool available() const { return m_available; }
    QString errorCode() const { return m_errorCode; }
    QString errorText() const;
    bool loading() const { return m_loading; }
    QString projectName() const { return m_project; }
    QString repoPath() const { return m_repoPath; }
    QString path() const { return m_path; }
    QString name() const;
    QString branch() const { return m_branch; }
    bool isMain() const { return m_isMain; }
    QVariantList worktrees() const { return m_worktrees; }
    int commitCount() const { return m_commitCount; }
    QVariantList commits() const { return m_commits; }
    QString commitsScope() const { return m_scope; }
    QString commitsBase() const { return m_base; }
    int recentDays() const { return kRecentDays; }
    QString previewUrl() const { return m_previewUrl; }
    QString environment() const;
    bool deployRunning() const { return environment() == "starting"; }
    QVariantList steps() const;
    QString logText() const { return m_log; }

    // Picks one of `worktrees` for the conversation in front and remembers it.
    Q_INVOKABLE void chooseWorktree(const QString &path);
    // Reads everything of the chosen worktree again.
    Q_INVOKABLE void refresh();
    // A language switch: the error text is built on read.
    Q_INVOKABLE void retranslate() { emit errorChanged(); }

signals:
    void availableChanged();
    void errorChanged();
    void loadingChanged();
    void worktreeChanged();
    void worktreesChanged();
    void commitsChanged();
    void previewChanged();
    void environmentChanged();
    void stepsChanged();
    void logChanged();

private:
    struct Entry {
        QString path;
        QString branch;
        bool isMain = false;
    };
    // -1 not known yet, 0 no, 1 yes.
    struct Checks {
        int modules = -1;
        int database = -1;
        int servers = -1;
        int preview = -1;
        QString serverDetail;
    };

    void reload();
    void findRepo(int index, int generation);
    void findLinked(int generation);
    // `viaLink`: `repo` is the folder linked to the project, so a failure of git there means "search by name".
    void listWorktrees(const QString &repo, int generation, bool viaLink = false);
    void select(const QString &path);
    void loadCommits(int generation);
    void loadEnvironment(int generation);
    void fail(const QString &code, int generation);
    void setLoading(bool loading);
    // A chain of async work started / finished; loading ends with the last one.
    void begin(int generation);
    void end(int generation);
    void updatePolling();
    void updateChecks(const std::function<void(Checks &)> &change);
    void run(const QString &path, const QStringList &args, int generation, std::function<void(const ProcessResult &)> done);
    void clearWorktree();
    void claudeChanged();
    // The entry holding `folder` (the deepest one): the worktree a session's folder is in.
    QString containing(const QString &folder) const;
    QString choice() const;
    void remember(const QString &path);
    // Wraps a callback so it is dropped when this object is gone or a newer
    // load has started.
    template <typename Fn>
    auto guarded(int generation, Fn fn);

    LocalRunner *m_runner;
    Workspace *m_workspace;
    QSettings *m_settings;
    FolderLinks *m_links = nullptr;
    QStringList m_roots;
    Probe m_probe;
    Opener m_logOpener;

    QTimer m_timer;
    bool m_polling = true;
    int m_generation = 0;
    int m_pending = 0;
    bool m_loading = false;

    bool m_available = false;
    QString m_errorCode;
    QStringList m_triedRoots;
    QString m_project;
    QString m_repoPath;
    QList<Entry> m_entries;
    QString m_path;
    QString m_branch;
    bool m_isMain = false;
    QVariantList m_worktrees;
    int m_commitCount = 0;
    QVariantList m_commits;
    QString m_scope = "branch";
    QString m_base;
    QString m_previewUrl;
    Checks m_checks;
    QString m_log;
    QHash<QString, QString> m_choices;
    QHash<QString, QString> m_choiceFolders; // the session folder a `claude:<id>` pick was made for
    // The Claude Code Session this load follows ("" for a chat task) and its folder.
    QString m_claudeId;
    QString m_claudeCwd;
    // The folder linked to the project in front when this load began (as stored), and the one of it
    // that held the repository (cleaned; empty when the search went by name).
    QString m_linkSeen;
    QString m_linkedFolder;
};
