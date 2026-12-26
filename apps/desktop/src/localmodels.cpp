#include "localmodels.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStandardPaths>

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
    return QStringLiteral("https://huggingface.co/%1/resolve/%2/%3").arg(repository, revision, file);
}

int LocalModel::requiredBuild() const {
    return qMax(minServerBuild, LocalModels::kMinServerBuild);
}

QList<LocalModel> LocalModels::all() {
    return catalog();
}

const LocalModel *LocalModels::find(const QString &id) {
    for (const LocalModel &model : catalog())
        if (model.id == id)
            return &model;
    return nullptr;
}

const LocalModel *LocalModels::findByName(const QString &name) {
    for (const LocalModel &model : catalog())
        if (model.name == name)
            return &model;
    return nullptr;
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
