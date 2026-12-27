#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QTemporaryDir>
#include <QtTest>

#include "llamafake.h"
#include "localmodels.h"

// The catalog of the models that run on this computer (ticket #530, ADR 0091): what it names, and what "already downloaded" means.
class LocalModelsTests : public QObject {
    Q_OBJECT

private slots:
    void init() {
        QVERIFY(m_dir.isValid());
        qputenv("XDG_DATA_HOME", m_dir.path().toUtf8());
    }
    void cleanup() { qunsetenv("XDG_DATA_HOME"); }

    void theCatalogIsInTheOrderTheScreensListThem() {
        QStringList ids;
        for (const LocalModel &model : LocalModels::all())
            ids << model.id;
        QCOMPARE(ids, (QStringList{
          "bonsai-2-9b", "bonsai-2-4b", "gemma-4-e4b", "qwen3-5-9b", "gpt-oss-20b",
          "gemma-3-4b", "gemma-4-e2b", "gemma-4-12b", "qwen3-5-2b", "qwen3-5-4b",
          "qwen3-8b", "qwen2-5-coder-7b", "qwen3-coder-30b", "deepseek-r1-8b", "deepseek-r1-14b",
          "llama-3-2-3b", "llama-3-1-8b", "mistral-7b", "mistral-nemo-12b", "mistral-small-3-2-24b",
          "phi-4-mini", "phi-4-14b", "granite-4-micro", "glm-4-7-flash",
        }));
    }

    void everyEntryHasWhatADownloadAndACheckNeed() {
        const QRegularExpression hex40("^[0-9a-f]{40}$");
        const QRegularExpression hex64("^[0-9a-f]{64}$");
        QSet<QString> seen;
        for (const LocalModel &model : LocalModels::all()) {
            QVERIFY2(!seen.contains(model.id), qPrintable(model.id));
            seen << model.id;
            QVERIFY(!model.name.isEmpty());
            QVERIFY(!model.company.isEmpty());
            QVERIFY(!model.companyId.isEmpty());
            QVERIFY(model.repository.contains('/'));
            // A download is of the commit the entry was read at, never of "main".
            QVERIFY2(hex40.match(model.revision).hasMatch(), qPrintable(model.id));
            QVERIFY2(hex64.match(model.sha256).hasMatch(), qPrintable(model.id));
            QVERIFY(model.file.endsWith(".gguf"));
            QVERIFY(model.bytes > 1000 * 1000);
            QVERIFY(!model.license.isEmpty());
            QVERIFY(model.contextTokens >= 2048);
            QVERIFY(model.requiredBuild() >= LocalModels::kMinServerBuild);
            QVERIFY(model.url().startsWith("https://huggingface.co/" + model.repository + "/resolve/" + model.revision + "/"));
            QVERIFY(model.url().endsWith(model.file));
            // The catalog never names another place to download from: only a test does, through `CatalogOverride`.
            QVERIFY2(model.urlBase.isEmpty(), qPrintable(model.id));
            // The file stays inside the app's folder: no separator, no way up.
            QVERIFY(!model.file.contains('/'));
            QVERIFY(!model.id.contains('/') && !model.id.contains(".."));
        }
    }

    void aTestCanPutItsOwnModelsInPlaceOfTheCatalogAndTheCatalogComesBack() {
        const int before = LocalModels::all().size();
        {
            LocalModel one;
            one.id = "small";
            one.name = "Small";
            one.file = "small.gguf";
            one.bytes = 10;
            one.urlBase = "http://127.0.0.1:1/small";
            LocalModels::CatalogOverride only({one});
            QCOMPARE(LocalModels::all().size(), 1);
            QVERIFY(LocalModels::find("small"));
            QVERIFY(!LocalModels::find("bonsai-2-9b"));
            QCOMPARE(LocalModels::findByName("Small")->id, QString("small"));
            QCOMPARE(one.url(), QString("http://127.0.0.1:1/small/small.gguf"));
        }
        QCOMPARE(LocalModels::all().size(), before);
        QVERIFY(LocalModels::find("bonsai-2-9b"));
        QVERIFY(!LocalModels::find("small"));
    }

    void theCatalogIsTheDataFileTheApiSharesNotACopyOfIt() {
        // The app embeds `packages/contracts/src/local-models.json` (ADR 0093): the same bytes the API reads, so the list the web
        // shows before any computer exists is the list this app downloads from.
        QFile file(QFINDTESTDATA("../../../packages/contracts/src/local-models.json"));
        QVERIFY2(file.open(QIODevice::ReadOnly), "the data file of the catalog");
        QFile embedded(":/local-models.json");
        QVERIFY(embedded.open(QIODevice::ReadOnly));
        QCOMPARE(embedded.readAll(), file.readAll());
        file.seek(0);
        const QJsonArray models = QJsonDocument::fromJson(file.readAll()).object().value("models").toArray();
        QCOMPARE(int(models.size()), int(LocalModels::shipped().size()));
        for (int i = 0; i < models.size(); ++i) {
            const QJsonObject row = models[i].toObject();
            const LocalModel &model = LocalModels::shipped()[i];
            QCOMPARE(model.id, row.value("id").toString());
            QCOMPARE(model.name, row.value("name").toString());
            QCOMPARE(model.bytes, row.value("bytes").toVariant().toLongLong());
            QCOMPARE(model.sha256, row.value("sha256").toString());
            QCOMPARE(model.revision, row.value("revision").toString());
        }
    }

    void theSecondBonsaiIsTheFourBillionOneOnTheSamePinnedRevisionRules() {
        const LocalModel *four = LocalModels::find("bonsai-2-4b");
        QVERIFY(four);
        QCOMPARE(four->name, QString("Bonsai 2 4B"));
        QCOMPARE(four->companyId, LocalModels::find("bonsai-2-9b")->companyId);
        QCOMPARE(four->company, LocalModels::find("bonsai-2-9b")->company);
        QCOMPARE(four->repository, QString("prism-ml/Ternary-Bonsai-2-4B-gguf"));
        QCOMPARE(four->revision, QString("50ebba61be85e5be07e8083db468ace0fc1bac43"));
        QCOMPARE(four->file, QString("Ternary-Bonsai-2-4B-Q2_0.gguf")); // the Q2_0 file: PQ2_0 and PTQ1_0 only run on the fork
        QCOMPARE(four->bytes, qint64(1212103520));
        QCOMPARE(four->sha256, QString("64a5183b44921bdb5ac4a6f5f92007821d6ebe5c66997d3c147fd214ab9433d4"));
        QCOMPARE(four->license, QString("Apache-2.0"));
        QCOMPARE(four->requiredBuild(), 11556);
        QCOMPARE(LocalModels::findByName("Bonsai 2 4B")->id, four->id);
    }

    void theBonsaiComesFirstAndTheOnlyOnesWithABuildOfTheirOwnAreTheBonsai() {
        const LocalModel *bonsai = LocalModels::find("bonsai-2-9b");
        QVERIFY(bonsai);
        QCOMPARE(bonsai->name, QString("Bonsai 2 9B"));
        QCOMPARE(bonsai->companyId, QString("prism-ml")); // the id the web's model picker draws the mark of
        QCOMPARE(bonsai->minServerBuild, 11556);
        for (const LocalModel &model : LocalModels::all())
            if (!model.id.startsWith("bonsai-"))
                QCOMPARE(model.minServerBuild, 0);
        QCOMPARE(LocalModels::findByName("Bonsai 2 9B")->id, bonsai->id);
        QVERIFY(!LocalModels::find("nao-existe"));
        QVERIFY(!LocalModels::find("../etc"));
    }

    void modelsLiveInTheAppsOwnFolderUnderTheDataHome() {
        QCOMPARE(LocalModels::modelsDir(), m_dir.path() + "/candeia/models");
        const LocalModel model = LocalModels::all().first();
        QCOMPARE(LocalModels::pathOf(model), m_dir.path() + "/candeia/models/" + model.id + "/" + model.file);
        QCOMPARE(LocalModels::markPathOf(model), LocalModels::pathOf(model) + ".verified");
    }

    void nothingIsDownloadedUntilTheFileIsWholeAndMarked() {
        const LocalModel model = LocalModels::all().first();
        QVERIFY(!LocalModels::isDownloaded(model));
        QVERIFY(LocalModels::downloaded().isEmpty());

        // The file alone, with the right size, is not enough: nobody checked it.
        QVERIFY(QDir().mkpath(QFileInfo(LocalModels::pathOf(model)).absolutePath()));
        QFile file(LocalModels::pathOf(model));
        QVERIFY(file.open(QIODevice::WriteOnly));
        QVERIFY(file.resize(model.bytes));
        file.close();
        QVERIFY(!LocalModels::isDownloaded(model));

        // Marked and whole: ready.
        QFile mark(LocalModels::markPathOf(model));
        QVERIFY(mark.open(QIODevice::WriteOnly));
        mark.write(LocalModels::markTextOf(model).toUtf8());
        mark.close();
        QVERIFY(LocalModels::isDownloaded(model));
        QCOMPARE(LocalModels::downloaded().size(), 1);
        QCOMPARE(LocalModels::downloaded().first().id, model.id);

        // A file that is not the catalog's size is a download in the middle, or another file.
        QVERIFY(file.open(QIODevice::ReadWrite));
        QVERIFY(file.resize(model.bytes - 1));
        file.close();
        QVERIFY(!LocalModels::isDownloaded(model));
    }

    void aMarkOfAnotherEntryDoesNotCount() {
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        QVERIFY(LocalModels::isDownloaded(model));
        QFile mark(LocalModels::markPathOf(model));
        QVERIFY(mark.open(QIODevice::WriteOnly | QIODevice::Truncate));
        mark.write("0000000000000000000000000000000000000000000000000000000000000000 1\n");
        mark.close();
        QVERIFY(!LocalModels::isDownloaded(model));
    }

    void aSymbolicLinkIsNotAModelOfTheApp() {
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        const QString real = m_dir.path() + "/elsewhere.gguf";
        QVERIFY(QFile::rename(LocalModels::pathOf(model), real));
        QVERIFY(QFile::link(real, LocalModels::pathOf(model)));
        QVERIFY(!LocalModels::isDownloaded(model));
    }

    void theOrderOfTheDownloadedOnesFollowsTheCatalog() {
        QVERIFY(placeModel(*LocalModels::find("gpt-oss-20b")));
        QVERIFY(placeModel(*LocalModels::find("gemma-4-e4b")));
        QStringList ids;
        for (const LocalModel &model : LocalModels::downloaded())
            ids << model.id;
        QCOMPARE(ids, (QStringList{"gemma-4-e4b", "gpt-oss-20b"}));
    }

private:
    QTemporaryDir m_dir;
};

QTEST_GUILESS_MAIN(LocalModelsTests)
#include "localmodels_tests.moc"
