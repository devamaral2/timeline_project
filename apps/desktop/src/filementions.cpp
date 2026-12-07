#include "filementions.h"

#include <QRegularExpression>
#include <QSet>
#include <functional>
#include <memory>

#include "gitignore.h"
#include "localrunner.h"

namespace {

// The list is read again when a word is started and it is older than this.
constexpr qint64 kFreshMs = 5000;

// A .gitignore is small; this much of it is read.
constexpr qint64 kGitignoreBytes = 256 * 1024;

const QSet<QString> kSkippedFolders = {".git", "node_modules", "build", "dist", "target", "__pycache__", ".venv", "venv"};

} // namespace

FileMentions::FileMentions(LocalRunner *runner, QObject *parent) : QObject(parent), m_runner(runner) {}

QString FileMentions::citation(const QString &path, bool isDir) {
    const QString shown = isDir ? path + '/' : path;
    return shown.contains(QRegularExpression("\\s")) ? QStringLiteral("@\"%1\"").arg(shown) : '@' + shown;
}

// ---- The word under the cursor ----

void FileMentions::update(const QString &text, int cursor, const QString &folder) {
    if (text == m_lastText && cursor == m_lastCursor && folder == m_lastFolder)
        return;
    m_lastText = text;
    m_lastCursor = cursor;
    m_lastFolder = folder;

    cursor = qBound(0, cursor, int(text.size()));
    int start = cursor;
    while (start > 0 && !text.at(start - 1).isSpace() && text.at(start - 1) != '@')
        --start;
    // The word is `@...` and starts the text or follows a space.
    const bool word = !folder.isEmpty() && start > 0 && text.at(start - 1) == '@'
                      && (start - 1 == 0 || text.at(start - 2).isSpace());
    if (!word) {
        if (m_active) {
            m_active = false;
            m_dismissed = false;
            m_start = -1;
            m_results.clear();
            emit changed();
        }
        return;
    }
    const bool started = !m_active || m_start != start - 1;
    m_start = start - 1;
    if (started)
        m_dismissed = false;
    m_active = true;
    m_query = text.mid(start, cursor - start);
    if (started)
        refresh(folder, false);
    recompute();
}

void FileMentions::close() {
    if (!m_active || m_dismissed)
        return;
    m_dismissed = true;
    emit changed();
}

void FileMentions::move(int delta) {
    if (m_results.isEmpty())
        return;
    m_current = ((m_current + delta) % int(m_results.size()) + int(m_results.size())) % int(m_results.size());
    emit changed();
}

QVariantMap FileMentions::accept(const QString &text, int cursor, int index) {
    const int pick = index < 0 ? m_current : index;
    if (!m_active || m_start < 0 || pick >= m_results.size() || m_start > text.size())
        return {};
    const QVariantMap result = m_results.at(pick).toMap();
    const bool isDir = result.value("isDir").toBool();
    cursor = qBound(m_start, cursor, int(text.size()));
    QString cited = citation(result.value("path").toString(), isDir);
    // A file ends the word; a folder keeps it open to go on into it.
    if (!isDir || cited.endsWith('"'))
        cited += ' ';
    const QString out = text.left(m_start) + cited + text.mid(cursor);
    return {{"text", out}, {"cursor", int(m_start + cited.size())}};
}

// ---- The files ----

void FileMentions::refresh(const QString &folder, bool force) {
    const bool fresh = folder == m_folder && m_readAt.isValid() && m_readAt.msecsTo(QDateTime::currentDateTimeUtc()) < kFreshMs;
    if (!force && (fresh || (m_loading && folder == m_folder)))
        return;
    if (folder != m_folder) {
        m_entries.clear();
        m_folder = folder;
    }
    const quint64 generation = ++m_generation;
    m_loading = true;
    m_runner->run("git", {"-c", "core.quotepath=off", "ls-files", "-z", "--cached", "--others", "--exclude-standard"}, folder,
                  [this, folder, generation](const ProcessResult &result) {
                      if (generation != m_generation)
                          return;
                      if (result.ok())
                          setFiles(folder, result.out.split('\0', Qt::SkipEmptyParts)); // -z: names come unquoted
                      else
                          walk(folder, generation);
                  });
    emit changed();
}

// Not a repository: the folders below it, breadth first, without the usual build folders and
// what the folder's own .gitignore names.
void FileMentions::walk(const QString &folder, quint64 generation) {
    m_runner->readText(folder + "/.gitignore", kGitignoreBytes, LocalRunner::Part::Head,
                       [this, folder, generation](const TextRead &read) {
                           if (generation != m_generation)
                               return;
                           walkFolders(folder, generation, GitIgnore(read.ok ? read.text : QString()));
                       });
}

void FileMentions::walkFolders(const QString &folder, quint64 generation, const GitIgnore &ignore) {
    struct Walk {
        QStringList queue{QString()};
        QStringList paths;
        QStringList dirs; // every folder entered, so an empty one is still listed
        GitIgnore ignore;
    };
    auto state = std::make_shared<Walk>();
    state->ignore = ignore;
    // The continuation owns itself only through the listing it waits for (the lambda holds it weakly),
    // so nothing keeps the walk's state alive once it ends or a newer refresh made it stale.
    auto step = std::make_shared<std::function<void()>>();
    std::weak_ptr<std::function<void()>> weakStep = step;
    *step = [this, folder, generation, state, weakStep] {
        if (generation != m_generation)
            return;
        if (state->queue.isEmpty() || state->paths.size() >= kMaxWalked) {
            setFiles(folder, state->paths, state->dirs);
            return;
        }
        const std::shared_ptr<std::function<void()>> next = weakStep.lock();
        if (!next)
            return;
        const QString relative = state->queue.takeFirst();
        m_runner->listDir(relative.isEmpty() ? folder : folder + '/' + relative, [state, next, relative](const DirListing &listing) {
            for (const DirEntry &entry : listing.entries) {
                if (entry.name.startsWith('.') || (entry.isDir && kSkippedFolders.contains(entry.name)))
                    continue;
                const QString path = relative.isEmpty() ? entry.name : relative + '/' + entry.name;
                const bool isDir = entry.isDir && !entry.isSymlink;
                // An ignored folder is not entered, so nothing inside it can come back.
                if (state->ignore.ignores(path, isDir))
                    continue;
                if (isDir) {
                    state->queue << path;
                    state->dirs << path;
                } else {
                    state->paths << path;
                }
            }
            (*next)();
        });
    };
    (*step)();
}

void FileMentions::setFiles(const QString &folder, const QStringList &paths, const QStringList &folders) {
    QSet<QString> seen;
    QList<Entry> entries;
    auto add = [&](const QString &path, bool isDir) {
        if (path.isEmpty() || seen.contains(path))
            return;
        seen.insert(path);
        entries << Entry{path, path.toLower(), path.mid(path.lastIndexOf('/') + 1).toLower(), isDir};
    };
    for (const QString &path : folders)
        add(path, true);
    for (const QString &path : paths) {
        // Folders are not listed by git: every parent of a file is one.
        for (qsizetype slash = path.indexOf('/'); slash >= 0; slash = path.indexOf('/', slash + 1))
            add(path.left(slash), true);
        add(path, false);
    }
    m_entries = entries;
    m_folder = folder;
    m_readAt = QDateTime::currentDateTimeUtc();
    m_loading = false;
    recompute();
}

// ---- The result ----

// 0 is the best; -1 does not match. The whole path first, then the name, then scattered letters.
int FileMentions::rank(const Entry &entry, const QString &query) {
    if (entry.lower.startsWith(query))
        return 0;
    if (entry.base.startsWith(query))
        return 1;
    if (entry.base.contains(query))
        return 2;
    if (entry.lower.contains(query))
        return 3;
    int at = 0;
    for (const QChar ch : query) {
        at = int(entry.lower.indexOf(ch, at));
        if (at < 0)
            return -1;
        ++at;
    }
    return 4;
}

void FileMentions::recompute() {
    if (!m_active)
        return;
    const QString query = m_query.toLower();
    struct Hit {
        int score;
        const Entry *entry;
    };
    QList<Hit> hits;
    for (const Entry &entry : std::as_const(m_entries)) {
        if (query.isEmpty()) {
            // The top of the folder: what is not inside another folder.
            if (!entry.path.contains('/'))
                hits << Hit{entry.isDir ? 0 : 1, &entry};
            continue;
        }
        const int score = rank(entry, query);
        if (score >= 0)
            hits << Hit{score, &entry};
    }
    std::sort(hits.begin(), hits.end(), [](const Hit &a, const Hit &b) {
        if (a.score != b.score)
            return a.score < b.score;
        if (a.entry->isDir != b.entry->isDir)
            return a.entry->isDir;
        if (a.entry->path.size() != b.entry->path.size())
            return a.entry->path.size() < b.entry->path.size();
        return a.entry->path < b.entry->path;
    });
    QVariantList results;
    for (const Hit &hit : std::as_const(hits)) {
        if (results.size() >= kMaxResults)
            break;
        const QString &path = hit.entry->path;
        const int slash = int(path.lastIndexOf('/'));
        results << QVariantMap{{"path", path},
                               {"name", path.mid(slash + 1)},
                               {"dir", slash < 0 ? QString() : path.left(slash)},
                               {"isDir", hit.entry->isDir}};
    }
    m_results = results;
    m_current = 0;
    emit changed();
}
