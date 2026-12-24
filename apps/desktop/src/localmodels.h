#pragma once

#include <QList>
#include <QString>
#include <QStringList>

// The models this computer can run itself (spec #524, ticket #530, ADR 0091): THE one place that names them. The catalog is C++ on
// purpose: the TypeScript of the server never names a model (`test/arquitetura/modelo-fixo`), because a model that runs here is the
// app's business, not the server's. #531 downloads the files; this ticket only needs to know which ones are whole.
//
// Every value was read from the official page of the repository on Hugging Face (its API with `?blobs=true`: the commit, the size and
// the sha256 of the LFS file, the license of the card) and from the model card, on 2026-12-24. What could not be read there is not
// here: no model has a minimum build of its own except the one whose card says so.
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
// The context the app opens a model with unless the catalog says otherwise.
constexpr int kDefaultContext = 16384;

// In the order the screens list them: the Bonsai first.
QList<LocalModel> all();
// The catalog the app ships, whatever a test put in its place (`CatalogOverride`).
const QList<LocalModel> &shipped();
const LocalModel *find(const QString &id);
// By the name reported to the API, for a conversation read back from it.
const LocalModel *findByName(const QString &name);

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
// The folder is the app's own and holds nothing else.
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
