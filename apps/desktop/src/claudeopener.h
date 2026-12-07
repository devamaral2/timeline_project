#pragma once

#include <QObject>
#include <QSettings>
#include <QString>
#include <QStringList>
#include <QVariantList>
#include <functional>

#include "domain.h"

class Chat;
class ClaudeSessions;
class Workspace;

// Ctrl+O (ticket 277): open a folder as a new Claude Code Session. The state of the
// small flow the window draws (OpenFolder.qml), as context object `claudeOpen`:
//
//   choose  -> the recent folders (from the saved sessions) and a path or the system's
//              folder picker; `choose(path)` leaves it with the folder or an `error`
//   options -> the optional session name, and "new git worktree" when the folder is in a
//              git repository; `submit()`
//   confirm -> only for a folder Claude Code does not know yet; `confirm()` starts
//
// "A folder Claude Code does not know" (decided here, see decisions-277.md): print mode
// (`claude -p`, which this app uses) skips Claude Code's own trust dialog, and still adds
// the folder to ~/.claude.json with hasTrustDialogAccepted:false. So the app asks itself,
// and a folder is known when ~/.claude.json says `hasTrustDialogAccepted: true` for that exact
// folder (no inheritance from a parent: not verified against the CLI), or when the user
// confirmed it here before (kept in this app's own settings). Nothing here ever writes
// ~/.claude.json, and only the `projects` map of it is read, never logged.
class ClaudeOpener : public QObject {
    Q_OBJECT
    // Whether the flow is on screen (Workspace::openFolderOpen), and where it is.
    Q_PROPERTY(bool open READ isOpen NOTIFY openChanged)
    Q_PROPERTY(QString step READ step NOTIFY stateChanged)
    // [{path, label, shortPath}] the folders of the saved and open sessions that still
    // exist, newest first (at most kRecentShown).
    Q_PROPERTY(QVariantList recent READ recent NOTIFY recentChanged)
    // The chosen folder, and its name.
    Q_PROPERTY(QString folder READ folder NOTIFY stateChanged)
    Q_PROPERTY(QString folderLabel READ folderLabel NOTIFY stateChanged)
    Q_PROPERTY(QString shortFolder READ shortFolder NOTIFY stateChanged)
    // "" | "notFound" | "notFolder": what is wrong with the last path given to choose().
    Q_PROPERTY(QString error READ error NOTIFY stateChanged)
    // The folder is inside a git repository (so a new worktree can be asked for).
    Q_PROPERTY(bool isGit READ isGit NOTIFY stateChanged)
    // Claude Code knows the folder (see above): no confirmation is asked.
    Q_PROPERTY(bool known READ known NOTIFY stateChanged)
    Q_PROPERTY(QString name READ name WRITE setName NOTIFY stateChanged)
    Q_PROPERTY(bool useWorktree READ useWorktree WRITE setUseWorktree NOTIFY stateChanged)
    // Ticket 288: the name of the Project when the flow is the new chat of a project linked to this
    // folder ("" for Ctrl+O): the folder is not asked again, and what starts is a local chat of that project.
    Q_PROPERTY(QString projectName READ projectName NOTIFY stateChanged)

public:
    static constexpr int kRecentShown = 12;

    // `claudeJson` is the file with the user's trusted folders (see claudeJsonPath()).
    ClaudeOpener(const QString &claudeJson, ClaudeSessions *sessions, Chat *chat, Workspace *workspace,
                 QSettings *settings, QObject *parent = nullptr);

    // `.claude.json` of Claude Code: inside `$CLAUDE_CONFIG_DIR` when that is set (verified
    // on this machine), else `~/.claude.json`.
    static QString claudeJsonPath();
    // The folder is, or is inside, a git working tree (a `.git` directory or file, the
    // latter for a worktree).
    static bool isGitFolder(const QString &folder);
    // `hasTrustDialogAccepted` is true for exactly this folder in the `projects` of that file.
    static bool trustedInClaudeJson(const QString &claudeJson, const QString &folder);
    // The name of a new worktree for a session name: lower case letters, digits and '-'
    // ("" when the name has none: Claude Code picks one).
    static QString worktreeNameFor(const QString &sessionName);
    // `file:///home/me/x`, `~/x` or `/home/me/x` as an absolute, clean path ("" if empty).
    static QString normalizedPath(const QString &input);

    // `--demo` has made-up folders: what is a folder and what is a git repository are answered
    // by these instead of the disk (and the recent folders skip the existence check).
    using Probe = std::function<bool(const QString &)>;
    void setFolderProbe(Probe isFolder, Probe isGit) {
        m_isFolder = std::move(isFolder);
        m_gitProbe = std::move(isGit);
    }

    bool isOpen() const;
    QString step() const { return m_step; }
    QVariantList recent() const;
    QString folder() const { return m_folder; }
    QString folderLabel() const;
    QString shortFolder() const;
    QString error() const { return m_error; }
    bool isGit() const { return m_isGit; }
    bool known() const { return m_known; }
    QString name() const { return m_name; }
    void setName(const QString &name);
    bool useWorktree() const { return m_useWorktree; }
    void setUseWorktree(bool value);

    QString projectName() const { return m_project.name; }
    // The new chat of a project linked to `folder` (ticket 288): the flow opens at the options (the
    // session name, a new git worktree, then the question about a folder Claude Code does not know)
    // and ends in a local chat of that project (`Chat::openNewLocalChat`). False, with nothing on
    // screen, when the folder is not a folder.
    bool openForProject(const Project &project, const QString &folder);

    // Ctrl+O: open the flow at the first step (closes it when already open).
    Q_INVOKABLE void show();
    Q_INVOKABLE void cancel();
    // A folder picked from the list, typed, pasted or returned by the system picker (a
    // path or a file: URL). False, with `error`, when it is not a folder.
    Q_INVOKABLE bool choose(const QString &pathOrUrl);
    // One step back (options -> choose, confirm -> options).
    Q_INVOKABLE void back();
    // From the options: starts at once, or asks first when the folder is not known.
    Q_INVOKABLE void submit();
    // From the confirmation: remembers the folder and starts.
    Q_INVOKABLE void confirm();

signals:
    void openChanged();
    void stateChanged();
    void recentChanged();
    // A session was started (its tab key).
    void started(const QString &tabKey);

private:
    void reset();
    void start();
    QStringList confirmedFolders() const;

    QString m_claudeJson;
    ClaudeSessions *m_sessions;
    Chat *m_chat;
    Workspace *m_workspace;
    QSettings *m_settings;
    QString m_step = "choose";
    QString m_folder;
    QString m_error;
    QString m_name;
    bool m_isGit = false;
    bool m_known = false;
    bool m_useWorktree = false;
    Project m_project; // the project of a new chat (empty for Ctrl+O)
    Probe m_isFolder;
    Probe m_gitProbe;
};
