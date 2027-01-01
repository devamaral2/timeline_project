#include "modellibrary.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QTimer>

#include "domain.h"
#include "llamahost.h"

namespace {

// The nearest folder of `path` that exists (the free space of a folder that is not made yet is the one of the folder it will be in).
QString existingFolder(const QString &path) {
    QString current = path;
    while (!current.isEmpty() && !QFileInfo(current).isDir()) {
        const QString parent = QFileInfo(current).absolutePath();
        if (parent == current)
            break;
        current = parent;
    }
    return current.isEmpty() ? QStringLiteral("/") : current;
}

QString folderOf(const LocalModel &model) {
    return QFileInfo(LocalModels::pathOf(model)).absolutePath();
}

// The mark first: a file without its mark is a model that is not ready, never a mark of a file that is gone.
void eraseFiles(const LocalModel &model) {
    QFile::remove(LocalModels::markPathOf(model));
    QFile::remove(LocalModels::pathOf(model));
    QFile::remove(FileDownload::partialPath(folderOf(model), model.file));
}

} // namespace

QString ModelLibrary::answerId(Answer answer) {
    switch (answer) {
    case Answer::Accepted:
        return QStringLiteral("accepted");
    case Answer::AlreadyReady:
        return QStringLiteral("alreadyReady");
    case Answer::DoesNotFit:
        return QStringLiteral("doesNotFit");
    case Answer::NoSpace:
        return QStringLiteral("noSpace");
    case Answer::NeedsProgram:
        return QStringLiteral("needsProgram");
    case Answer::Unknown:
        break;
    }
    return QStringLiteral("unknown");
}

QString ModelLibrary::removalId(Removal removal) {
    switch (removal) {
    case Removal::Removed:
        return QStringLiteral("removed");
    case Removal::InUse:
        return QStringLiteral("inUse");
    case Removal::Failed:
        return QStringLiteral("failed");
    case Removal::Unknown:
        break;
    }
    return QStringLiteral("unknown");
}

ModelLibrary::ModelLibrary(LlamaHost *host, const Options &options, QObject *parent)
    : QObject(parent), m_host(host), m_options(options) {
    m_install = new LlamaInstall(m_options.install, this);
    m_install->sweepStale();
    m_host->setAppProgram([this] { return m_install->executable(); });
    connect(m_install, &LlamaInstall::changed, this, &ModelLibrary::touched);
    connect(m_install, &LlamaInstall::finished, this, &ModelLibrary::installFinished);
    connect(m_host, &LlamaHost::stateChanged, this, &ModelLibrary::touched);
    connect(m_host, &LlamaHost::programChanged, this, &ModelLibrary::touched);
    connect(m_host, &LlamaHost::leasesChanged, this, &ModelLibrary::touched);
    LocalModels::reloadRemembered(); // the ones the person asked for from the web, from the disk (a start is the one place that reads them)
    for (const LocalModel &model : LocalModels::downloaded())
        m_ready << model.id;
    refreshMemory();
    if (m_options.checkProgram)
        QTimer::singleShot(0, this, [this] { checkProgram(); });
}

ModelLibrary::~ModelLibrary() {
    ++m_generation;
    // The host outlives the library: it must not call back into it.
    m_host->setAppProgram([] { return LlamaInstall::appExecutable(); });
}

const LocalModel *ModelLibrary::modelFor(const QString &id) const {
    return LocalModels::find(id);
}

// ---- What is shown ----

QString ModelLibrary::stateOf(const LocalModel &model) const {
    if (LocalModels::isDownloaded(model))
        return QStringLiteral("ready");
    if (m_current && m_currentId == model.id)
        return m_current->state() == FileDownload::State::Verifying ? QStringLiteral("verifying") : QStringLiteral("downloading");
    if (m_queue.contains(model.id) || m_wanted.contains(model.id))
        return QStringLiteral("queued");
    if (m_failed.contains(model.id))
        return QStringLiteral("failed");
    if (FileDownload::partialSize(folderOf(model), model.file) > 0)
        return QStringLiteral("partial");
    return QStringLiteral("notDownloaded");
}

QVariantMap ModelLibrary::modelOf(const QString &id) const {
    const LocalModel *model = modelFor(id);
    if (!model)
        return {};
    const QString state = stateOf(*model);
    qint64 done = 0;
    qint64 verified = 0;
    if (state == QLatin1String("ready"))
        done = model->bytes;
    else if (m_current && m_currentId == id) {
        done = m_current->doneBytes();
        verified = m_current->verifiedBytes();
    } else
        done = FileDownload::partialSize(folderOf(*model), model->file);
    QVariantMap row{{"id", model->id},
                    {"name", model->name},
                    {"company", model->company},
                    {"companyId", model->companyId},
                    {"bytes", model->bytes},
                    {"fits", ModelFit::idOf(ModelFit::judge(*model, m_memory))},
                    {"state", state},
                    {"downloadedBytes", done},
                    {"verifiedBytes", verified},
                    {"error", state == QLatin1String("failed") ? m_failed.value(id).kind : QString()},
                    {"notice", QString()},
                    {"needed", qint64(0)},
                    {"available", qint64(0)},
                    {"waitsProgram", m_wanted.contains(id)},
                    {"inUse", m_host->leases() > 0 && m_host->modelId() == id}};
    if (state == QLatin1String("failed")) {
        row["needed"] = m_failed.value(id).needed;
        row["available"] = m_failed.value(id).available;
    }
    if (m_notices.contains(id)) {
        const Notice notice = m_notices.value(id);
        row["notice"] = notice.kind;
        row["needed"] = notice.needed;
        row["available"] = notice.available;
    }
    return row;
}

QVariantList ModelLibrary::models() const {
    QVariantList out;
    for (const LocalModel &model : LocalModels::all())
        out << modelOf(model.id);
    return out;
}

bool ModelLibrary::anyReady() const {
    return !m_ready.isEmpty();
}

QVariantMap ModelLibrary::program() const {
    QString state = QStringLiteral("unknown");
    switch (m_install->state()) {
    case LlamaInstall::State::Downloading:
        state = QStringLiteral("downloading");
        break;
    case LlamaInstall::State::Checking:
        state = QStringLiteral("checking");
        break;
    case LlamaInstall::State::Unpacking:
        state = QStringLiteral("unpacking");
        break;
    default:
        if (m_installFailed)
            state = QStringLiteral("failed");
        else if (m_program == Program::Ready)
            state = QStringLiteral("ready");
        else if (m_program == Program::Missing)
            state = QStringLiteral("missing");
        else if (m_program == Program::Old)
            state = QStringLiteral("old");
        break;
    }
    const LlamaPackage *package = m_install->package();
    QString wanted;
    if (!m_wanted.isEmpty())
        if (const LocalModel *model = modelFor(m_wanted.first()))
            wanted = model->name;
    return QVariantMap{{"state", state},
                       {"source", m_host->programSource()},
                       {"build", m_program == Program::Ready ? m_host->programBuild() : m_programBuild},
                       {"asking", !m_wanted.isEmpty()},
                       {"wanted", wanted},
                       {"packageBytes", package ? package->bytes : qint64(0)},
                       {"doneBytes", m_install->active() ? m_install->doneBytes() : qint64(0)},
                       {"error", m_installFailed ? m_installResult.kind : QString()},
                       {"needed", m_installFailed ? m_installResult.needed : qint64(0)},
                       {"available", m_installFailed ? m_installResult.available : qint64(0)}};
}

// ---- The program ----

void ModelLibrary::checkProgram() {
    const quint64 generation = ++m_generation;
    QPointer<ModelLibrary> self(this);
    m_host->checkSetup([self, generation](const AgentSetup &setup) {
        if (self)
            self->programChecked(setup, generation);
    });
}

void ModelLibrary::programChecked(const AgentSetup &setup, quint64 generation) {
    if (generation != m_generation)
        return;
    const bool afterInstall = m_justInstalled;
    m_justInstalled = false;
    if (setup.state == AgentSetup::Ready) {
        m_program = Program::Ready;
        m_programBuild = m_host->programBuild();
        m_programVersion = setup.version;
        m_installFailed = false;
        refreshMemory();
        for (const QString &id : std::as_const(m_wanted))
            if (!m_queue.contains(id) && modelFor(id))
                m_queue << id;
        m_wanted.clear();
        pump();
    } else {
        m_program = setup.state == AgentSetup::Missing ? Program::Missing : Program::Old;
        m_programBuild = setup.state == AgentSetup::Missing ? 0 : setup.version.toInt();
        // The models that were only waiting for the program wait for the person's ok instead.
        for (const QString &id : std::as_const(m_queue))
            if (!m_wanted.contains(id))
                m_wanted << id;
        m_queue.clear();
        if (afterInstall) {
            m_installFailed = true;
            m_installResult = {};
            m_installResult.kind = QStringLiteral("unusable");
        }
    }
    emit changed();
}

void ModelLibrary::installProgram() {
    if (m_install->active() || m_program == Program::Ready || m_program == Program::Unknown)
        return;
    m_installFailed = false;
    m_installResult = {};
    m_install->install();
    emit changed();
}

void ModelLibrary::stopProgram() {
    if (m_install->active())
        m_install->stop();
}

void ModelLibrary::declineProgram() {
    m_wanted.clear();
    m_installFailed = false;
    emit changed();
}

void ModelLibrary::installFinished() {
    if (m_install->state() == LlamaInstall::State::Ready) {
        m_host->forgetProgram();
        m_justInstalled = true;
        checkProgram();
    } else if (m_install->result().kind != QLatin1String("stopped")) {
        m_installFailed = true;
        m_installResult = m_install->result();
    }
    emit changed();
}

void ModelLibrary::refreshMemory() {
    const Memory base = m_options.memory ? m_options.memory() : ModelFit::measure();
    m_memory = base;
    if (m_program != Program::Ready)
        return;
    QPointer<ModelLibrary> self(this);
    m_host->listDevices([self, base](const QString &devices) {
        if (!self)
            return;
        self->m_memory = ModelFit::parseDevices(devices, base);
        emit self->changed();
    });
}

void ModelLibrary::refresh() {
    m_notices.clear();
    refreshMemory();
    if (!m_install->active())
        checkProgram();
    settle();
}

// ---- Download ----

qint64 ModelLibrary::spaceFor(const LocalModel &model, qint64 *available) const {
    const QString folder = existingFolder(folderOf(model));
    *available = m_options.policy.freeSpace ? m_options.policy.freeSpace(folder) : FileDownload::freeBytes(folder);
    return model.bytes - FileDownload::partialSize(folderOf(model), model.file) + m_options.policy.reserveBytes;
}

ModelLibrary::Answer ModelLibrary::download(const QString &id) {
    const LocalModel *model = modelFor(id);
    if (!model)
        return Answer::Unknown;
    if (LocalModels::isDownloaded(*model))
        return Answer::AlreadyReady;
    if ((m_current && m_currentId == id) || m_queue.contains(id))
        return Answer::Accepted;
    m_notices.remove(id);
    if (ModelFit::judge(*model, m_memory) == Fit::No) {
        m_notices[id] = Notice{QStringLiteral("doesNotFit"), ModelFit::needed(*model), 0};
        emit changed();
        return Answer::DoesNotFit;
    }
    qint64 available = -1;
    const qint64 needed = spaceFor(*model, &available);
    if (available >= 0 && available < needed) {
        m_notices[id] = Notice{QStringLiteral("noSpace"), needed, available};
        emit changed();
        return Answer::NoSpace;
    }
    if (m_program == Program::Missing || m_program == Program::Old) {
        if (!m_wanted.contains(id))
            m_wanted << id;
        m_failed.remove(id);
        emit changed();
        return Answer::NeedsProgram;
    }
    m_failed.remove(id);
    m_queue << id;
    pump();
    emit changed();
    return Answer::Accepted;
}

ModelLibrary::Answer ModelLibrary::download(const QString &id, const MachineModelSpec &spec) {
    if (LocalModels::inCatalog(id))
        return download(id);
    const std::optional<LocalModel> wanted = LocalModels::fromSpec(id, spec);
    if (!wanted)
        return Answer::Unknown;
    if (const LocalModel *known = LocalModels::remembered(id)) {
        // What it is doing (ready, running, waiting) is judged by the file it has now, and goes on: another sha256 for the same id
        // (a tag that moved) changes nothing under it.
        const QString state = stateOf(*known);
        if (state == QLatin1String("ready") || state == QLatin1String("downloading") || state == QLatin1String("verifying")
            || state == QLatin1String("queued"))
            return download(id);
        if (known->sha256 != wanted->sha256 || known->bytes != wanted->bytes || known->url() != wanted->url()) {
            eraseFiles(*known); // the piece it left is of another file
            m_failed.remove(id);
            m_notices.remove(id);
        }
    }
    if (!LocalModels::remember(id, spec))
        return Answer::Unknown;
    return download(id);
}

void ModelLibrary::pump() {
    if (m_current || m_program != Program::Ready)
        return;
    while (!m_queue.isEmpty()) {
        const QString id = m_queue.takeFirst();
        const LocalModel *model = modelFor(id);
        if (!model || LocalModels::isDownloaded(*model))
            continue;
        begin(*model);
        return;
    }
}

void ModelLibrary::begin(const LocalModel &model) {
    DownloadSpec spec;
    spec.url = QUrl(model.url());
    spec.folder = folderOf(model);
    spec.name = model.file;
    spec.bytes = model.bytes;
    spec.sha256 = model.sha256;
    spec.markName = model.file + QStringLiteral(".verified");
    spec.markText = LocalModels::markTextOf(model).toUtf8();
    m_current = new FileDownload(spec, m_options.policy, this);
    m_currentId = model.id;
    connect(m_current, &FileDownload::progressed, this, &ModelLibrary::touched);
    connect(m_current, &FileDownload::finished, this, &ModelLibrary::downloadFinished);
    m_current->start();
}

void ModelLibrary::downloadFinished() {
    FileDownload *finished = m_current;
    if (!finished)
        return;
    const DownloadResult result = finished->result();
    const QString id = m_currentId;
    m_current = nullptr;
    m_currentId.clear();
    finished->deleteLater();
    if (result.ok)
        m_failed.remove(id);
    else if (result.kind != QLatin1String("stopped"))
        m_failed[id] = result;
    settle();
    pump();
}

bool ModelLibrary::stop(const QString &id) {
    if (m_current && m_currentId == id) {
        m_current->stop(); // finishes at once, and `downloadFinished` takes the next one
        return true;
    }
    const bool queued = m_queue.removeAll(id) > 0;
    const bool wanted = m_wanted.removeAll(id) > 0;
    if (queued || wanted)
        emit changed();
    return queued || wanted;
}

ModelLibrary::Removal ModelLibrary::remove(const QString &id) {
    const LocalModel *found = modelFor(id);
    if (!found)
        return Removal::Unknown;
    // By value: forgetting a model that is not in the catalog frees the entry `found` points to.
    const LocalModel model = *found;
    // A turn that is answering with this model is never cut off by a deletion.
    if (m_host->leases() > 0 && m_host->modelId() == id)
        return Removal::InUse;
    stop(id);
    if (m_host->modelId() == id)
        m_host->stop(); // loaded in memory but nobody is using it: give it back before its file goes
    eraseFiles(model);
    const bool gone = !QFileInfo::exists(LocalModels::pathOf(model)) && !QFileInfo::exists(LocalModels::markPathOf(model));
    // One that is not in the catalog is forgotten only when its file is gone: else it stays in the list, to be deleted again.
    if (gone && model.remembered)
        LocalModels::forget(id);
    QDir().rmdir(folderOf(model));
    m_failed.remove(id);
    m_notices.remove(id);
    settle();
    return gone ? Removal::Removed : Removal::Failed;
}

// ---- What changed ----

void ModelLibrary::settle() {
    QStringList ready;
    for (const LocalModel &model : LocalModels::downloaded())
        ready << model.id;
    const bool moved = ready != m_ready;
    m_ready = ready;
    if (moved)
        emit readyChanged();
    emit changed();
}

void ModelLibrary::touched() {
    emit changed();
}
