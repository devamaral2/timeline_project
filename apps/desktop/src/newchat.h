#pragma once

#include <QList>
#include <QObject>
#include <QSettings>
#include <QString>
#include <QVariantList>

#include "apiclient.h"

class Chat;
class ClaudeOpener;
class FolderLinks;
class Session;
class Workspace;

// The new chat flow (ticket 285), context object `newChat`: the icon of the left bar, the "+" of the
// tabs and Alt+T all open it (Workspace::newChatOpen), it asks for the Project of the chat, and it
// ends in a new tab of a chat task that starts in that project (Chat::openNewChat). Without a
// folder the route is the usual one (assistant or model, chosen in the composer with the
// ADR 0019 picker). A Project is an existing one or a new one (a name of 1 to 60 characters, unique
// per user whatever the case, ADR 0022): a name that is already a project is reused, the way the
// MCP `create_project` does, and a name that is not valid is warned about and nothing is created.
// The last project used comes selected, for each server and user.
//
// Opened from a model of this computer (`showWithModel`), the chat is the Assistant's with that model chosen, whatever folder the project
// has: the model is the server's agent's (ADR 0107), not the program's of a folder.
//
// The rows are [projects of the server..., "new project", "a folder of this computer"]: `current` is
// the one chosen. The folder row (ticket 286, the folder link) is a folder, from the recent ones, a
// typed path or the system's picker, that becomes the Project of the same name (the name is the
// folder's, editable before confirming; a name that is already a project, whatever the case,
// reuses it) and is linked to it. A project that is already linked shows it, and the folder of a
// project can be linked, changed or unlinked here too (`linkRowFolder`, `unlinkRowFolder`). The
// chat that starts keeps the folder its project is linked to (`Chat::openNewChat(project, folder)`).
class NewChat : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool open READ isOpen NOTIFY openChanged)
    // [{id, name, personal, glyph, hue, linked, folder, missing}] as the server lists them (the personal one
    // first): `folder` is the short path of the folder linked on this computer, `missing` when it is gone.
    Q_PROPERTY(QVariantList projects READ projects NOTIFY projectsChanged)
    Q_PROPERTY(bool loading READ loading NOTIFY projectsChanged)
    // The projects could not be listed (the list may still hold what an earlier opening read).
    Q_PROPERTY(bool failed READ failed NOTIFY projectsChanged)
    // The row chosen: 0..projects-1, projects.length (the new project) or projects.length + 1 (a folder).
    Q_PROPERTY(int current READ current NOTIFY stateChanged)
    // The new project row is the chosen one.
    Q_PROPERTY(bool creating READ creating NOTIFY stateChanged)
    // The name typed for a new project.
    Q_PROPERTY(QString name READ name WRITE setName NOTIFY stateChanged)
    // The name of the existing project the typed name is (whatever the case), "" when it is not one.
    Q_PROPERTY(QString reusedName READ reusedName NOTIFY stateChanged)
    // "" | "empty" | "tooLong" | "invalid" | "unavailable": why the last submit did nothing.
    Q_PROPERTY(QString error READ error NOTIFY stateChanged)
    // A project is being made on the server.
    Q_PROPERTY(bool busy READ busy NOTIFY stateChanged)
    Q_PROPERTY(bool canSubmit READ canSubmit NOTIFY stateChanged)
    // The folder row is the chosen one, the folder it holds (a clean absolute path, "" until one is
    // chosen) and its short form, the name for the project (the folder's, editable), the name of the
    // project that name already is ("" when none) and what is wrong with the last path given
    // ("" | "notFound" | "notFolder").
    Q_PROPERTY(bool fromFolder READ fromFolder NOTIFY stateChanged)
    Q_PROPERTY(QString folder READ folder NOTIFY stateChanged)
    Q_PROPERTY(QString folderShort READ folderShort NOTIFY stateChanged)
    Q_PROPERTY(QString folderName READ folderName WRITE setFolderName NOTIFY stateChanged)
    Q_PROPERTY(QString folderReusedName READ folderReusedName NOTIFY stateChanged)
    Q_PROPERTY(QString folderError READ folderError NOTIFY stateChanged)
    // The name of the model of this computer the chat starts with ("" for a chat with no model asked for).
    Q_PROPERTY(QString modelName READ modelName NOTIFY stateChanged)

public:
    static constexpr int kMaxNameLength = 60;

    NewChat(ApiClient *api, Session *session, Chat *chat, Workspace *workspace, QSettings *settings,
            FolderLinks *folderLinks, QObject *parent = nullptr);

    // The folder flow a project with a folder ends in (ticket 288): the options of a local chat there.
    void setOpener(ClaudeOpener *opener) { m_opener = opener; }
    // This computer's id (`MachineReporter::machineId`): its models are the provider `machine-<id>`. Without one (`--demo`) no model
    // is chosen for the chat.
    void setMachineId(const QString &machineId) { m_machineId = machineId; }
    QString modelName() const;

    bool isOpen() const;
    QVariantList projects() const;
    bool loading() const { return m_loading; }
    bool failed() const { return m_failed; }
    int current() const { return m_current; }
    // (Not while the first list is still on its way: there is nothing to choose or to type yet.)
    bool creating() const { return m_current == m_projects.size() && !(m_loading && m_projects.isEmpty()); }
    bool fromFolder() const { return m_current == m_projects.size() + 1; }
    QString folder() const { return m_folder; }
    QString folderShort() const;
    QString folderName() const { return m_folderName; }
    void setFolderName(const QString &name);
    QString folderReusedName() const;
    QString folderError() const;
    QString name() const { return m_name; }
    void setName(const QString &name);
    QString reusedName() const;
    QString error() const { return m_error; }
    bool busy() const { return m_busy; }
    bool canSubmit() const;

    // Open the flow (the icon, the "+", Alt+T): lists the projects again and selects the last used.
    Q_INVOKABLE void show();
    // The same, for a chat with this downloaded model of this computer.
    Q_INVOKABLE void showWithModel(const QString &modelId);
    Q_INVOKABLE void cancel();
    // Under the keyboard or the pointer.
    Q_INVOKABLE void select(int row);
    Q_INVOKABLE void move(int delta);
    // Starts the chat: in the chosen project, or in the one the typed name makes (or already is).
    Q_INVOKABLE void submit();
    // The folder row: a folder from the recent ones, typed, or picked by the system. False, with
    // `folderError`, when it is not a folder (nothing changes).
    Q_INVOKABLE bool chooseFolder(const QString &pathOrUrl);
    // The project row chosen: link it to this folder (or change its folder) / leave it with none.
    Q_INVOKABLE bool linkRowFolder(const QString &pathOrUrl);
    Q_INVOKABLE void unlinkRowFolder();

signals:
    void openChanged();
    void projectsChanged();
    void stateChanged();
    // The new tab of the chat (its key) once the flow ended.
    void started(const QString &tabKey);

private:
    void reset();
    void load();
    void applyProjects(const QList<Project> &projects);
    int indexOfName(const QString &name) const;
    // Linked to a folder of this computer that is not there any more.
    bool folderGone(const Project &project) const;
    QString settingsKey() const;
    void finish(const Project &project, const QString &folder = {});
    void start(const QString &name, const QString &folder);
    void setError(const QString &error);

    ApiClient *m_api;
    Session *m_session;
    Chat *m_chat;
    Workspace *m_workspace;
    QSettings *m_settings;
    FolderLinks *m_folderLinks;
    ClaudeOpener *m_opener = nullptr;
    QString m_machineId;
    QString m_model;
    QList<Project> m_projects;
    bool m_loading = false;
    bool m_failed = false;
    bool m_touched = false; // the user chose a row, so a late list does not move it
    int m_current = 0;
    QString m_name;
    QString m_folder;
    QString m_folderName;
    QString m_error;
    bool m_busy = false;
    quint64 m_generation = 0;
};
