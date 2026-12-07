#include "worktree.h"

#include <QDesktopServices>
#include <QDir>
#include <QFileInfo>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QPointer>
#include <QRegularExpression>

#include "folderlinks.h"

namespace {

const QChar kField(0x1f);
const QChar kRecord(0x1e);

// Colour and cursor sequences a dev server prints (ESC [ ... letter).
QString withoutAnsi(QString text) {
    static const QRegularExpression ansi("\x1b\\[[0-9;?]*[ -/]*[@-~]");
    text.remove(ansi);
    return text;
}

QString firstLine(const QString &body) {
    for (const QString &line : body.split('\n')) {
        const QString trimmed = line.trimmed();
        if (!trimmed.isEmpty())
            return trimmed.left(200);
    }
    return {};
}

} // namespace

template <typename Fn>
auto Worktree::guarded(int generation, Fn fn) {
    return [self = QPointer<Worktree>(this), generation, fn](const auto &...args) {
        if (self && generation == self->m_generation)
            fn(args...);
    };
}

QStringList Worktree::defaultSearchRoots() {
    const QString configured = qEnvironmentVariable("CANDEIA_REPOS");
    if (!configured.isEmpty())
        return configured.split(':', Qt::SkipEmptyParts);
    const QString home = QDir::homePath();
    return {home + "/Documents/projects", home + "/Work", home + "/Projects"};
}

Worktree::Probe Worktree::networkProbe(QObject *owner) {
    auto *manager = new QNetworkAccessManager(owner);
    return [manager = QPointer<QNetworkAccessManager>(manager)](const QUrl &url, std::function<void(bool)> done) {
        if (!manager) {
            done(false);
            return;
        }
        QNetworkRequest request(url);
        request.setTransferTimeout(4000);
        QNetworkReply *reply = manager->get(request);
        // The local Caddy CA may not be trusted by this process; nothing
        // private is sent, only the question "does it answer?".
        QObject::connect(reply, &QNetworkReply::sslErrors, reply, [reply] {
            if (reply->url().host().endsWith(".braid.local"))
                reply->ignoreSslErrors();
        });
        QObject::connect(reply, &QNetworkReply::finished, reply, [reply, done = std::move(done)] {
            const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
            reply->deleteLater();
            done(status > 0 && status < 500);
        });
    };
}

namespace {

// The folder as git names it: through its symlinks when it exists (`git worktree list` prints
// the physical paths), else only tidied.
QString cleanFolder(const QString &folder) {
    if (folder.isEmpty())
        return {};
    const QString canonical = QFileInfo(folder).canonicalFilePath();
    return canonical.isEmpty() ? QDir::cleanPath(folder) : canonical;
}

} // namespace

Worktree::Worktree(LocalRunner *runner, Workspace *workspace, QSettings *settings, QStringList roots, QObject *parent)
    : QObject(parent), m_runner(runner), m_workspace(workspace), m_settings(settings), m_roots(std::move(roots)),
      m_probe(networkProbe(this)),
      m_logOpener([](const QUrl &url) { return QDesktopServices::openUrl(url); }) {
    m_timer.setSingleShot(true);
    connect(&m_timer, &QTimer::timeout, this, [this] {
        if (m_available && !m_loading)
            refresh();
        else
            updatePolling();
    });
    connect(workspace, &Workspace::activeConversationChanged, this, [this] { reload(); });
    connect(workspace, &Workspace::activeClaudeSessionChanged, this, [this] { claudeChanged(); });
    connect(workspace, &Workspace::windowActiveChanged, this, [this] {
        if (m_workspace->windowActive() && m_available && !m_loading)
            refresh();
        updatePolling();
    });
    connect(workspace, &Workspace::drawerToolChanged, this, [this] {
        const QString tool = m_workspace->drawerTool();
        if ((tool == "worktree" || tool == "commits") && !m_loading)
            refresh();
        updatePolling();
    });
    if (!workspace->activeProjectName().isEmpty() || !workspace->activeClaudeSessionId().isEmpty())
        reload();
}

// The session in front changed, or its name did (that alone changes nothing here).
void Worktree::claudeChanged() {
    const QString folder = cleanFolder(m_workspace->activeClaudeCwd());
    if (m_workspace->activeClaudeSessionId() == m_claudeId && folder == m_claudeCwd)
        return;
    reload();
}

void Worktree::setFolderLinks(FolderLinks *links) {
    m_links = links;
    if (!links)
        return;
    // Linking, changing or unlinking the project in front moves the panels at once.
    connect(links, &FolderLinks::changed, this, [this] {
        if (m_claudeId.isEmpty() && !m_workspace->activeProjectName().isEmpty()
            && m_links->folderOf(m_workspace->activeProjectId()) != m_linkSeen)
            reload();
    });
    if (!m_workspace->activeProjectName().isEmpty() && m_claudeId.isEmpty())
        reload();
}

QString Worktree::logPath() const {
    return m_path.isEmpty() ? QString() : m_path + "/.agents/runtime/dev.log";
}

bool Worktree::openFullLog() {
    const QString path = logPath();
    return !path.isEmpty() && m_logOpener(QUrl::fromLocalFile(path));
}

void Worktree::setPolling(bool on) {
    m_polling = on;
    updatePolling();
}

void Worktree::updatePolling() {
    if (!m_polling || !m_available || !m_workspace->windowActive()) {
        m_timer.stop();
        return;
    }
    const QString tool = m_workspace->drawerTool();
    const bool watched = tool == "worktree" || tool == "commits" || deployRunning();
    m_timer.start(watched ? 3000 : 30000);
}

QString Worktree::errorText() const {
    if (!m_claudeId.isEmpty()) {
        if (m_errorCode == "noProject")
            return tr("This session has no folder, so there is no repository to look at.");
        if (m_errorCode == "notGitRepo")
            return tr("The folder %1 of this session is not inside a git repository.").arg(m_claudeCwd);
    }
    if (m_errorCode == "noProject")
        return tr("This conversation has no project, so there is no repository to look at.");
    if (m_errorCode == "repoNotFound")
        return tr("No repository named %1 was found in %2.").arg(m_project, m_triedRoots.join(", "));
    if (m_errorCode == "notGitRepo")
        return tr("The folder of %1 is not a git repository.").arg(m_project);
    if (m_errorCode == "gitFailed")
        return tr("git could not list the worktrees of %1.").arg(m_project);
    return {};
}

QString Worktree::name() const {
    return m_path.isEmpty() ? QString() : QFileInfo(m_path).fileName();
}

QString Worktree::environment() const {
    if (m_checks.servers < 0)
        return "checking";
    if (m_checks.servers == 0)
        return "stopped";
    if (m_checks.preview < 0)
        return "checking";
    return m_checks.preview == 1 ? "ready" : "starting";
}

QVariantList Worktree::steps() const {
    auto state = [](int value) { return value < 0 ? "checking" : value == 1 ? "done" : "failed"; };
    auto step = [](const char *key, const QString &state, const QString &detail) {
        return QVariant(QVariantMap{{"key", key}, {"state", state}, {"detail", detail}});
    };
    if (m_path.isEmpty())
        return {};
    return {
        step("git", "done", m_path),
        step("modules", state(m_checks.modules), "node_modules"),
        step("database", state(m_checks.database), ".data/api.sqlite"),
        step("servers", state(m_checks.servers), m_checks.serverDetail),
        step("preview", state(m_checks.preview), m_previewUrl),
    };
}

void Worktree::updateChecks(const std::function<void(Checks &)> &change) {
    const QVariantList stepsBefore = steps();
    const QString environmentBefore = environment();
    change(m_checks);
    if (steps() != stepsBefore)
        emit stepsChanged();
    if (environment() != environmentBefore)
        emit environmentChanged();
}

void Worktree::setLoading(bool loading) {
    if (loading == m_loading)
        return;
    m_loading = loading;
    emit loadingChanged();
}

void Worktree::begin(int generation) {
    if (generation == m_generation)
        ++m_pending;
}

void Worktree::end(int generation) {
    if (generation != m_generation)
        return;
    if (--m_pending <= 0) {
        m_pending = 0;
        setLoading(false);
        updatePolling();
    }
}

void Worktree::run(const QString &path, const QStringList &args, int generation,
                   std::function<void(const ProcessResult &)> done) {
    m_runner->run("git", QStringList{"-C", path} + args, {}, guarded(generation, std::move(done)), 15000);
}

QString Worktree::choice() const {
    if (!m_claudeId.isEmpty()) {
        // A pick holds for the folder it was made for: a session that comes back (or moves) in
        // another folder starts on that folder's own worktree.
        if (m_choiceFolders.value("claude:" + m_claudeId) != m_claudeCwd)
            return {};
        return m_choices.value("claude:" + m_claudeId);
    }
    const QString id = m_workspace->activeConversationId();
    if (id.isEmpty())
        return {};
    if (m_choices.contains(id))
        return m_choices.value(id);
    return m_settings ? m_settings->value("worktree/choice/" + id).toString() : QString();
}

void Worktree::remember(const QString &path) {
    // A session's choice lives as long as the app: its folder is the default.
    if (!m_claudeId.isEmpty()) {
        m_choices.insert("claude:" + m_claudeId, path);
        m_choiceFolders.insert("claude:" + m_claudeId, m_claudeCwd);
        return;
    }
    const QString id = m_workspace->activeConversationId();
    if (id.isEmpty())
        return;
    m_choices.insert(id, path);
    if (m_settings)
        m_settings->setValue("worktree/choice/" + id, path);
}

// ---- finding the repository and its worktrees ----

void Worktree::clearWorktree() {
    m_entries.clear();
    m_repoPath.clear();
    if (!m_worktrees.isEmpty()) {
        m_worktrees.clear();
        emit worktreesChanged();
    }
    if (!m_path.isEmpty() || !m_branch.isEmpty()) {
        m_path.clear();
        m_branch.clear();
        m_isMain = false;
        emit worktreeChanged();
    }
    m_commitCount = 0;
    m_commits.clear();
    m_scope = "branch";
    m_base.clear();
    emit commitsChanged();
    m_checks = {};
    m_log.clear();
    emit logChanged();
    if (!m_previewUrl.isEmpty()) {
        m_previewUrl.clear();
        emit previewChanged();
    }
    emit stepsChanged();
    emit environmentChanged();
}

void Worktree::reload() {
    const int generation = ++m_generation;
    m_pending = 0;
    m_claudeId = m_workspace->activeClaudeSessionId();
    m_claudeCwd = cleanFolder(m_workspace->activeClaudeCwd());
    m_project = m_claudeId.isEmpty() ? m_workspace->activeProjectName() : QFileInfo(m_claudeCwd).fileName();
    m_triedRoots.clear();
    m_linkSeen.clear();
    m_linkedFolder.clear();
    const bool wasAvailable = m_available;
    m_available = false;
    m_errorCode.clear();
    clearWorktree();
    emit errorChanged();
    if (wasAvailable)
        emit availableChanged();
    setLoading(true);
    begin(generation);
    if (!m_claudeId.isEmpty()) {
        // Git knows the repository from any folder inside it.
        if (m_claudeCwd.isEmpty())
            fail("noProject", generation);
        else
            listWorktrees(m_claudeCwd, generation);
    } else if (m_project.isEmpty()) {
        fail("noProject", generation);
    } else {
        findLinked(generation);
    }
}

// The folder linked to the project (ticket 286) holds the repository when it is there and git knows
// it; else the repository is the folder named like the project under the roots.
void Worktree::findLinked(int generation) {
    const QString id = m_workspace->activeProjectId();
    m_linkSeen = m_links && !id.isEmpty() ? m_links->folderOf(id) : QString();
    const QString folder = cleanFolder(m_linkSeen);
    if (folder.isEmpty()) {
        findRepo(0, generation);
        return;
    }
    m_runner->exists(folder, guarded(generation, [this, folder, generation](bool found) {
        if (found)
            listWorktrees(folder, generation, true);
        else
            findRepo(0, generation);
    }));
}

QString Worktree::containing(const QString &folder) const {
    QString best;
    for (const Entry &entry : m_entries) {
        const bool inside = folder == entry.path || folder.startsWith(entry.path + "/");
        if (inside && entry.path.size() > best.size())
            best = entry.path;
    }
    return best;
}

void Worktree::refresh() {
    if (!m_available || m_repoPath.isEmpty()) {
        reload();
        return;
    }
    const int generation = ++m_generation;
    m_pending = 0;
    setLoading(true);
    begin(generation);
    listWorktrees(m_repoPath, generation);
}

void Worktree::fail(const QString &code, int generation) {
    if (generation != m_generation)
        return;
    const bool wasAvailable = m_available;
    m_available = false;
    m_errorCode = code;
    clearWorktree();
    emit errorChanged();
    if (wasAvailable)
        emit availableChanged();
    end(generation);
}

void Worktree::findRepo(int index, int generation) {
    if (index >= m_roots.size()) {
        m_triedRoots = m_roots;
        fail("repoNotFound", generation);
        return;
    }
    const QString candidate = QDir::cleanPath(m_roots.at(index) + "/" + m_project);
    m_runner->exists(candidate, guarded(generation, [this, candidate, index, generation](bool found) {
        if (!found) {
            findRepo(index + 1, generation);
            return;
        }
        // `.git` is a folder in a checkout and a file in a linked worktree.
        m_runner->exists(candidate + "/.git", guarded(generation, [this, candidate, generation](bool isGit) {
            if (isGit)
                listWorktrees(candidate, generation);
            else
                fail("notGitRepo", generation);
        }));
    }));
}

void Worktree::listWorktrees(const QString &repo, int generation, bool viaLink) {
    run(repo, {"worktree", "list", "--porcelain"}, generation, [this, repo, generation, viaLink](const ProcessResult &result) {
        if (!result.ok() && viaLink) {
            findRepo(0, generation); // a linked folder git does not know: by name, as without a link
            return;
        }
        if (!result.ok()) {
            // A session's folder that git does not know is not a failure of git.
            fail(m_claudeId.isEmpty() ? "gitFailed" : "notGitRepo", generation);
            return;
        }
        QList<Entry> entries;
        for (const QString &block : result.out.split("\n\n", Qt::SkipEmptyParts)) {
            Entry entry;
            QString head;
            bool detached = false, bare = false, prunable = false;
            for (const QString &line : block.split('\n')) {
                if (line.startsWith("worktree "))
                    entry.path = line.mid(9).trimmed();
                else if (line.startsWith("HEAD "))
                    head = line.mid(5).trimmed();
                else if (line.startsWith("branch "))
                    entry.branch = line.mid(7).trimmed().remove(QRegularExpression("^refs/heads/"));
                else if (line == "detached")
                    detached = true;
                else if (line == "bare")
                    bare = true;
                else if (line.startsWith("prunable"))
                    prunable = true;
            }
            if (entry.path.isEmpty() || bare || (prunable && !entries.isEmpty()))
                continue;
            if (entry.branch.isEmpty() || detached)
                entry.branch = "(detached " + head.left(7) + ")";
            entry.isMain = entries.isEmpty();
            entries << entry;
        }
        if (entries.isEmpty()) {
            fail("gitFailed", generation);
            return;
        }
        m_entries = entries;
        if (viaLink)
            m_linkedFolder = repo;
        const bool wasAvailable = m_available;
        m_available = true;
        m_repoPath = entries.first().path;
        if (!m_errorCode.isEmpty()) {
            m_errorCode.clear();
            emit errorChanged();
        }
        if (!wasAvailable)
            emit availableChanged();

        const QString wanted = choice();
        QString path = entries.first().path;
        if (!m_claudeId.isEmpty() && !containing(m_claudeCwd).isEmpty())
            path = containing(m_claudeCwd);
        else if (!m_linkedFolder.isEmpty() && !containing(m_linkedFolder).isEmpty())
            path = containing(m_linkedFolder);
        for (const Entry &entry : entries)
            if (entry.path == wanted)
                path = entry.path;
        select(path);
        end(generation);
    });
}

void Worktree::chooseWorktree(const QString &path) {
    bool known = false;
    for (const Entry &entry : m_entries)
        known = known || entry.path == path;
    if (!known)
        return;
    remember(path);
    if (path == m_path)
        return;
    ++m_generation;
    m_pending = 0;
    setLoading(true);
    begin(m_generation);
    select(path);
    end(m_generation);
}

// Makes `path` the worktree shown and reads everything about it.
void Worktree::select(const QString &path) {
    const int generation = m_generation;
    const bool changed = path != m_path;
    const Entry *chosen = nullptr;
    for (const Entry &entry : m_entries)
        if (entry.path == path)
            chosen = &entry;
    if (!chosen)
        return;
    if (changed) {
        m_commitCount = 0;
        m_commits.clear();
        m_checks = {};
        m_log.clear();
        m_previewUrl.clear();
    }
    const bool identityChanged = chosen->path != m_path || chosen->branch != m_branch || chosen->isMain != m_isMain;
    m_path = chosen->path;
    m_branch = chosen->branch;
    m_isMain = chosen->isMain;

    QVariantList list;
    for (const Entry &entry : m_entries)
        list << QVariantMap{{"path", entry.path},
                            {"name", QFileInfo(entry.path).fileName()},
                            {"branch", entry.branch},
                            {"isMain", entry.isMain},
                            {"current", entry.path == m_path}};
    // Only when something differs: a new array makes the picker rebuild its rows.
    if (list != m_worktrees) {
        m_worktrees = list;
        emit worktreesChanged();
    }
    if (identityChanged)
        emit worktreeChanged();
    if (changed) {
        emit commitsChanged();
        emit previewChanged();
        emit logChanged();
        emit stepsChanged();
        emit environmentChanged();
    }
    loadCommits(generation);
    loadEnvironment(generation);
}

// ---- commits ----

void Worktree::loadCommits(int generation) {
    const QString path = m_path;
    const bool onMain = m_branch == "main";
    begin(generation);

    auto count = [this, path, generation](const QString &base) {
        const bool recent = base.isEmpty();
        const QString since = QString("--since=%1.days.ago").arg(kRecentDays);
        const QString range = recent ? QString("HEAD") : base + "..HEAD";
        const QStringList selection = recent ? QStringList{since, "HEAD"} : QStringList{range};
        if (m_scope != (recent ? "recent" : "branch") || m_base != base) {
            m_scope = recent ? "recent" : "branch";
            m_base = base;
            emit commitsChanged();
        }
        begin(generation);
        run(path, QStringList{"rev-list", "--count"} + selection, generation, [this, generation](const ProcessResult &result) {
            const int value = result.ok() ? result.out.trimmed().toInt() : 0;
            if (value != m_commitCount) {
                m_commitCount = value;
                emit commitsChanged();
            }
            end(generation);
        });
        begin(generation);
        run(path,
            QStringList{"log", "-n", QString::number(kMaxCommits), "--format=%H%x1f%an%x1f%ct%x1f%s%x1f%b%x1e"} + selection,
            generation, [this, generation](const ProcessResult &result) {
                QVariantList commits;
                if (result.ok()) {
                    for (const QString &raw : result.out.split(kRecord)) {
                        const QString text = raw.startsWith('\n') ? raw.mid(1) : raw;
                        const QStringList fields = text.split(kField);
                        if (fields.size() < 5 || fields.at(0).trimmed().isEmpty())
                            continue;
                        const QString full = fields.at(0).trimmed();
                        commits << QVariantMap{{"hash", full.left(7)},
                                               {"fullHash", full},
                                               {"author", fields.at(1)},
                                               {"time", fields.at(2).toLongLong() * 1000},
                                               {"subject", fields.at(3)},
                                               {"summary", firstLine(fields.mid(4).join(kField))}};
                    }
                }
                if (commits != m_commits) {
                    m_commits = commits;
                    emit commitsChanged();
                }
                end(generation);
            });
        end(generation); // the base lookup
    };

    if (onMain) {
        count({});
        return;
    }
    // The base is origin/main when it exists, else main, else there is none.
    run(path, {"rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"}, generation,
        [this, path, generation, count](const ProcessResult &origin) {
            if (origin.ok()) {
                count("origin/main");
                return;
            }
            run(path, {"rev-parse", "--verify", "--quiet", "refs/heads/main"}, generation,
                [count](const ProcessResult &local) { count(local.ok() ? "main" : QString()); });
        });
}

// ---- the preview environment ----

void Worktree::loadEnvironment(int generation) {
    const QString path = m_path;
    const QString runtime = path + "/.agents/runtime";

    // Preview address, then whether it answers.
    begin(generation);
    auto probe = [this, generation](const QString &url) {
        if (url != m_previewUrl) {
            m_previewUrl = url;
            emit previewChanged();
            emit stepsChanged();
        }
        if (url.isEmpty()) {
            updateChecks([](Checks &checks) { checks.preview = 0; });
            end(generation);
            return;
        }
        m_probe(QUrl(url), guarded(generation, [this, generation](bool answered) {
            updateChecks([answered](Checks &checks) { checks.preview = answered ? 1 : 0; });
            end(generation);
        }));
    };
    auto address = [](const QString &slug) { return slug.isEmpty() ? QString() : "https://" + slug + ".braid.local:8443"; };
    if (m_isMain) {
        probe(address("main"));
    } else {
        m_runner->readText(path + "/.env.local", 64 * 1024, LocalRunner::Part::Head,
                           guarded(generation, [probe, address](const TextRead &read) {
                               static const QRegularExpression slug("^WORKTREE_SLUG=[\"']?([^\"'\\s]+)", QRegularExpression::MultilineOption);
                               probe(address(read.ok ? slug.match(read.text).captured(1) : QString()));
                           }));
    }

    begin(generation);
    m_runner->exists(path + "/node_modules", guarded(generation, [this, generation](bool found) {
        updateChecks([found](Checks &checks) { checks.modules = found; });
        end(generation);
    }));
    begin(generation);
    m_runner->exists(path + "/.data/api.sqlite", guarded(generation, [this, generation](bool found) {
        updateChecks([found](Checks &checks) { checks.database = found; });
        end(generation);
    }));

    // The dev servers: the pid `start-dev.sh` wrote, still a live process.
    begin(generation);
    m_runner->readText(runtime + "/dev.pid", 64, LocalRunner::Part::Head, guarded(generation, [this, generation](const TextRead &read) {
        const int pid = read.ok ? read.text.trimmed().toInt() : 0;
        if (pid <= 0) {
            updateChecks([](Checks &checks) { checks.servers = 0; checks.serverDetail.clear(); });
            end(generation);
            return;
        }
        m_runner->exists("/proc/" + QString::number(pid), guarded(generation, [this, generation, pid](bool alive) {
            updateChecks([alive, pid](Checks &checks) {
                checks.servers = alive;
                checks.serverDetail = alive ? "pid " + QString::number(pid) : QString();
            });
            end(generation);
        }));
    }));

    begin(generation);
    m_runner->readText(runtime + "/dev.log", kMaxLogBytes, LocalRunner::Part::Tail, guarded(generation, [this, generation](const TextRead &read) {
        const QString text = read.ok ? withoutAnsi(read.text) : QString();
        if (text != m_log) {
            m_log = text;
            emit logChanged();
        }
        end(generation);
    }));
}
