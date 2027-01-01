#include "remotefolders.h"

#include <QCoreApplication>
#include <QDir>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QPointer>
#include <QThreadPool>
#include <algorithm>

#include "folderlinks.h"
#include "session.h"

namespace {

constexpr int kMaxTaken = 1000;

// A folder name that is shown and opened: the rule of the contract (MACHINE_FOLDER_NAME_PATTERN), and one the disk's bytes could be
// read as text (a name that is not UTF-8 would not find its folder again).
bool nameValid(const QString &name) {
    if (name.isEmpty() || name.size() > RemoteFolders::kMaxName || name.startsWith('.') || name == QLatin1String("~"))
        return false;
    return std::none_of(name.cbegin(), name.cend(), [](QChar c) {
        return c == '/' || c == '\\' || c.unicode() < 0x20 || c.unicode() == 0x7f || c == QChar::ReplacementCharacter;
    });
}

// The real path is the home or inside it, with nothing hidden between them.
bool allowed(const QString &realHome, const QString &real) {
    if (realHome.isEmpty() || real.isEmpty())
        return false;
    if (real == realHome)
        return true;
    const QString root = realHome.endsWith('/') ? realHome : realHome + '/';
    if (!real.startsWith(root))
        return false;
    const QStringList names = real.mid(root.size()).split('/');
    return std::none_of(names.cbegin(), names.cend(), [](const QString &name) { return name.startsWith('.'); });
}

bool isRepository(const QString &folder) {
    return QFileInfo::exists(folder + QStringLiteral("/.git")); // a folder, or the file of a worktree or submodule
}

int sizeOf(const QJsonObject &object) {
    return int(QJsonDocument(object).toJson(QJsonDocument::Compact).size());
}

} // namespace

RemoteFolders::RemoteFolders(ApiClient *api, Session *session, FolderLinks *links, const QString &machineId, QObject *parent)
    : QObject(parent), m_api(api), m_session(session), m_links(links), m_machineId(machineId), m_home(QDir::homePath()) {}

bool RemoteFolders::pathValid(const QString &path) {
    if (path.isEmpty())
        return true;
    if (path.size() > kMaxPath)
        return false;
    const QStringList names = path.split('/');
    return std::all_of(names.cbegin(), names.cend(), nameValid);
}

QString RemoteFolders::resolve(const QString &home, const QString &path) {
    if (!pathValid(path))
        return {};
    const QString realHome = QFileInfo(home).canonicalFilePath();
    const QString real = QFileInfo(path.isEmpty() ? home : home + '/' + path).canonicalFilePath();
    return allowed(realHome, real) && QFileInfo(real).isDir() ? real : QString();
}

MachineFolderAnswer RemoteFolders::read(const QString &home, const QString &path, const QHash<QString, QString> &links) {
    const QString folder = resolve(home, path);
    if (folder.isEmpty())
        return MachineFolderAnswer::refused(QStringLiteral("folder_not_found"));
    const QDir dir(folder);
    if (!QFileInfo(folder).isReadable() || !QFileInfo(folder).isExecutable())
        return MachineFolderAnswer::refused(QStringLiteral("folder_failed"));

    // The links by their real folder; of two projects on one folder, the lower id, so the answer is always the same.
    QHash<QString, QString> projects;
    for (auto it = links.cbegin(); it != links.cend(); ++it) {
        const QString real = QFileInfo(it.value()).canonicalFilePath();
        if (!real.isEmpty() && (!projects.contains(real) || it.key() < projects.value(real)))
            projects.insert(real, it.key());
    }

    const QString realHome = QFileInfo(home).canonicalFilePath();
    struct Found {
        QString name;
        QString real;
    };
    QList<Found> found;
    for (const QFileInfo &entry : dir.entryInfoList(QDir::Dirs | QDir::NoDotAndDotDot, QDir::NoSort)) {
        const QString name = entry.fileName();
        if (!nameValid(name) || path.size() + 1 + name.size() > kMaxPath)
            continue;
        const QString real = entry.isSymLink() ? entry.canonicalFilePath() : folder + '/' + name;
        if (allowed(realHome, real))
            found << Found{name, real};
    }
    std::sort(found.begin(), found.end(), [](const Found &a, const Found &b) {
        const int order = QString::localeAwareCompare(a.name.toCaseFolded(), b.name.toCaseFolded());
        return order != 0 ? order < 0 : a.name < b.name;
    });

    MachineFolderAnswer answer;
    answer.result = QStringLiteral("folders");
    answer.repository = isRepository(folder);
    answer.projectId = projects.value(folder);
    int bytes = sizeOf(answer.toJson());
    for (const Found &each : std::as_const(found)) {
        const MachineFolderAnswer::Folder shown{each.name, isRepository(each.real), projects.value(each.real)};
        bytes += sizeOf(shown.toJson()) + 1;
        if (answer.folders.size() >= kMaxFolders || bytes > kMaxAnswerBytes) {
            answer.truncated = true;
            break;
        }
        answer.folders << shown;
    }
    return answer;
}

void RemoteFolders::handle(const MachineOrder &order) {
    if (order.requestId.isEmpty() || m_taken.contains(order.requestId))
        return;
    if (m_taken.size() > kMaxTaken)
        m_taken.clear();
    m_taken.insert(order.requestId);
    work(order);
}

void RemoteFolders::work(const MachineOrder &order) {
    const bool linking = order.kind == QLatin1String("link_folder");
    if ((!linking && order.kind != QLatin1String("folders")) || (linking && (order.path.isEmpty() || order.projectId.isEmpty()))) {
        answer(order.requestId, MachineFolderAnswer::refused(QStringLiteral("folder_failed")));
        return;
    }
    const QString account = m_session->accountKey();
    const QString home = m_home;
    const QHash<QString, QString> links = m_links->linkedFolders();
    QPointer<RemoteFolders> self(this);
    // Off the window's thread: a folder can be on a slow or sleeping disk.
    QThreadPool::globalInstance()->start([self, order, linking, account, home, links] {
        const MachineFolderAnswer listing = linking ? MachineFolderAnswer() : read(home, order.path, links);
        const QString folder = linking ? resolve(home, order.path) : QString();
        QMetaObject::invokeMethod(
            qApp,
            [self, order, linking, account, listing, folder] {
                if (!self || self->m_session->state() != QLatin1String("signedIn") || self->m_session->accountKey() != account)
                    return;
                if (linking)
                    self->link(order, folder);
                else
                    self->answer(order.requestId, listing);
            },
            Qt::QueuedConnection);
    });
}

void RemoteFolders::link(const MachineOrder &order, const QString &folder) {
    if (folder.isEmpty()) {
        answer(order.requestId, MachineFolderAnswer::refused(QStringLiteral("folder_not_found")));
        return;
    }
    // A folder that is gone is not one to protect: the project takes the new one.
    const QString current = m_links->folderExists(order.projectId) ? m_links->folderOf(order.projectId) : QString();
    if (!current.isEmpty() && QFileInfo(current).canonicalFilePath() == folder) {
        answer(order.requestId, MachineFolderAnswer::linked());
        return;
    }
    if (!current.isEmpty() && !order.replace) {
        answer(order.requestId, MachineFolderAnswer::refused(QStringLiteral("project_has_folder")));
        return;
    }
    // Kept as the person sees it in the window (through its own links), not as the disk resolves it.
    const bool done = m_links->link(order.projectId, m_home + '/' + order.path);
    answer(order.requestId, done ? MachineFolderAnswer::linked() : MachineFolderAnswer::refused(QStringLiteral("folder_failed")));
}

void RemoteFolders::answer(const QString &requestId, const MachineFolderAnswer &answer) {
    QPointer<RemoteFolders> self(this);
    m_api->answerMachineFolder(m_machineId, requestId, answer, [self, requestId](const ApiReply<Unit> &reply) {
        // Not heard: the poll brings the request again while the person waits. A 404 is a person who no longer does.
        if (self && !reply.ok() && reply.error.kind != ApiError::NotFound)
            self->m_taken.remove(requestId);
    });
}
