#pragma once

#include <QHash>
#include <QObject>
#include <QSet>
#include <QString>

#include "apiclient.h"

class FolderLinks;
class Session;

// Shows the folders of this computer to the person who is on the web or the phone, and opens the one they chose as a project (ADR 0098).
// The requests come in the poll of the orders (`RemoteTurnRunner::folderRequested`); this class only reads names of folders and
// writes the folder link (`FolderLinks`). It never creates, changes, moves or deletes anything on the disk, and never opens a file.
//
//  - The path is relative to the home folder and stays inside it: what the server sends is checked here again (no `..`, no absolute
//    path, nothing hidden), and a symbolic link that leaves the home, or that ends in a hidden folder, is neither shown nor opened.
//  - Hidden folders (`.ssh`, `.config`) are not shown. The answer has names only, never the path of the home.
//  - The disk is read off the window's thread, one request once: a request that comes again while it is read is ignored, and one whose
//    answer did not reach the server is answered again when the poll brings it.
//  - What was asked by one account is never answered, or linked, for the next one that signs in.
class RemoteFolders : public QObject {
    Q_OBJECT

public:
    RemoteFolders(ApiClient *api, Session *session, FolderLinks *links, const QString &machineId, QObject *parent = nullptr);

    // The folder everything is relative to; the person's home. Tests give another one.
    void setHome(const QString &home) { m_home = home; }

    void handle(const MachineOrder &order);

    static constexpr int kMaxFolders = 300;          // MAX_MACHINE_FOLDERS
    static constexpr int kMaxName = 255;             // MAX_MACHINE_FOLDER_NAME
    static constexpr int kMaxPath = 1024;            // MAX_MACHINE_FOLDER_PATH
    static constexpr int kMaxAnswerBytes = 28 * 1024; // the gateway takes a body of 32 KiB

    // The pure parts, which run in the worker thread. `links`: project id -> linked folder.
    static bool pathValid(const QString &path);
    // The real folder a relative path names, "" when there is none that may be shown.
    static QString resolve(const QString &home, const QString &path);
    static MachineFolderAnswer read(const QString &home, const QString &path, const QHash<QString, QString> &links);

private:
    void work(const MachineOrder &order);
    void link(const MachineOrder &order, const QString &folder);
    void answer(const QString &requestId, const MachineFolderAnswer &answer);

    ApiClient *m_api;
    Session *m_session;
    FolderLinks *m_links;
    QString m_machineId;
    QString m_home;
    QSet<QString> m_taken; // requests being answered, or answered
};
