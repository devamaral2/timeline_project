#pragma once

#include <QAbstractListModel>
#include <QHash>
#include <QSet>
#include <QStringList>
#include <memory>
#include <vector>

#include "localrunner.h"

class Worktree;

// The folder tree of the worktree in front, with git marks and a read-only
// preview of the selected file. It is a flat list model of the rows on screen
// (name, depth, open/closed): a folder is listed from disk only when it is
// opened first, and opening or closing one inserts or removes just its rows,
// so a list view keeps its place. `.git`, `node_modules`, `build` and `.data`
// are never listed.
//
// Everything on disk goes through a LocalRunner (listDir, readText, git), so
// nothing waits on the GUI thread. Every load is stamped with a generation: the
// late answer for a root that is gone, or for a file no longer selected, is
// dropped.
class FileTree : public QAbstractListModel {
    Q_OBJECT
    // The folder shown ("" without a worktree).
    Q_PROPERTY(QString root READ root NOTIFY rootChanged)
    // The root folder is being listed.
    Q_PROPERTY(bool loading READ loading NOTIFY loadingChanged)
    // Why the root could not be listed; "" when it could.
    Q_PROPERTY(QString error READ error NOTIFY loadingChanged)
    // git state: false when the root is not a git work tree. changedCount is
    // the number of paths git reports.
    Q_PROPERTY(bool gitAvailable READ gitAvailable NOTIFY gitChanged)
    Q_PROPERTY(int changedCount READ changedCount NOTIFY gitChanged)
    // The selected file: absolute path, path relative to the root, its git mark.
    Q_PROPERTY(QString selectedPath READ selectedPath NOTIFY selectionChanged)
    Q_PROPERTY(QString selectedRelative READ selectedRelative NOTIFY selectionChanged)
    Q_PROPERTY(QString selectedMark READ selectedMark NOTIFY gitChanged)
    // "none" (nothing selected) | "loading" | "text" | "empty" | "binary" | "error"
    Q_PROPERTY(QString previewState READ previewState NOTIFY previewChanged)
    // The file's lines (at most kMaxPreviewLines).
    Q_PROPERTY(QStringList previewLines READ previewLines NOTIFY previewChanged)
    // Only the start of the file is shown (too many bytes or lines).
    Q_PROPERTY(bool previewTruncated READ previewTruncated NOTIFY previewChanged)
    Q_PROPERTY(QString previewError READ previewError NOTIFY previewChanged)

public:
    static constexpr qint64 kMaxPreviewBytes = 128 * 1024;
    static constexpr int kMaxPreviewLines = 4000;

    enum Role {
        NameRole = Qt::UserRole + 1,
        PathRole,
        DepthRole,
        IsDirRole,
        ExpandableRole, // a folder that can be opened (not a link to one)
        ExpandedRole,
        LoadingRole,
        // "A" added, "M" modified, "D" deleted, "R" renamed, "?" untracked, "" none.
        GitRole,
        // A folder with a changed path somewhere inside.
        GitInsideRole
    };
    Q_ENUM(Role)

    // `worktree` (may be null) sets the root: its path while it is available.
    FileTree(LocalRunner *runner, Worktree *worktree, QObject *parent = nullptr);
    ~FileTree() override;

    // Points the tree at a folder ("" empties it). The same folder is a no-op;
    // another one forgets the open folders and the selection.
    void setRoot(const QString &path);

    QString root() const { return m_rootPath; }
    bool loading() const { return m_loading; }
    QString error() const { return m_error; }
    bool gitAvailable() const { return m_gitAvailable; }
    int changedCount() const { return m_changedCount; }
    QString selectedPath() const { return m_selected; }
    QString selectedRelative() const;
    QString selectedMark() const;
    QString previewState() const { return m_previewState; }
    QStringList previewLines() const { return m_previewLines; }
    bool previewTruncated() const { return m_previewTruncated; }
    QString previewError() const { return m_previewError; }

    // Opens a closed folder, closes an open one; a file row is ignored.
    Q_INVOKABLE void toggle(int row);
    // Selects the file in this row and loads its preview; a folder row is ignored.
    Q_INVOKABLE void select(int row);
    Q_INVOKABLE void clearSelection();
    // Lists the root and the open folders again, and git; the open folders and
    // the selection stay.
    Q_INVOKABLE void refresh();

    int rowCount(const QModelIndex &parent = {}) const override;
    QVariant data(const QModelIndex &index, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

signals:
    void rootChanged();
    void loadingChanged();
    void gitChanged();
    void selectionChanged();
    void previewChanged();

private:
    struct Node {
        QString name;
        QString path;
        QString relative;
        int depth = 0;
        bool isDir = false;
        bool isLink = false;
        bool loaded = false;
        bool loading = false;
        bool open = false;
        Node *parent = nullptr;
        std::vector<std::unique_ptr<Node>> children;
    };

    void syncRoot();
    void reset(bool keepOpen);
    void load(Node *node);
    void listed(Node *node, int generation, const DirListing &listing);
    void loadGit(int generation);
    void gitRead(const ProcessResult &result);
    void loadPreview(const QString &path);
    void previewRead(const TextRead &read);
    void setPreview(const QString &state, const QStringList &lines = {}, bool truncated = false, const QString &error = {});
    // The rows a folder shows when open: its children and, for open children, theirs.
    void flatten(const Node *folder, QList<Node *> &out) const;
    int rowOf(const Node *node) const { return m_rows.indexOf(const_cast<Node *>(node)); }
    QString markOf(const Node *node) const;
    bool changedInside(const Node *node) const;
    const Node *find(const QString &path) const;
    static bool ignored(const QString &name, bool isDir);

    LocalRunner *m_runner;
    Worktree *m_worktree;
    QString m_rootPath;
    QString m_lastRoot; // the last non-empty root, to tell "same folder again"
    std::unique_ptr<Node> m_rootNode;
    QList<Node *> m_rows;
    QSet<QString> m_open; // absolute paths of the folders the user opened
    int m_generation = 0;
    bool m_loading = false;
    QString m_error;

    bool m_gitAvailable = false;
    int m_changedCount = 0;
    QHash<QString, QString> m_marks; // relative path -> mark
    QSet<QString> m_untrackedDirs; // relative paths git lists as "dir/"
    QSet<QString> m_changedDirs; // every folder with a changed path inside

    QString m_selected;
    int m_previewGeneration = 0;
    QString m_previewState = "none";
    QStringList m_previewLines;
    bool m_previewTruncated = false;
    QString m_previewError;
};
