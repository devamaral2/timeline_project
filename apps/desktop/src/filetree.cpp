#include "filetree.h"

#include <QDir>

#include "worktree.h"

FileTree::FileTree(LocalRunner *runner, Worktree *worktree, QObject *parent)
    : QAbstractListModel(parent), m_runner(runner), m_worktree(worktree), m_rootNode(std::make_unique<Node>()) {
    m_rootNode->depth = -1;
    m_rootNode->isDir = true;
    m_rootNode->open = true;
    if (m_worktree) {
        connect(m_worktree, &Worktree::availableChanged, this, &FileTree::syncRoot);
        connect(m_worktree, &Worktree::worktreeChanged, this, &FileTree::syncRoot);
        syncRoot();
    }
}

FileTree::~FileTree() = default;

void FileTree::syncRoot() {
    setRoot(m_worktree->available() ? m_worktree->path() : QString());
}

bool FileTree::ignored(const QString &name, bool isDir) {
    if (name == ".git")
        return true;
    return isDir && (name == "node_modules" || name == "build" || name == ".data");
}

QHash<int, QByteArray> FileTree::roleNames() const {
    return {{NameRole, "name"},     {PathRole, "path"},       {DepthRole, "depth"},     {IsDirRole, "isDir"},
            {ExpandableRole, "expandable"}, {ExpandedRole, "expanded"}, {LoadingRole, "loading"},
            {GitRole, "git"},       {GitInsideRole, "gitInside"}};
}

int FileTree::rowCount(const QModelIndex &parent) const {
    return parent.isValid() ? 0 : int(m_rows.size());
}

QVariant FileTree::data(const QModelIndex &index, int role) const {
    if (!index.isValid() || index.row() < 0 || index.row() >= m_rows.size())
        return {};
    const Node *node = m_rows.at(index.row());
    switch (role) {
    case NameRole:
        return node->name;
    case PathRole:
        return node->path;
    case DepthRole:
        return node->depth;
    case IsDirRole:
        return node->isDir;
    case ExpandableRole:
        return node->isDir && !node->isLink;
    case ExpandedRole:
        return node->open;
    case LoadingRole:
        return node->loading;
    case GitRole:
        return markOf(node);
    case GitInsideRole:
        return node->isDir && changedInside(node);
    }
    return {};
}

QString FileTree::markOf(const Node *node) const {
    if (!m_gitAvailable)
        return {};
    const QString mark = m_marks.value(node->relative);
    if (!mark.isEmpty())
        return mark;
    // Inside a folder git lists as a whole ("dir/"), everything is untracked.
    for (const Node *up = node->parent; up && up->parent; up = up->parent)
        if (m_untrackedDirs.contains(up->relative))
            return "?";
    return {};
}

bool FileTree::changedInside(const Node *node) const {
    return m_gitAvailable && m_changedDirs.contains(node->relative);
}

QString FileTree::selectedRelative() const {
    if (m_selected.isEmpty())
        return {};
    return QDir(m_rootPath).relativeFilePath(m_selected);
}

QString FileTree::selectedMark() const {
    if (m_selected.isEmpty() || !m_gitAvailable)
        return {};
    const QString relative = selectedRelative();
    const QString mark = m_marks.value(relative);
    if (!mark.isEmpty())
        return mark;
    for (const QString &dir : m_untrackedDirs)
        if (relative.startsWith(dir + "/"))
            return "?";
    return {};
}

const FileTree::Node *FileTree::find(const QString &path) const {
    for (const Node *node : m_rows)
        if (node->path == path)
            return node;
    return nullptr;
}

// ---- root ----

void FileTree::setRoot(const QString &path) {
    if (path == m_rootPath)
        return;
    const bool sameFolderAgain = !path.isEmpty() && path == m_lastRoot;
    m_rootPath = path;
    if (!path.isEmpty())
        m_lastRoot = path;
    if (!sameFolderAgain) {
        m_open.clear();
        if (!m_selected.isEmpty()) {
            m_selected.clear();
            ++m_previewGeneration;
            setPreview("none");
            emit selectionChanged();
        }
    }
    emit rootChanged();
    reset(sameFolderAgain);
}

void FileTree::refresh() {
    reset(true);
    if (!m_selected.isEmpty())
        loadPreview(m_selected);
}

void FileTree::reset(bool keepOpen) {
    ++m_generation;
    if (!keepOpen)
        m_open.clear();
    beginResetModel();
    m_rows.clear();
    m_rootNode = std::make_unique<Node>();
    m_rootNode->depth = -1;
    m_rootNode->isDir = true;
    m_rootNode->open = true;
    m_rootNode->path = m_rootPath;
    endResetModel();
    m_error.clear();
    const bool wasGit = m_gitAvailable;
    m_gitAvailable = false;
    m_changedCount = 0;
    m_marks.clear();
    m_untrackedDirs.clear();
    m_changedDirs.clear();
    if (wasGit)
        emit gitChanged();
    if (m_rootPath.isEmpty()) {
        if (m_loading) {
            m_loading = false;
            emit loadingChanged();
        }
        return;
    }
    load(m_rootNode.get());
    loadGit(m_generation);
}

// ---- listing ----

void FileTree::load(Node *node) {
    if (node->loading || node->loaded)
        return;
    node->loading = true;
    if (node == m_rootNode.get()) {
        m_loading = true;
        emit loadingChanged();
    } else if (const int row = rowOf(node); row >= 0) {
        emit dataChanged(index(row), index(row), {LoadingRole});
    }
    const int generation = m_generation;
    m_runner->listDir(node->path, [this, node, generation](const DirListing &listing) {
        listed(node, generation, listing);
    });
}

void FileTree::listed(Node *node, int generation, const DirListing &listing) {
    if (generation != m_generation)
        return;
    node->loading = false;
    node->loaded = true;
    const bool isRoot = node == m_rootNode.get();
    if (listing.ok) {
        for (const DirEntry &entry : listing.entries) {
            if (ignored(entry.name, entry.isDir))
                continue;
            auto child = std::make_unique<Node>();
            child->name = entry.name;
            child->path = node->path + "/" + entry.name;
            child->relative = isRoot ? entry.name : node->relative + "/" + entry.name;
            child->depth = node->depth + 1;
            child->isDir = entry.isDir;
            child->isLink = entry.isSymlink;
            child->parent = node;
            child->open = entry.isDir && !entry.isSymlink && m_open.contains(child->path);
            node->children.push_back(std::move(child));
        }
    } else if (isRoot) {
        m_error = listing.error.isEmpty() ? QStringLiteral("not a folder") : listing.error;
    }
    // Show the rows when the folder is on screen (the root always is).
    const int row = isRoot ? -1 : rowOf(node);
    if (isRoot || (row >= 0 && node->open)) {
        QList<Node *> rows;
        flatten(node, rows);
        if (!rows.isEmpty()) {
            beginInsertRows({}, row + 1, row + int(rows.size()));
            for (int i = 0; i < rows.size(); ++i)
                m_rows.insert(row + 1 + i, rows.at(i));
            endInsertRows();
        }
    }
    if (row >= 0)
        emit dataChanged(index(row), index(row), {LoadingRole});
    if (isRoot) {
        m_loading = false;
        emit loadingChanged();
    }
    // Folders the user had open come back as their parent is listed.
    for (const auto &child : node->children)
        if (child->open)
            load(child.get());
}

void FileTree::flatten(const Node *folder, QList<Node *> &out) const {
    for (const auto &child : folder->children) {
        out << child.get();
        if (child->isDir && child->open)
            flatten(child.get(), out);
    }
}

void FileTree::toggle(int row) {
    if (row < 0 || row >= m_rows.size())
        return;
    Node *node = m_rows.at(row);
    if (!node->isDir || node->isLink)
        return;
    if (node->open) {
        QList<Node *> shown;
        flatten(node, shown);
        node->open = false;
        m_open.remove(node->path);
        if (!shown.isEmpty()) {
            beginRemoveRows({}, row + 1, row + int(shown.size()));
            m_rows.erase(m_rows.begin() + row + 1, m_rows.begin() + row + 1 + shown.size());
            endRemoveRows();
        }
        emit dataChanged(index(row), index(row), {ExpandedRole});
        return;
    }
    node->open = true;
    m_open.insert(node->path);
    emit dataChanged(index(row), index(row), {ExpandedRole});
    if (!node->loaded) {
        load(node);
        return;
    }
    QList<Node *> shown;
    flatten(node, shown);
    if (shown.isEmpty())
        return;
    beginInsertRows({}, row + 1, row + int(shown.size()));
    for (int i = 0; i < shown.size(); ++i)
        m_rows.insert(row + 1 + i, shown.at(i));
    endInsertRows();
}

// ---- git ----

void FileTree::loadGit(int generation) {
    m_runner->run("git", {"-C", m_rootPath, "status", "--porcelain", "-z", "--untracked-files=normal"}, {},
                  [this, generation](const ProcessResult &result) {
                      if (generation == m_generation)
                          gitRead(result);
                  },
                  15000);
}

void FileTree::gitRead(const ProcessResult &result) {
    m_marks.clear();
    m_untrackedDirs.clear();
    m_changedDirs.clear();
    m_changedCount = 0;
    m_gitAvailable = result.ok();
    if (m_gitAvailable) {
        // "XY path" records separated by NUL; a rename or copy is followed by
        // the record of its old path.
        const QStringList records = result.out.split(QChar(0), Qt::SkipEmptyParts);
        for (int i = 0; i < records.size(); ++i) {
            const QString &record = records.at(i);
            if (record.size() < 4)
                continue;
            const QChar x = record[0];
            const QChar y = record[1];
            QString path = record.mid(3);
            if (x == 'R' || x == 'C')
                ++i;
            if (x == '!' && y == '!')
                continue;
            QString mark;
            if (x == '?' && y == '?')
                mark = "?";
            else if (x == 'A' || y == 'A')
                mark = "A";
            else if (x == 'R' || y == 'R')
                mark = "R";
            else if (x == 'D' || y == 'D')
                mark = "D";
            else
                mark = "M";
            if (path.endsWith('/')) {
                path.chop(1);
                m_untrackedDirs.insert(path);
            }
            m_marks.insert(path, mark);
            ++m_changedCount;
            for (qsizetype slash = path.indexOf('/'); slash >= 0; slash = path.indexOf('/', slash + 1))
                m_changedDirs.insert(path.left(slash));
        }
    }
    if (!m_rows.isEmpty())
        emit dataChanged(index(0), index(int(m_rows.size()) - 1), {GitRole, GitInsideRole});
    emit gitChanged();
}

// ---- preview ----

void FileTree::select(int row) {
    if (row < 0 || row >= m_rows.size())
        return;
    const Node *node = m_rows.at(row);
    if (node->isDir)
        return;
    if (m_selected == node->path)
        return;
    m_selected = node->path;
    emit selectionChanged();
    loadPreview(m_selected);
}

void FileTree::clearSelection() {
    if (m_selected.isEmpty())
        return;
    m_selected.clear();
    ++m_previewGeneration;
    setPreview("none");
    emit selectionChanged();
}

void FileTree::setPreview(const QString &state, const QStringList &lines, bool truncated, const QString &error) {
    m_previewState = state;
    m_previewLines = lines;
    m_previewTruncated = truncated;
    m_previewError = error;
    emit previewChanged();
}

void FileTree::loadPreview(const QString &path) {
    const int generation = ++m_previewGeneration;
    setPreview("loading");
    m_runner->readText(path, kMaxPreviewBytes, LocalRunner::Part::Head, [this, generation, path](const TextRead &read) {
        if (generation != m_previewGeneration || path != m_selected)
            return;
        previewRead(read);
    });
}

void FileTree::previewRead(const TextRead &read) {
    if (!read.ok) {
        setPreview("error", {}, false, read.error);
        return;
    }
    // A NUL, or many bytes that were not UTF-8, make it a binary file.
    qsizetype replaced = 0;
    for (const QChar ch : read.text) {
        if (ch.isNull()) {
            setPreview("binary");
            return;
        }
        if (ch == QChar::ReplacementCharacter)
            ++replaced;
    }
    if (read.text.size() >= 16 && replaced * 100 > read.text.size()) {
        setPreview("binary");
        return;
    }
    QString text = read.text;
    text.replace("\r\n", "\n");
    if (text.endsWith('\n'))
        text.chop(1);
    if (text.isEmpty() && !read.truncated) {
        setPreview("empty");
        return;
    }
    QStringList lines = text.split('\n');
    bool truncated = read.truncated;
    if (lines.size() > kMaxPreviewLines) {
        lines = lines.mid(0, kMaxPreviewLines);
        truncated = true;
    }
    setPreview("text", lines, truncated);
}
