#include "localmodels.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QStandardPaths>

namespace {

// Read on 2026-12-24 from https://huggingface.co/api/models/<repository>?blobs=true (revision `sha`, `siblings[].size` and
// `siblings[].lfs.sha256`, the license of `cardData`), and from each model's card for what it says of llama.cpp. Not gated, all of
// them. Changing a row means reading it there again; #531 downloads exactly these revisions.
QList<LocalModel> build() {
    constexpr int ctx = LocalModels::kDefaultContext;
    return {
        // The card says "Q2_0 also runs on upstream llama.cpp b11556 or newer. Older builds lack that runtime and give wrong output
        // without any warning". It also lists PQ2_0 and PTQ1_0, which only the PrismML fork reads: NOT these.
        LocalModel{"bonsai-2-9b", "Bonsai 2 9B", "prism-ml", "PrismML", {}, "prism-ml/Ternary-Bonsai-2-9B-gguf",
                   "82265ccc78ddaac4700286a35e9badcc32376dd9", "Ternary-Bonsai-2-9B-Q2_0.gguf", 2556640128LL,
                   "1f884aa56aacd2bbbb2e4b7abaead2b1102b74a9c75a23fc33dab916813a384d", "Apache-2.0", 11556, ctx, {}},
        // Google's own repository (the QAT q4_0 file). The card names no llama.cpp build.
        LocalModel{"gemma-4-e4b", "Gemma 4 E4B", "google", "Google", {}, "google/gemma-4-E4B-it-qat-q4_0-gguf",
                   "4b4a2c1d584be7264f87aac328a1bc739ce81b6c", "gemma-4-E4B_q4_0-it.gguf", 5154941280LL,
                   "676c35070db6dbe52f93e9c864ee0fba4eddea94b9c875d9cb10daff453fbaee", "Apache-2.0", 0, ctx, {}},
        // Qwen publishes no GGUF of the 9B in its own account: the file is Unsloth's quantization (Q4_K_M) of Qwen's model.
        LocalModel{"qwen3-5-9b", "Qwen3.5-9B", "qwen", "Qwen", "Unsloth", "unsloth/Qwen3.5-9B-GGUF",
                   "3885219b6810b007914f3a7950a8d1b469d598a5", "Qwen3.5-9B-Q4_K_M.gguf", 5680522464LL,
                   "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8", "Apache-2.0", 0, ctx, {}},
        // The llama.cpp team's own conversion of OpenAI's model (MXFP4, the format it was released in).
        LocalModel{"gpt-oss-20b", "gpt-oss-20b", "openai", "OpenAI", "ggml-org", "ggml-org/gpt-oss-20b-GGUF",
                   "41e8a94d15d62070b36cf4553a0250717ecf46b8", "gpt-oss-20b-MXFP4.gguf", 12109566624LL,
                   "27cd6c432c7672cb812a92f611cf3ba7bbc35928262bb1e1253ff4ee6ae35901", "Apache-2.0", 0, ctx, {}},
    };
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
