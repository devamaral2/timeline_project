#include "localmodels.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QSaveFile>
#include <QStandardPaths>
#include <list>

#include "domain.h"
#include "privatefiles.h"

namespace {

// The catalog is DATA, not code: packages/contracts/src/local-models.json, which the API reads too (ADR 0093) and CMake embeds as
// `:/local-models.json`. Every value in it was read on the official page of the repository on Hugging Face (its API with `?blobs=true`:
// the commit, the size and the sha256 of the LFS file, the license of the card) and from each model's card for what it says of
// llama.cpp. Changing a row means reading it there again; a download is exactly these revisions.
QList<LocalModel> build() {
    QFile file(QStringLiteral(":/local-models.json"));
    if (!file.open(QIODevice::ReadOnly)) {
        qCritical("The catalog of local models is not in the app");
        return {};
    }
    QJsonParseError parseError;
    const QJsonObject root = QJsonDocument::fromJson(file.readAll(), &parseError).object();
    if (parseError.error != QJsonParseError::NoError || root.value("version").toInt() != 1) {
        qCritical("The catalog of local models cannot be read");
        return {};
    }
    QList<LocalModel> models;
    for (const QJsonValue &value : root.value("models").toArray()) {
        const QJsonObject row = value.toObject();
        LocalModel model;
        model.id = row.value("id").toString();
        model.name = row.value("name").toString();
        model.companyId = row.value("companyId").toString();
        model.company = row.value("company").toString();
        model.publisher = row.value("publisher").toString(); // null reads as ""
        model.repository = row.value("repository").toString();
        model.revision = row.value("revision").toString();
        model.file = row.value("file").toString();
        model.bytes = row.value("bytes").toVariant().toLongLong();
        model.sha256 = row.value("sha256").toString();
        model.license = row.value("license").toString();
        model.minServerBuild = row.value("minServerBuild").toInt();
        model.contextTokens = LocalModels::kDefaultContext; // the app's choice, never the most the model can do
        if (model.id.isEmpty() || model.file.isEmpty() || model.revision.size() != 40 || model.sha256.size() != 64 || model.bytes <= 0) {
            qCritical("A row of the catalog of local models is incomplete: %s", qPrintable(model.id));
            return {};
        }
        models << model;
    }
    return models;
}

// The list the screens use: the catalog, or the one a test put in its place.
const QList<LocalModel> *g_override = nullptr;

const QList<LocalModel> &catalog() {
    return g_override ? *g_override : LocalModels::shipped();
}

// ---- What the API's schema allows (`packages/contracts`: `MACHINE_MODEL_ID_PATTERN`, `MACHINE_NAME_PATTERN`, `machineModelSpecSchema`,
// `OLLAMA_NAME_PATTERN`, `OLLAMA_TAG_PATTERN`). Anchored with `\A..\z`: a `$` would let a line break at the end through. ----

bool matches(const char *pattern, const QString &text) {
    const QRegularExpression expression(QRegularExpression::anchoredPattern(QString::fromUtf8(pattern)));
    return expression.match(text).hasMatch();
}

bool validId(const QString &id) {
    return id.size() <= 120 && matches("[a-z0-9][a-z0-9._~-]*", id);
}

// What the API calls a machine name: it goes into the report, and a report with one it refuses is refused whole.
bool validName(const QString &name) {
    return name.size() >= 1 && name.size() <= 40 && name == name.trimmed() && matches("[\\p{L}\\p{N}][\\p{L}\\p{N} ._()'\\x{2019}-]*", name);
}

constexpr qint64 kMaxBytes = qint64(1) << 40;
// What is read of a `model.json`: a spec is a few hundred bytes.
constexpr qint64 kMaxRememberedBytes = 16 * 1024;

QString g_remoteBase; // tests only (`RemoteOverride`)

// The remembered models, kept where a pointer to one stays good while others come and go, for the folder `g_rememberedDir`.
std::list<LocalModel> g_remembered;
QString g_rememberedDir;
bool g_rememberedLoaded = false;

QString folderOf(const QString &id) {
    return LocalModels::modelsDir() + '/' + id;
}

QString specPathOf(const QString &id) {
    return folderOf(id) + QStringLiteral("/model.json");
}

void loadRemembered() {
    g_remembered.clear();
    g_rememberedDir = LocalModels::modelsDir();
    g_rememberedLoaded = true;
    const QDir dir(g_rememberedDir);
    // A link in place of a folder is the person's, not the app's: skipped, like a folder whose name is no id.
    const QStringList names = dir.entryList(QDir::Dirs | QDir::NoDotAndDotDot | QDir::NoSymLinks, QDir::Name);
    for (const QString &name : names) {
        if (!validId(name) || LocalModels::inCatalog(name))
            continue;
        const QFileInfo info(specPathOf(name));
        if (!info.isFile() || info.isSymLink() || info.size() > kMaxRememberedBytes)
            continue;
        QFile file(info.filePath());
        if (!file.open(QIODevice::ReadOnly))
            continue;
        QJsonParseError error;
        const QJsonObject root = QJsonDocument::fromJson(file.read(kMaxRememberedBytes + 1), &error).object();
        if (error.error != QJsonParseError::NoError || root.value("version").toInt() != 1 || !root.value("model").isObject())
            continue;
        // The folder says the id, so a file that says another one (copied in from elsewhere) is not this model.
        std::optional<LocalModel> model = LocalModels::fromSpec(name, MachineModelSpec::fromJson(root.value("model").toObject()));
        if (!model || catalog().size() + qsizetype(g_remembered.size()) >= LocalModels::kMaxModels)
            continue;
        g_remembered.push_back(*model);
    }
}

std::list<LocalModel> &rememberedList() {
    // Read on every call, like the folder: a test (and a person) may move XDG_DATA_HOME. The disk is read once per folder.
    if (!g_rememberedLoaded || g_rememberedDir != LocalModels::modelsDir())
        loadRemembered();
    return g_remembered;
}

bool saveRemembered(const LocalModel &model) {
    const QFileInfo folder(folderOf(model.id));
    if (folder.exists() && (folder.isSymLink() || !folder.isDir()))
        return false;
    const QString path = specPathOf(model.id);
    if (QFileInfo(path).isSymLink()) // a save would follow it
        return false;
    if (!keepPrivate(path))
        return false;
    QSaveFile file(path);
    if (!file.open(QIODevice::WriteOnly))
        return false;
    file.setPermissions(QFile::ReadOwner | QFile::WriteOwner);
    file.write(QJsonDocument(QJsonObject{{"version", 1}, {"model", LocalModels::specOf(model).toJson()}}).toJson(QJsonDocument::Compact));
    return file.commit();
}

} // namespace

const QList<LocalModel> &LocalModels::shipped() {
    static const QList<LocalModel> models = build();
    return models;
}

LocalModels::CatalogOverride::CatalogOverride(const QList<LocalModel> &models) {
    delete g_override;
    g_override = new QList<LocalModel>(models);
}

LocalModels::CatalogOverride::~CatalogOverride() {
    delete g_override;
    g_override = nullptr;
}

QString LocalModel::url() const {
    if (!urlBase.isEmpty())
        return urlBase + '/' + file;
    if (!ollamaName.isEmpty()) // a name with an owner ("owner/name") is under it, the others in the official library
        return QStringLiteral("https://registry.ollama.ai/v2/%1/blobs/sha256:%2")
            .arg(ollamaName.contains('/') ? ollamaName : QStringLiteral("library/") + ollamaName, sha256);
    return QStringLiteral("https://huggingface.co/%1/resolve/%2/%3").arg(repository, revision, file);
}

int LocalModel::requiredBuild() const {
    return qMax(minServerBuild, LocalModels::kMinServerBuild);
}

QList<LocalModel> LocalModels::all() {
    QList<LocalModel> models = catalog();
    for (const LocalModel &model : rememberedList())
        models << model;
    return models;
}

bool LocalModels::inCatalog(const QString &id) {
    for (const LocalModel &model : catalog())
        if (model.id == id)
            return true;
    return false;
}

const LocalModel *LocalModels::find(const QString &id) {
    for (const LocalModel &model : catalog())
        if (model.id == id)
            return &model;
    return remembered(id);
}

const LocalModel *LocalModels::findByName(const QString &name) {
    for (const LocalModel &model : catalog())
        if (model.name == name)
            return &model;
    for (const LocalModel &model : rememberedList())
        if (model.name == name)
            return &model;
    return nullptr;
}

// ---- The models that are not in the catalog ----

std::optional<LocalModel> LocalModels::fromSpec(const QString &requestedId, const MachineModelSpec &spec) {
    if (!validId(spec.id) || spec.id != requestedId || !validId(spec.companyId))
        return std::nullopt;
    if (!validName(spec.name) || !validName(spec.company))
        return std::nullopt;
    if (spec.bytes < 1 || spec.bytes > kMaxBytes || !matches("[0-9a-f]{64}", spec.sha256))
        return std::nullopt;
    LocalModel model;
    model.id = spec.id;
    model.name = spec.name;
    model.companyId = spec.companyId;
    model.company = spec.company;
    model.bytes = spec.bytes;
    model.sha256 = spec.sha256;
    model.contextTokens = kDefaultContext;
    model.remembered = true;
    if (spec.kind == QLatin1String("huggingface")) {
        // The file is also the name on the disk: no folder, no `..`, nothing the folder's other files could be mistaken for.
        if (!matches("[A-Za-z0-9][A-Za-z0-9._-]*/[A-Za-z0-9][A-Za-z0-9._-]*", spec.repository) || !matches("[0-9a-f]{40}", spec.revision)
            || spec.file.size() > 200 || !matches("[A-Za-z0-9][A-Za-z0-9._-]*\\.gguf", spec.file))
            return std::nullopt;
        model.repository = spec.repository;
        model.revision = spec.revision;
        model.file = spec.file;
    } else if (spec.kind == QLatin1String("ollama")) {
        if (!matches("(?:[A-Za-z0-9][A-Za-z0-9_-]{0,38}/)?[A-Za-z0-9][A-Za-z0-9._-]{0,63}", spec.ollamaName)
            || !matches("[A-Za-z0-9][A-Za-z0-9._-]{0,63}", spec.ollamaTag))
            return std::nullopt;
        model.ollamaName = spec.ollamaName;
        model.ollamaTag = spec.ollamaTag;
        model.file = QStringLiteral("model.gguf");
    } else {
        return std::nullopt;
    }
    if (!g_remoteBase.isEmpty())
        model.urlBase = g_remoteBase + '/' + model.id;
    return model;
}

MachineModelSpec LocalModels::specOf(const LocalModel &model) {
    MachineModelSpec spec;
    spec.id = model.id;
    spec.name = model.name;
    spec.company = model.company;
    spec.companyId = model.companyId;
    spec.bytes = model.bytes;
    spec.sha256 = model.sha256;
    if (!model.ollamaName.isEmpty()) {
        spec.kind = QStringLiteral("ollama");
        spec.ollamaName = model.ollamaName;
        spec.ollamaTag = model.ollamaTag;
    } else {
        spec.kind = QStringLiteral("huggingface");
        spec.repository = model.repository;
        spec.revision = model.revision;
        spec.file = model.file;
    }
    return spec;
}

const LocalModel *LocalModels::remember(const QString &requestedId, const MachineModelSpec &spec) {
    if (inCatalog(requestedId))
        return nullptr;
    const std::optional<LocalModel> model = fromSpec(requestedId, spec);
    if (!model)
        return nullptr;
    std::list<LocalModel> &list = rememberedList();
    auto known = list.begin();
    while (known != list.end() && known->id != model->id)
        ++known;
    if (known == list.end() && catalog().size() + qsizetype(list.size()) >= kMaxModels)
        return nullptr;
    if (!saveRemembered(*model))
        return nullptr;
    if (known != list.end()) {
        *known = *model;
        return &*known;
    }
    list.push_back(*model);
    return &list.back();
}

const LocalModel *LocalModels::remembered(const QString &id) {
    for (const LocalModel &model : rememberedList())
        if (model.id == id)
            return &model;
    return nullptr;
}

bool LocalModels::forget(const QString &id) {
    std::list<LocalModel> &list = rememberedList();
    bool listed = false;
    for (auto it = list.begin(); it != list.end(); ++it) {
        if (it->id == id) {
            list.erase(it);
            listed = true;
            break;
        }
    }
    // Only a name that is an id reaches a path.
    if (validId(id) && !inCatalog(id))
        QFile::remove(specPathOf(id));
    return listed;
}

void LocalModels::reloadRemembered() {
    loadRemembered();
}

LocalModels::RemoteOverride::RemoteOverride(const QString &base) {
    g_remoteBase = base;
}

LocalModels::RemoteOverride::~RemoteOverride() {
    g_remoteBase.clear();
}

QString LocalModels::modelsDir() {
    // Read on every call: a test (and a person) may move XDG_DATA_HOME.
    const QString base = QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation);
    return QDir::cleanPath(base + QStringLiteral("/candeia/models"));
}

QString LocalModels::pathOf(const LocalModel &model) {
    return modelsDir() + '/' + model.id + '/' + model.file;
}

QString LocalModels::markPathOf(const LocalModel &model) {
    return pathOf(model) + QStringLiteral(".verified");
}

QString LocalModels::markTextOf(const LocalModel &model) {
    return QStringLiteral("%1 %2\n").arg(model.sha256).arg(model.bytes);
}

bool LocalModels::isDownloaded(const LocalModel &model) {
    const QFileInfo file(pathOf(model));
    if (!file.isFile() || file.isSymLink() || file.size() != model.bytes)
        return false;
    QFile mark(markPathOf(model));
    if (!mark.open(QIODevice::ReadOnly))
        return false;
    return mark.read(256) == markTextOf(model).toUtf8();
}

QList<LocalModel> LocalModels::downloaded() {
    QList<LocalModel> ready;
    for (const LocalModel &model : all())
        if (isDownloaded(model))
            ready << model;
    return ready;
}
