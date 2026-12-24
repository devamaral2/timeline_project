#include "llamainstall.h"

#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QSet>
#include <QFileInfo>
#include <QRegularExpression>
#include <QStandardPaths>
#include <QSysInfo>
#include <QThread>
#include <QThreadPool>
#include <QUuid>

#include <sys/stat.h>
#include <unistd.h>

#include "tarextract.h"

// ---- The pinned release ----

QUrl LlamaPackage::url() const {
    return QUrl(QStringLiteral("https://github.com/ggml-org/llama.cpp/releases/download/%1/%2").arg(tag, file));
}

QList<LlamaPackage> LlamaPackages::pinned() {
    // Read on 2026-12-24 from https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/b13368 (`assets[].size` and `assets[].digest`).
    // The release is marked "pre-release" there, as every `bNNNN` of llama.cpp is: it is the project's own release of that build.
    return {
        LlamaPackage{"b13368", 13368, "cpu", "llama-b13368-bin-ubuntu-x64.tar.gz", 24501903LL,
                     "20bc773e5520fd593df1cd7f51d9845f4b7e565296fbda940db739727358ba83"},
        LlamaPackage{"b13368", 13368, "vulkan", "llama-b13368-bin-ubuntu-vulkan-x64.tar.gz", 29003767LL,
                     "cf3808175fe69d93f2b5283a9585638603cb61a7b4e6bb7e03fc2f8994ebddd5"},
    };
}

const LlamaPackage *LlamaPackages::choose(const QList<LlamaPackage> &packages, const QString &arch, bool gpu, bool vulkanLoader) {
    if (arch != QLatin1String("x86_64"))
        return nullptr; // the arm64 packages exist and were not run: not offered
    const LlamaPackage *cpu = nullptr, *vulkan = nullptr;
    for (const LlamaPackage &package : packages)
        (package.variant == QLatin1String("vulkan") ? vulkan : cpu) = &package;
    if (gpu && vulkanLoader && vulkan)
        return vulkan;
    return cpu;
}

bool LlamaPackages::gpuPresent(const QString &drmRoot) {
    const QDir drm(drmRoot);
    for (const QString &name : drm.entryList(QStringList{QStringLiteral("card*")}, QDir::Dirs | QDir::NoDotAndDotDot)) {
        if (name.contains('-')) // connectors: card1-DP-1
            continue;
        QFile vendor(drm.filePath(name) + QStringLiteral("/device/vendor"));
        if (!vendor.open(QIODevice::ReadOnly))
            continue;
        const QByteArray id = vendor.read(16).trimmed().toLower();
        if (id == "0x1002" || id == "0x10de")
            return true;
    }
    return false;
}

bool LlamaPackages::vulkanLoaderPresent(const QStringList &folders) {
    const QStringList where = folders.isEmpty() ? QStringList{"/usr/lib/x86_64-linux-gnu", "/usr/lib64", "/usr/lib", "/lib/x86_64-linux-gnu", "/lib64"}
                                                : folders;
    for (const QString &folder : where)
        if (QFileInfo::exists(folder + QStringLiteral("/libvulkan.so.1")))
            return true;
    return false;
}

// ---- Where it is installed ----

namespace {

QString markerOf(const LlamaPackage &package) {
    return QStringLiteral("%1 %2 %3\n").arg(package.tag, package.variant, package.sha256);
}

QString exeIn(const QString &folder, const LlamaPackage &package) {
    return folder + '/' + package.folderName() + '/' + package.top() + QStringLiteral("/llama-server");
}

bool isInstalled(const QString &folder, const LlamaPackage &package) {
    QFile marker(folder + '/' + package.folderName() + QStringLiteral("/.candeia-package"));
    if (!marker.open(QIODevice::ReadOnly) || marker.read(512) != markerOf(package).toUtf8())
        return false;
    const QFileInfo exe(exeIn(folder, package));
    return exe.isFile() && !exe.isSymLink() && exe.isExecutable();
}

} // namespace

QString LlamaInstall::defaultFolder() {
    return QDir::cleanPath(QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation) + QStringLiteral("/candeia/llama"));
}

QString LlamaInstall::appExecutable() {
    const QString folder = defaultFolder();
    const QList<LlamaPackage> packages = LlamaPackages::pinned();
    // Whichever of the pinned packages is on disk and whole (the one chosen for the computer, or the other if the computer changed).
    for (const LlamaPackage &package : packages)
        if (isInstalled(folder, package))
            return exeIn(folder, package);
    return {};
}

LlamaInstall::LlamaInstall(const Options &options, QObject *parent) : QObject(parent), m_options(options) {
    m_folder = options.folder.isEmpty() ? defaultFolder() : options.folder;
    if (m_options.packages.isEmpty())
        m_options.packages = LlamaPackages::pinned();
}

LlamaInstall::~LlamaInstall() {
    ++m_generation;
    if (m_workerDone) {
        QElapsedTimer waited;
        waited.start();
        while (!m_workerDone->load() && waited.elapsed() < 10000)
            QThread::msleep(1);
    }
}

const LlamaPackage *LlamaInstall::package() const {
    const QString arch = m_options.arch.isEmpty() ? QSysInfo::currentCpuArchitecture() : m_options.arch;
    const bool gpu = m_options.gpu >= 0 ? m_options.gpu != 0 : LlamaPackages::gpuPresent();
    const bool vulkan = m_options.vulkan >= 0 ? m_options.vulkan != 0 : LlamaPackages::vulkanLoaderPresent();
    return LlamaPackages::choose(m_options.packages, arch, gpu, vulkan);
}

bool LlamaInstall::installed() const {
    const LlamaPackage *chosen = package();
    return chosen && isInstalled(m_folder, *chosen);
}

// The one chosen for this computer when it is there; else whichever pinned package is whole (the computer's card or Vulkan loader may have
// changed since: a program that works is not thrown away for another one that is not even installed).
QString LlamaInstall::executable() const {
    const LlamaPackage *chosen = package();
    if (chosen && isInstalled(m_folder, *chosen))
        return exeIn(m_folder, *chosen);
    for (const LlamaPackage &other : m_options.packages)
        if (isInstalled(m_folder, other))
            return exeIn(m_folder, other);
    return {};
}

qint64 LlamaInstall::totalBytes() const {
    const LlamaPackage *chosen = m_hasChosen ? &m_chosen : package();
    return chosen ? chosen->bytes : 0;
}

qint64 LlamaInstall::doneBytes() const {
    if (m_state == State::Checking && m_download)
        return m_download->verifiedBytes();
    if (m_state == State::Downloading && m_download)
        return m_download->doneBytes();
    return m_state == State::Unpacking || m_state == State::Ready ? totalBytes() : 0;
}

// ---- Installing ----

// What is left of an install that did not end (a half-opened folder, a package of an older version of the app) goes. The download
// folder stays: it is what a download goes on from.
void LlamaInstall::sweepStale() {
    // Every package of the release this version of the app pins stays (the computer may pick the other one tomorrow); what goes is
    // another release's and a half-opened folder.
    QSet<QString> keep;
    for (const LlamaPackage &pinned : m_options.packages)
        keep << pinned.folderName();
    if (QFileInfo(m_folder).isSymLink()) // never the app's own folder: what it points at is not ours to tidy
        return;
    // Only what the app itself makes here: `.new-*` (and its `.tar`) and `bNNNN-variant`.
    static const QRegularExpression ours(QStringLiteral("^(\\.new-.+|b\\d+-[a-z0-9]+)$"));
    const QDir folder(m_folder);
    for (const QString &name : folder.entryList(QDir::AllEntries | QDir::NoDotAndDotDot | QDir::Hidden)) {
        if (keep.contains(name) || !ours.match(name).hasMatch())
            continue;
        const QString path = folder.filePath(name);
        const QFileInfo info(path);
        if (info.isDir() && !info.isSymLink())
            QDir(path).removeRecursively();
        else
            QFile::remove(path);
    }
}

void LlamaInstall::fail(const QString &kind, const QString &detail, qint64 needed, qint64 available) {
    if (!m_staging.isEmpty()) {
        QDir(m_staging).removeRecursively();
        QFile::remove(m_staging + QStringLiteral(".tar"));
        m_staging.clear();
    }
    m_state = State::Failed;
    m_result = {};
    m_result.kind = kind;
    m_result.detail = detail;
    m_result.needed = needed;
    m_result.available = available;
    emit changed();
    emit finished();
}

void LlamaInstall::install() {
    if (active())
        return;
    m_result = {};
    const LlamaPackage *chosen = package();
    if (!chosen) {
        fail(QStringLiteral("unsupported"), m_options.arch.isEmpty() ? QSysInfo::currentCpuArchitecture() : m_options.arch);
        return;
    }
    m_chosen = *chosen;
    m_hasChosen = true;
    if (isInstalled(m_folder, m_chosen)) {
        m_state = State::Ready;
        emit changed();
        emit finished();
        return;
    }
    struct stat st;
    if (::lstat(QFile::encodeName(m_folder).constData(), &st) == 0 ? S_ISLNK(st.st_mode) || !S_ISDIR(st.st_mode) : !QDir().mkpath(m_folder)) {
        fail(QStringLiteral("file"), QStringLiteral("the folder cannot be used"));
        return;
    }
    QFile::setPermissions(m_folder, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);

    DownloadSpec spec;
    spec.url = m_options.urlOf ? m_options.urlOf(m_chosen) : m_chosen.url();
    spec.folder = m_folder + QStringLiteral("/download");
    spec.name = m_chosen.file;
    spec.bytes = m_chosen.bytes;
    spec.sha256 = m_chosen.sha256;
    delete m_download.data();
    m_download = new FileDownload(spec, m_options.policy, this);
    connect(m_download, &FileDownload::progressed, this, [this] { // the download tells the check too
        if (m_state == State::Downloading && m_download && m_download->state() == FileDownload::State::Verifying)
            m_state = State::Checking;
        emit changed();
    });
    connect(m_download, &FileDownload::finished, this, [this] { downloaded(); });
    m_state = State::Downloading;
    emit changed();
    m_download->start();
}

void LlamaInstall::stop() {
    if (!active())
        return;
    ++m_generation; // an unpacking in the other thread ends unseen and removes what it made
    if (m_download && m_download->active())
        m_download->stop(); // its `finished` comes back to `downloaded`, which sees the stop
    if (m_state == State::Unpacking) {
        m_state = State::Idle;
        m_result = {};
        m_result.kind = QStringLiteral("stopped");
        emit changed();
        emit finished();
    }
}

void LlamaInstall::downloaded() {
    if (!m_download)
        return;
    const DownloadResult result = m_download->result();
    if (!result.ok) {
        if (result.kind == QLatin1String("stopped")) {
            m_state = State::Idle;
            m_result = result;
            emit changed();
            emit finished();
            return;
        }
        fail(result.kind, result.detail, result.needed, result.available);
        m_result.status = result.status;
        m_result.keepsPartial = result.keepsPartial;
        return;
    }
    m_state = State::Unpacking;
    emit changed();
    m_staging = m_folder + QStringLiteral("/.new-") + QUuid::createUuid().toString(QUuid::Id128);
    const QString archive = m_download->spec().folder + '/' + m_chosen.file;
    const QString staging = m_staging;
    const QString top = m_chosen.top();
    const quint64 generation = ++m_generation;
    m_workerDone = std::make_shared<std::atomic<bool>>(false);
    auto done = m_workerDone;
    QPointer<LlamaInstall> self(this);
    QThreadPool::globalInstance()->start([self, archive, staging, top, generation, done] {
        const TarResult extracted = TarExtract::extract(archive, staging, top);
        if (LlamaInstall *target = self.data())
            QMetaObject::invokeMethod(
                target, [target, extracted, generation, staging] { target->unpacked(extracted.ok, extracted.error, generation, staging); },
                Qt::QueuedConnection);
        else
            QDir(staging).removeRecursively();
        done->store(true);
    });
}

void LlamaInstall::unpacked(bool ok, const QString &error, quint64 generation, const QString &staging) {
    if (generation != m_generation || m_state != State::Unpacking) { // stopped meanwhile: what was opened is not kept
        QDir(staging).removeRecursively(); // its own folder: `m_staging` may be the one of an install that began since
        if (m_staging == staging)
            m_staging.clear();
        return;
    }
    if (!ok) {
        fail(QStringLiteral("extract"), error);
        return;
    }
    const QFileInfo exe(m_staging + '/' + m_chosen.top() + QStringLiteral("/llama-server"));
    if (!exe.isFile() || exe.isSymLink() || !exe.isExecutable()) {
        fail(QStringLiteral("extract"), QStringLiteral("no llama-server in the package"));
        return;
    }
    QFile marker(m_staging + QStringLiteral("/.candeia-package"));
    if (!marker.open(QIODevice::WriteOnly | QIODevice::NewOnly) || marker.write(markerOf(m_chosen).toUtf8()) < 0) {
        fail(QStringLiteral("file"), QStringLiteral("the mark could not be written"));
        return;
    }
    marker.close();
    // Ready by ONE rename: the folder either is whole and marked, or is not there.
    const QString finalFolder = m_folder + '/' + m_chosen.folderName();
    QDir(finalFolder).removeRecursively();
    if (::rename(QFile::encodeName(m_staging).constData(), QFile::encodeName(finalFolder).constData()) != 0) {
        fail(QStringLiteral("file"), QStringLiteral("the package could not be put in place"));
        return;
    }
    m_staging.clear();
    QFile::remove(m_download->spec().folder + '/' + m_chosen.file);
    QDir().rmdir(m_download->spec().folder);
    sweepStale(); // the packages of an older version of the app
    m_state = State::Ready;
    m_result = {};
    m_result.ok = true;
    emit changed();
    emit finished();
}
