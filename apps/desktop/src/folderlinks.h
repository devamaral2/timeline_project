#pragma once

#include <QHash>
#include <QObject>
#include <QSettings>
#include <QString>
#include <QVariantList>
#include <functional>

class ClaudeStore;
class Session;
class Workspace;

// The folder link ("Ligação com a pasta", ticket 286, ADR 0032), context object `folderLinks`: which
// folder of THIS computer a Project is linked to. It lives only in the app's local settings, for
// each server and user and Project (the id of the project is the key), never on the API: the path
// belongs to this machine, another one has its own folder or none. A project has at most one
// folder; `link` also changes it and `unlink` removes it.
//
// What is asked of it:
//  - `folderOf(projectId)`: "the folder of project X on this machine" ("" when it has none). The
//    path is what was stored, even when the folder is gone (`folderExists` tells); ticket 288 asks
//    this to know where to run `claude`.
//  - the properties below, which follow the Project of the tab in front (`Workspace::activeProjectId`):
//    the right bar's project panel draws them.
// Every change, and a different server or user signing in, emits `changed`.
class FolderLinks : public QObject {
    Q_OBJECT
    // The project in front (empty for a tab with none), its folder and the state of the link.
    Q_PROPERTY(QString projectId READ projectId NOTIFY changed)
    Q_PROPERTY(QString folder READ folder NOTIFY changed)
    Q_PROPERTY(QString folderLabel READ folderLabel NOTIFY changed)
    Q_PROPERTY(QString shortFolder READ shortFolder NOTIFY changed)
    Q_PROPERTY(bool linked READ linked NOTIFY changed)
    // Linked, but the folder is not there any more (or is a file now).
    Q_PROPERTY(bool missing READ missing NOTIFY changed)
    // "" | "notFound" | "notFolder": what was wrong with the last path given to `link`.
    Q_PROPERTY(QString error READ error NOTIFY changed)
    // The folders Claude Code worked in that still exist ([{path, label, shortPath}], newest first,
    // at most kRecentShown), to choose one from.
    Q_PROPERTY(QVariantList recent READ recent NOTIFY recentChanged)

public:
    static constexpr int kRecentShown = 12;

    FolderLinks(Session *session, Workspace *workspace, QSettings *settings, QObject *parent = nullptr);

    // Where the recent folders come from (what Claude Code keeps on this computer).
    void setStore(const ClaudeStore *store) {
        m_store = store;
        refresh();
    }
    // `--demo` has made-up folders: what is a folder is answered by this instead of the disk.
    using Probe = std::function<bool(const QString &)>;
    void setFolderProbe(Probe isFolder) {
        m_isFolder = std::move(isFolder);
        refresh();
    }

    // The folder as the app writes it: absolute and clean (`file:///x`, `~/x` and `/x` accepted).
    static QString normalized(const QString &pathOrUrl);
    // `/home/me/x` as `~/x`.
    static QString shortened(const QString &path);

    QString projectId() const;
    QString folder() const { return folderOf(projectId()); }
    QString folderLabel() const;
    QString shortFolder() const { return shortened(folder()); }
    bool linked() const { return !folder().isEmpty(); }
    bool missing() const { return linked() && !folderExists(projectId()); }
    QString error() const { return m_error; }
    QVariantList recent() const;

    // The folder of the project on this machine, "" without a link.
    Q_INVOKABLE QString folderOf(const QString &projectId) const;
    // Every folder linked on this machine by who is signed in: project id -> path.
    QHash<QString, QString> linkedFolders() const;
    // The linked folder is still a folder. False without a link.
    Q_INVOKABLE bool folderExists(const QString &projectId) const;
    // The folder a path or `file:` URL names, as the app writes it; "" (with `error`) when it is not one.
    Q_INVOKABLE QString resolve(const QString &pathOrUrl);
    // Links the project to the folder (replacing the folder it had). False, with `error`, when the
    // path is not a folder: nothing changes then.
    Q_INVOKABLE bool link(const QString &projectId, const QString &pathOrUrl);
    Q_INVOKABLE void unlink(const QString &projectId);
    // Reads the disk again: the panels call it when they open, as a folder can vanish meanwhile.
    Q_INVOKABLE void refresh() {
        refreshRecent();
        emit changed();
    }
    // Only the recent folders (Claude Code can have worked in new ones): the folder picker calls it
    // as it appears, while what shows it must not change.
    Q_INVOKABLE void refreshRecent() {
        m_recentRead = false;
        emit recentChanged();
    }
    Q_INVOKABLE void clearError();

signals:
    void changed();
    void recentChanged();

private:
    QString keyOf(const QString &projectId) const;
    bool isFolder(const QString &path) const;

    Session *m_session;
    Workspace *m_workspace;
    QSettings *m_settings;
    const ClaudeStore *m_store = nullptr;
    mutable QVariantList m_recent; // read once until the next refresh()
    mutable bool m_recentRead = false;
    Probe m_isFolder;
    QString m_error;
};
