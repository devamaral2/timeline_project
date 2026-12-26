#pragma once

#include <QObject>
#include <QSettings>
#include <QString>
#include <QStringList>
#include <QVariantList>
#include <functional>

#include "domain.h"

class Chat;
class FolderLinks;
class Workspace;

// What is asked before a program starts in the folder of a project's new chat (tickets 277, 288, spec #501).
// The state of the small flow the window draws (OpenFolder.qml), as context object `claudeOpen`:
//
//   options -> the optional session name, and "new git worktree" when the folder is in a
//              git repository; `submit()`
//   confirm -> only for a folder Claude Code does not know yet; `confirm()` starts
//
// The folder is the project's linked one (`FolderLinks`). A project that has none may be linked to one here (`linkFolder`), and the
// flow goes on in it.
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
    // The folder, and its name.
    Q_PROPERTY(QString folder READ folder NOTIFY stateChanged)
    Q_PROPERTY(QString folderLabel READ folderLabel NOTIFY stateChanged)
    Q_PROPERTY(QString shortFolder READ shortFolder NOTIFY stateChanged)
    // The folder is inside a git repository (so a new worktree can be asked for).
    Q_PROPERTY(bool isGit READ isGit NOTIFY stateChanged)
    // Claude Code knows the folder (see above): no confirmation is asked.
    Q_PROPERTY(bool known READ known NOTIFY stateChanged)
    Q_PROPERTY(QString name READ name WRITE setName NOTIFY stateChanged)
    Q_PROPERTY(bool useWorktree READ useWorktree WRITE setUseWorktree NOTIFY stateChanged)
    // The name of the Project whose local chat starts.
    Q_PROPERTY(QString projectName READ projectName NOTIFY stateChanged)
    // The programs of this computer the chat can be made with ([{id, name, label, ...}], AgentPrograms that have a client) and the one
    // chosen: the last one this project used, else the usual one. The name, the worktree and the question about a folder are
    // Claude Code's (`programStartOptions`); another program starts at once.
    Q_PROPERTY(QVariantList programs READ programs NOTIFY stateChanged)
    Q_PROPERTY(QString program READ program WRITE setProgram NOTIFY stateChanged)
    Q_PROPERTY(bool programStartOptions READ programStartOptions NOTIFY stateChanged)
    // A model of this computer answers (no folder, no name, no worktree): the chat needs none of them and shows the models downloaded
    // ([{id, name, company}], in the order of the catalog) and the one chosen: the last one this project used, else the first.
    Q_PROPERTY(bool programNeedsFolder READ programNeedsFolder NOTIFY stateChanged)
    Q_PROPERTY(QVariantList models READ models NOTIFY stateChanged)
    Q_PROPERTY(QString model READ model WRITE setModel NOTIFY stateChanged)

public:
    // `claudeJson` is the file with the user's trusted folders (see claudeJsonPath()).
    ClaudeOpener(const QString &claudeJson, Chat *chat, Workspace *workspace, QSettings *settings,
                 QObject *parent = nullptr);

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
    // by these instead of the disk.
    using Probe = std::function<bool(const QString &)>;
    void setFolderProbe(Probe isFolder, Probe isGit) {
        m_isFolder = std::move(isFolder);
        m_gitProbe = std::move(isGit);
    }

    bool isOpen() const;
    QString step() const { return m_step; }
    QString folder() const { return m_folder; }
    QString folderLabel() const;
    QString shortFolder() const;
    bool isGit() const { return m_isGit; }
    bool known() const { return m_known; }
    QString name() const { return m_name; }
    void setName(const QString &name);
    bool useWorktree() const { return m_useWorktree; }
    void setUseWorktree(bool value);

    QString projectName() const { return m_project.name; }
    QVariantList programs() const;
    QString program() const { return m_program; }
    void setProgram(const QString &program);
    bool programStartOptions() const;
    bool programNeedsFolder() const;
    QVariantList models() const;
    // The models downloaded are not the same any more (one finished, one was deleted: `ModelLibrary::readyChanged`): what is
    // offered is read again, and a model that is gone is not the chosen one.
    void refreshModels();
    QString model() const { return m_model; }
    void setModel(const QString &model);
    // The new chat of a project linked to `folder`: the flow opens at the options (the session
    // name, a new git worktree, then the question about a folder Claude Code does not know) and
    // ends in a local chat of that project (`Chat::openNewLocalChat`). False, with nothing on
    // screen, when the folder is not a folder.
    bool openForProject(const Project &project, const QString &folder);
    // The new chat of a project that has no folder here: the person may pick a model of this computer (ADR 0091) or let the server
    // answer, as always (`kServerProgram`). False, with nothing on screen, when no model is downloaded: then the chat is the server's.
    bool openForProjectWithoutFolder(const Project &project);
    // What the choice "the server answers" is called in `program`.
    static constexpr auto kServerProgram = "server";

    // Links the project of the flow to a folder of this computer and goes on as the chat of a project with a folder. False when it is
    // not a folder (`FolderLinks::error` says why).
    Q_INVOKABLE bool linkFolder(const QString &pathOrUrl);
    // The new chat of the project in front, in the folder it is linked to (the project panel). False when it has none, or it is gone.
    Q_INVOKABLE bool openForActiveProject();
    void setFolderLinks(FolderLinks *links) { m_folderLinks = links; }

    Q_INVOKABLE void cancel();
    // From the confirmation back to the options.
    Q_INVOKABLE void back();
    // From the options: starts at once, or asks first when the folder is not known.
    Q_INVOKABLE void submit();
    // From the confirmation: remembers the folder and starts.
    Q_INVOKABLE void confirm();

signals:
    void openChanged();
    void stateChanged();
    // A chat was started (its tab key).
    void started(const QString &tabKey);

private:
    void reset();
    void start();
    void chooseModel();
    void chooseLastProgram();
    QStringList confirmedFolders() const;

    QString m_claudeJson;
    Chat *m_chat;
    Workspace *m_workspace;
    QSettings *m_settings;
    FolderLinks *m_folderLinks = nullptr;
    QString m_program = "claude";
    QString m_model;
    QString m_step = "options";
    QString m_folder;
    QString m_name;
    bool m_isGit = false;
    bool m_known = false;
    bool m_useWorktree = false;
    Project m_project;
    Probe m_isFolder;
    Probe m_gitProbe;
};
