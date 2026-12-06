#pragma once

#include <QDateTime>
#include <QHash>
#include <QObject>
#include <QString>
#include <QStringList>
#include <QVariantList>
#include <QVariantMap>

#include "gitignore.h"

class LocalRunner;

// The `@` of a Claude Code Session tab (ticket 276): typing `@` at the start of a word in the
// composer lists the files and folders of the session's own folder, narrowed as the word grows,
// and a pick writes the citation the way Claude Code reads it (`@path`, or `@"a path"` when it has
// a space). The list is what git tracks plus what it does not ignore (`git ls-files
// --cached --others --exclude-standard`, so .gitignore is respected); a folder that is not a
// repository is walked instead, skipping dot folders, the usual build folders and what the
// folder's own (root) .gitignore names.
//
// The composer calls update(text, cursor, folder) on every edit and draws `visible`, `results`
// and `current`; keys call move(), accept() and close(). Nothing here knows about the window.
class FileMentions : public QObject {
    Q_OBJECT
    // A `@word` is under the cursor (it may have no result).
    Q_PROPERTY(bool active READ active NOTIFY changed)
    // The list is showing: active, not dismissed, and something to show or still loading.
    Q_PROPERTY(bool visible READ visible NOTIFY changed)
    Q_PROPERTY(QString query READ query NOTIFY changed)
    // [{path, name, dir (the folder part, "" at the top), isDir}] best first, at most kMaxResults.
    Q_PROPERTY(QVariantList results READ results NOTIFY changed)
    Q_PROPERTY(int current READ current NOTIFY changed)
    Q_PROPERTY(bool loading READ loading NOTIFY changed)

public:
    static constexpr int kMaxResults = 50;
    static constexpr int kMaxWalked = 6000;

    explicit FileMentions(LocalRunner *runner, QObject *parent = nullptr);

    bool active() const { return m_active; }
    bool visible() const { return m_active && !m_dismissed && (m_loading || !m_results.isEmpty()); }
    QString query() const { return m_query; }
    QVariantList results() const { return m_results; }
    int current() const { return m_current; }
    bool loading() const { return m_loading; }

    // The text of the box, where the cursor is and the folder of the session.
    Q_INVOKABLE void update(const QString &text, int cursor, const QString &folder);
    // Moves the pick (wraps).
    Q_INVOKABLE void move(int delta);
    // The text with the word under the cursor replaced by the citation of result `index` (-1: the
    // current one): {text, cursor}, or {} when there is nothing to pick.
    Q_INVOKABLE QVariantMap accept(const QString &text, int cursor, int index = -1);
    // Hides the list until another word is started.
    Q_INVOKABLE void close();

    // The citation of a path: `@path`, quoted when it has spaces.
    static QString citation(const QString &path, bool isDir);

signals:
    void changed();

private:
    struct Entry {
        QString path; // relative, no trailing slash
        QString lower;
        QString base;
        bool isDir = false;
    };

    void refresh(const QString &folder, bool force);
    void walk(const QString &folder, quint64 generation);
    void walkFolders(const QString &folder, quint64 generation, const GitIgnore &ignore);
    void setFiles(const QString &folder, const QStringList &paths, const QStringList &folders = {});
    void recompute();
    static int rank(const Entry &entry, const QString &query);

    LocalRunner *m_runner;
    QString m_folder;       // the folder `m_entries` was read for
    QList<Entry> m_entries;
    QDateTime m_readAt;
    quint64 m_generation = 0;
    bool m_loading = false;
    bool m_active = false;
    bool m_dismissed = false;
    int m_start = -1;       // where the active `@` is in the text
    QString m_query;
    QVariantList m_results;
    int m_current = 0;
    QString m_lastText;
    int m_lastCursor = -1;
    QString m_lastFolder;
};
