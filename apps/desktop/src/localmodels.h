#pragma once

#include <QList>
#include <QString>
#include <QStringList>
#include <optional>

struct MachineModelSpec;

// The models this computer can run itself (spec #524, ticket #530, ADR 0091 and 0093, ADR 0100). The catalog is a DATA file shared with the API,
// `packages/contracts/src/local-models.json` (embedded in the app by CMake; ADR 0093): the TypeScript of the server never names a
// model in code (`test/arquitetura/modelo-fixo`), it only hands the web the list in that file.
//
// Every value was read from the official page of the repository on Hugging Face (its API with `?blobs=true`: the commit, the size and
// the sha256 of the LFS file, the license of the card) and from the model card. What could not be read there is not
// in the file: no model has a minimum build of its own except the one whose card says so.
//
// Besides the catalog there are the models the person found in the Ollama library (or another file the API vouches for) and asked for
// from the web: they are not in the catalog, so the app REMEMBERS each one in its own folder (`<id>/model.json`) and lists it, reports
// it, runs it and deletes it like any other (`LocalModels::remember`). Everything the web says about one is checked again here, before it
// can become a path or a link, and the link is always built by the app (`LocalModel::url`), never received.
struct LocalModel {
    // Stable, lower case: the folder of the file and what the app remembers. NOT what is reported (that is `name`).
    QString id;
    // What the screens show and what the report carries as `model` ("Bonsai 2 9B").
    QString name;
    // Who made the model ("prism-ml": the id the web's model picker uses for the company, so its logo is the same one) and its name.
    QString companyId;
    QString company;
    // Who published this file on Hugging Face, when it is not the company that made the model.
    QString publisher;
    // `owner/name` of the repository on Hugging Face and the commit the file was read at (the whole hash: a download is of THAT
    // revision, never of "main").
    QString repository;
    QString revision;
    QString file;
    // The size and the sha256 of the file, as Hugging Face's LFS metadata says.
    qint64 bytes = 0;
    QString sha256;
    // SPDX id of the license of the card.
    QString license;
    // The oldest llama.cpp build whose card for THIS model says it serves it correctly, 0 when the card says nothing (then only the
    // app-wide floor, `LocalModels::kMinServerBuild`, applies).
    int minServerBuild = 0;
    // The context the app opens it with (`-c`): the app's choice, never the most the model can do (that would exhaust the memory).
    int contextTokens = 0;
    // Where the file is downloaded from INSTEAD of Hugging Face: "" in the catalog, always. Only a test sets it (a fake file server
    // on 127.0.0.1, with `CatalogOverride`); the download itself still refuses a link that is not https unless its policy says so.
    QString urlBase;

    // A model of the Ollama library: its name ("qwen3", "owner/name") and version. Then `repository` is empty and the file, saved as
    // `model.gguf`, is the blob of the registry with this `sha256`.
    QString ollamaName;
    QString ollamaTag;
    // Not in the catalog: kept in `<id>/model.json` and gone from the list when deleted.
    bool remembered = false;

    // Where the file is downloaded from.
    QString url() const;
    // The oldest build that may serve it.
    int requiredBuild() const;
    // The name of the repository's owner ("prism-ml").
    QString owner() const { return repository.section('/', 0, 0); }
};

namespace LocalModels {

// The oldest llama.cpp build the app uses for any model: the one the newest card of the catalog asks for (Bonsai 2's, b11556, whose
// older builds "give wrong output without any warning").
constexpr int kMinServerBuild = 11556;
// The context the app opens a model with: the instructions and the tools of the server's agent take about 12 thousand tokens of it
// (`LOCAL_MODEL_CONTEXT_TOKENS`, ADR 0107), and `ModelFit::needed` counts with it (`MODEL_MEMORY_OVERHEAD_BYTES`).
constexpr int kDefaultContext = 32768;
// The most models the app knows (the catalog and the remembered ones): what a report of this computer may carry.
constexpr int kMaxModels = 100;

// In the order the screens list them: the catalog (the Bonsai first), then the remembered ones as they were asked for.
QList<LocalModel> all();
// The catalog the app ships, whatever a test put in its place (`CatalogOverride`).
const QList<LocalModel> &shipped();
const LocalModel *find(const QString &id);
// By the name reported to the API, for a conversation read back from it.
const LocalModel *findByName(const QString &name);

// Is `id` one of the catalog? (A model of the catalog always comes from it, whatever a request says.)
bool inCatalog(const QString &id);

// A model that is not in the catalog, from what the web said of it, or nothing when ANY part is not what the API's schema allows: the
// id (that must be `requestedId`), the names, the size, the sha256, and a Hugging Face repository, revision and file or an Ollama name
// and version. Never guesses a missing part. The file is `model.gguf` for Ollama and the one named for Hugging Face.
std::optional<LocalModel> fromSpec(const QString &requestedId, const MachineModelSpec &spec);
// The inverse, for what is kept on disk.
MachineModelSpec specOf(const LocalModel &model);
// Remembers (and keeps in `<id>/model.json`, private) a model that is not in the catalog. Another spec for the same id replaces the
// one kept (whoever replaces it first deletes the old file). Null: the spec is not valid, the id is a catalog one, the list is full or
// the folder could not be written.
const LocalModel *remember(const QString &requestedId, const MachineModelSpec &spec);
// The remembered model of this id, or null.
const LocalModel *remembered(const QString &id);
// Forgets it, and deletes its `model.json` (the folder is the caller's). False when it was not remembered.
bool forget(const QString &id);
// Reads the remembered models from the disk again (`<modelsDir>/*/model.json`): one that is damaged, tampered with or whose folder is not
// its id is skipped. Done when a `ModelLibrary` is made, which is what a restart is.
void reloadRemembered();

// Tests only: for as long as it lives, a model that is not in the catalog is downloaded from `<base>/<id>/model.gguf` (a fake file
// server on 127.0.0.1) and not from its real address. Nothing in the app makes one.
class RemoteOverride {
public:
    explicit RemoteOverride(const QString &base);
    ~RemoteOverride();
    RemoteOverride(const RemoteOverride &) = delete;
    RemoteOverride &operator=(const RemoteOverride &) = delete;
};

// Tests only: for as long as it lives, `all()`, `find()`, `findByName()` and `downloaded()` answer from this list and not from the
// catalog (small files, a fake file server). Nothing in the app makes one, and it cannot be set from outside the process.
class CatalogOverride {
public:
    explicit CatalogOverride(const QList<LocalModel> &models);
    ~CatalogOverride();
    CatalogOverride(const CatalogOverride &) = delete;
    CatalogOverride &operator=(const CatalogOverride &) = delete;
};

// `$XDG_DATA_HOME/candeia/models` (else `~/.local/share/candeia/models`): where the app keeps the models, one folder per model.
// The folder is the app's own and holds nothing else (for a remembered model, beside its file, its `model.json`).
QString modelsDir();
// The file of the model and the mark that says it was checked.
QString pathOf(const LocalModel &model);
QString markPathOf(const LocalModel &model);
// The mark is a text file, `<file>.verified`, whose only line is `<sha256> <bytes>` of the catalog entry the file was checked against
// (#531 writes it after comparing the sha256 of the downloaded file with the catalog's: a mark from an older entry no longer
// matches). Never a hash of 5 GB on every start: a model is ready when the file has the catalog's size and the mark agrees.
QString markTextOf(const LocalModel &model);
bool isDownloaded(const LocalModel &model);
// The models that are ready, in the order of `all()`.
QList<LocalModel> downloaded();

} // namespace LocalModels
