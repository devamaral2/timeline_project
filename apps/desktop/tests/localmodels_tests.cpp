#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QTemporaryDir>
#include <QtTest>
#include <sys/stat.h>

#include "domain.h"
#include "llamafake.h"
#include "localmodels.h"

// The catalog of the models that run on this computer (ticket #530, ADR 0091): what it names, and what "already downloaded" means.
class LocalModelsTests : public QObject {
    Q_OBJECT

private slots:
    void init() {
        QVERIFY(m_dir.isValid());
        qputenv("XDG_DATA_HOME", m_dir.path().toUtf8());
        QDir(LocalModels::modelsDir()).removeRecursively(); // what the test before kept
        LocalModels::reloadRemembered();
    }
    void cleanup() {
        QDir(LocalModels::modelsDir()).removeRecursively();
        LocalModels::reloadRemembered();
        qunsetenv("XDG_DATA_HOME");
    }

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

    // ---- The models that are not in the catalog (ADR 0100) ----

    void theLinkOfAnOllamaModelIsBuiltFromCheckedPartsAndOnlyOnTheRegistry() {
        const std::optional<LocalModel> library = LocalModels::fromSpec("ollama~qwen3~8b", ollamaSpec());
        QVERIFY(library.has_value());
        QCOMPARE(library->url(), "https://registry.ollama.ai/v2/library/qwen3/blobs/sha256:" + QString(64, 'a'));
        QCOMPARE(library->file, QString("model.gguf"));
        QVERIFY(library->remembered);
        QVERIFY(library->repository.isEmpty());
        QCOMPARE(library->contextTokens, LocalModels::kDefaultContext);
        QVERIFY(library->requiredBuild() == LocalModels::kMinServerBuild); // no build of its own is known: the app's floor
        // A name with an owner is under it.
        MachineModelSpec owned = ollamaSpec("someone/qwen3-tuned", "q8_0");
        owned.id = "ollama~someone~qwen3-tuned~q8_0";
        owned.name = "qwen3-tuned q8_0";
        const std::optional<LocalModel> other = LocalModels::fromSpec(owned.id, owned);
        QVERIFY(other.has_value());
        QCOMPARE(other->url(), "https://registry.ollama.ai/v2/someone/qwen3-tuned/blobs/sha256:" + QString(64, 'a'));
        // Hugging Face as for the catalog: the commit, never "main".
        const std::optional<LocalModel> hugging = LocalModels::fromSpec("qwen-3-4b", huggingSpec());
        QVERIFY(hugging.has_value());
        QCOMPARE(hugging->url(), QString("https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/") + QString(40, 'b') + "/Qwen3-4B-Q4_K_M.gguf");
        QCOMPARE(hugging->file, QString("Qwen3-4B-Q4_K_M.gguf"));
    }

    void aSpecWithAnyPartThatIsNotWhatTheApiAllowsIsNotAModel_data() {
        QTest::addColumn<QString>("part");
        QTest::addColumn<QString>("value");
        const auto row = [](const char *part, const QString &value) { QTest::newRow(qPrintable(QString(part) + ": " + value.left(24))) << QString(part) << value; };
        row("id", "../x");
        row("id", "ollama/qwen3");
        row("id", "Ollama~qwen3~8b");
        row("id", "ollama~qwen3~8b\n");
        row("id", "~ollama");
        row("id", QString("a").repeated(121));
        row("id", "other-id"); // the request says another one
        row("companyId", "../ollama");
        row("name", "");
        row("name", " qwen3");
        row("name", "qwen3\n");
        row("name", QString("q").repeated(41));
        row("name", "<b>x</b>");
        row("company", "Ollama/");
        row("bytes", "0");
        row("bytes", "-5");
        row("bytes", QString::number((qint64(1) << 40) + 1));
        row("sha256", QString(63, 'a'));
        row("sha256", QString(65, 'a'));
        row("sha256", QString(64, 'A'));
        row("sha256", QString(63, 'a') + "\n");
        row("sha256", QString(63, 'a') + "g");
        row("kind", "gopher");
        row("kind", "");
        row("name_ollama", "../../etc");
        row("name_ollama", "..");
        row("name_ollama", "a/b/c");
        row("name_ollama", "a/../b");
        row("name_ollama", "/qwen3");
        row("name_ollama", "qwen3/");
        row("name_ollama", "qwen3\n");
        row("name_ollama", "q w");
        row("name_ollama", "qwen3?x=1");
        row("name_ollama", "user@host/x");
        row("name_ollama", QString("a").repeated(65));
        row("tag", "../x");
        row("tag", "8b/../../x");
        row("tag", "");
        row("tag", ".hidden");
        row("tag", "8b\n");
        row("tag", QString("a").repeated(65));
    }

    void aSpecWithAnyPartThatIsNotWhatTheApiAllowsIsNotAModel() {
        QFETCH(QString, part);
        QFETCH(QString, value);
        MachineModelSpec spec = ollamaSpec();
        QString requested = spec.id;
        if (part == "id")
            spec.id = value;
        else if (part == "companyId")
            spec.companyId = value;
        else if (part == "name")
            spec.name = value;
        else if (part == "company")
            spec.company = value;
        else if (part == "bytes")
            spec.bytes = value.toLongLong();
        else if (part == "sha256")
            spec.sha256 = value;
        else if (part == "kind")
            spec.kind = value;
        else if (part == "name_ollama")
            spec.ollamaName = value;
        else if (part == "tag")
            spec.ollamaTag = value;
        if (part == "id" && value == "other-id")
            requested = "ollama~qwen3~8b"; // the id of the spec and the one of the request differ
        QVERIFY(!LocalModels::fromSpec(requested, spec).has_value());
        // Nothing of it is kept: not a folder, not a file, not a name in the list.
        QVERIFY(!LocalModels::remember(requested, spec));
        QVERIFY(!LocalModels::find(spec.id));
        QVERIFY(QDir(LocalModels::modelsDir()).entryList(QDir::NoDotAndDotDot | QDir::AllEntries).isEmpty());
    }

    void aHuggingFaceSpecIsCheckedPartByPartToo_data() {
        QTest::addColumn<QString>("part");
        QTest::addColumn<QString>("value");
        QTest::newRow("repository up") << "repository" << "../x/y";
        QTest::newRow("repository three") << "repository" << "a/b/c";
        QTest::newRow("repository one") << "repository" << "abc";
        QTest::newRow("repository end") << "repository" << "a/b\n";
        QTest::newRow("revision main") << "revision" << "main";
        QTest::newRow("revision short") << "revision" << QString(39, 'b');
        QTest::newRow("revision upper") << "revision" << QString(40, 'B');
        QTest::newRow("file path") << "file" << "../m.gguf";
        QTest::newRow("file folder") << "file" << "x/m.gguf";
        QTest::newRow("file other kind") << "file" << "m.bin";
        QTest::newRow("file dot") << "file" << ".gguf";
        QTest::newRow("file end") << "file" << "m.gguf\n";
        QTest::newRow("file long") << "file" << QString("a").repeated(200) + ".gguf";
    }

    void aHuggingFaceSpecIsCheckedPartByPartToo() {
        QFETCH(QString, part);
        QFETCH(QString, value);
        MachineModelSpec spec = huggingSpec();
        (part == "repository" ? spec.repository : part == "revision" ? spec.revision : spec.file) = value;
        QVERIFY(!LocalModels::fromSpec(spec.id, spec).has_value());
        QVERIFY(!LocalModels::remember(spec.id, spec));
    }

    void aModelOutsideTheCatalogIsRememberedPrivatelyAndComesBackAfterARestart() {
        QVERIFY(!LocalModels::find("ollama~qwen3~8b"));
        const LocalModel *kept = LocalModels::remember("ollama~qwen3~8b", ollamaSpec());
        QVERIFY(kept);
        QCOMPARE(LocalModels::find("ollama~qwen3~8b"), kept);
        QCOMPARE(LocalModels::findByName("qwen3 8b"), kept);
        QCOMPARE(LocalModels::all().last().id, QString("ollama~qwen3~8b"));
        QCOMPARE(LocalModels::all().size(), LocalModels::shipped().size() + 1);
        // The file of the model is under the app's folder, by the id.
        QCOMPARE(LocalModels::pathOf(*kept), LocalModels::modelsDir() + "/ollama~qwen3~8b/model.gguf");
        // Only the owner reads what the app keeps of it.
        const QString folder = LocalModels::modelsDir() + "/ollama~qwen3~8b";
        struct stat st;
        QVERIFY(::stat(folder.toLocal8Bit().constData(), &st) == 0);
        QCOMPARE(int(st.st_mode & 0777), 0700);
        QVERIFY(::stat((folder + "/model.json").toLocal8Bit().constData(), &st) == 0);
        QCOMPARE(int(st.st_mode & 0777), 0600);
        // The file says the spec and no address.
        QFile json(folder + "/model.json");
        QVERIFY(json.open(QIODevice::ReadOnly));
        const QJsonObject kept2 = QJsonDocument::fromJson(json.readAll()).object();
        QCOMPARE(kept2.value("model").toObject(), ollamaSpec().toJson());
        QVERIFY(!QString::fromUtf8(QJsonDocument(kept2).toJson()).contains("http"));

        // A start reads it again.
        LocalModels::reloadRemembered();
        const LocalModel *again = LocalModels::find("ollama~qwen3~8b");
        QVERIFY(again);
        QCOMPARE(again->sha256, QString(64, 'a'));
        QCOMPARE(again->bytes, qint64(5225376192));
        QCOMPARE(again->url(), kept->url());
        QVERIFY(again->remembered);

        // The same id with another file replaces it, and the list still has it once.
        MachineModelSpec moved = ollamaSpec();
        moved.sha256 = QString(64, 'c');
        QVERIFY(LocalModels::remember("ollama~qwen3~8b", moved));
        QCOMPARE(LocalModels::all().size(), LocalModels::shipped().size() + 1);
        QCOMPARE(LocalModels::find("ollama~qwen3~8b")->sha256, QString(64, 'c'));

        QVERIFY(LocalModels::forget("ollama~qwen3~8b"));
        QVERIFY(!LocalModels::find("ollama~qwen3~8b"));
        QVERIFY(!QFileInfo::exists(folder + "/model.json"));
        QVERIFY(!LocalModels::forget("ollama~qwen3~8b"));
        LocalModels::reloadRemembered();
        QVERIFY(!LocalModels::find("ollama~qwen3~8b"));
    }

    void aModelOfTheCatalogIsNeverReplacedByWhatARequestSays() {
        MachineModelSpec spec = huggingSpec();
        spec.id = "gemma-4-e4b";
        QVERIFY(LocalModels::inCatalog("gemma-4-e4b"));
        QVERIFY(!LocalModels::remember("gemma-4-e4b", spec));
        QVERIFY(!LocalModels::find("gemma-4-e4b")->remembered);
        QVERIFY(!QFileInfo::exists(LocalModels::modelsDir() + "/gemma-4-e4b/model.json"));
        // A file of that name left in its folder is not a second model either.
        const QString folder = LocalModels::modelsDir() + "/gemma-4-e4b";
        QVERIFY(QDir().mkpath(folder));
        QFile json(folder + "/model.json");
        QVERIFY(json.open(QIODevice::WriteOnly));
        json.write(QJsonDocument(QJsonObject{{"version", 1}, {"model", spec.toJson()}}).toJson());
        json.close();
        LocalModels::reloadRemembered();
        QCOMPARE(LocalModels::all().size(), LocalModels::shipped().size());
        QCOMPARE(LocalModels::find("gemma-4-e4b")->repository, LocalModels::shipped().at(2).repository);
    }

    void whatIsDamagedOrTamperedWithInTheKeptFilesIsSkippedAndNothingLeavesTheFolder() {
        const QString models = LocalModels::modelsDir();
        const auto place = [&](const QString &folder, const QByteArray &contents) {
            QVERIFY(QDir().mkpath(models + "/" + folder));
            QFile file(models + "/" + folder + "/model.json");
            QVERIFY(file.open(QIODevice::WriteOnly));
            file.write(contents);
        };
        const auto good = [](const MachineModelSpec &spec) { return QJsonDocument(QJsonObject{{"version", 1}, {"model", spec.toJson()}}).toJson(); };
        // One good one among the bad ones.
        place("ollama~qwen3~8b", good(ollamaSpec()));
        place("ollama~empty", "");
        place("ollama~broken", "{\"version\":1,\"model\":{");
        place("ollama~array", "[1,2,3]");
        place("ollama~oldversion", QJsonDocument(QJsonObject{{"version", 2}, {"model", ollamaSpec().toJson()}}).toJson());
        place("ollama~notanobject", "{\"version\":1,\"model\":\"x\"}");
        // Says another id than its folder (a file copied from elsewhere).
        MachineModelSpec other = ollamaSpec("llama3", "8b");
        other.id = "ollama~llama3~8b";
        place("ollama~elsewhere", good(other));
        // Says it is a model of another size class in a way the schema does not allow.
        MachineModelSpec tampered = ollamaSpec("tampered", "1b");
        tampered.id = "ollama~tampered~1b";
        tampered.ollamaName = "../../../../etc/cron.d/x";
        place("ollama~tampered~1b", good(tampered));
        MachineModelSpec badName = ollamaSpec("badname", "1b");
        badName.id = "ollama~badname~1b";
        badName.name = "x\ny";
        place("ollama~badname~1b", good(badName));
        MachineModelSpec badHash = ollamaSpec("badhash", "1b");
        badHash.id = "ollama~badhash~1b";
        badHash.sha256 = "not a hash";
        place("ollama~badhash~1b", good(badHash));
        // A file that is far too big to be a spec.
        place("ollama~huge", QByteArray(1024 * 1024, ' '));
        // Folders that are no id at all.
        place("Has Space", good(ollamaSpec()));
        place("UPPER", good(ollamaSpec()));
        // A link in place of the file, or of the folder, is not followed.
        QVERIFY(QDir().mkpath(models + "/ollama~linkedfile"));
        QVERIFY(QFile::link(models + "/ollama~qwen3~8b/model.json", models + "/ollama~linkedfile/model.json"));
        QTemporaryDir outside;
        QVERIFY(outside.isValid());
        QFile planted(outside.filePath("model.json"));
        QVERIFY(planted.open(QIODevice::WriteOnly));
        MachineModelSpec planting = ollamaSpec("planted", "1b");
        planting.id = "ollama~planted~1b";
        planted.write(good(planting));
        planted.close();
        QVERIFY(QFile::link(outside.path(), models + "/ollama~planted~1b"));

        LocalModels::reloadRemembered();
        QStringList ids;
        for (const LocalModel &model : LocalModels::all())
            if (model.remembered)
                ids << model.id;
        QCOMPARE(ids, QStringList{"ollama~qwen3~8b"});
        // Writing over a link is refused as well: what a person linked there is theirs.
        QVERIFY(!LocalModels::remember(planting.id, planting));
        QVERIFY(!LocalModels::remember("ollama~linkedfile", [&] {
            MachineModelSpec spec = ollamaSpec("linkedfile", "x");
            spec.id = "ollama~linkedfile";
            return spec;
        }()));
        QCOMPARE(QFile(outside.filePath("model.json")).size(), good(planting).size());
    }

    void atMostAHundredModelsAreKnownAndTheFullListRefusesAnotherOne() {
        const int room = LocalModels::kMaxModels - int(LocalModels::all().size());
        QVERIFY(room > 0);
        for (int i = 0; i < room; ++i) {
            MachineModelSpec spec = ollamaSpec("m" + QString::number(i), "1b");
            spec.id = "ollama~m" + QString::number(i) + "~1b";
            QVERIFY(LocalModels::remember(spec.id, spec));
        }
        QCOMPARE(LocalModels::all().size(), qsizetype(LocalModels::kMaxModels));
        MachineModelSpec more = ollamaSpec("more", "1b");
        more.id = "ollama~more~1b";
        QVERIFY(!LocalModels::remember(more.id, more));
        // One that is already there can still be replaced.
        MachineModelSpec again = ollamaSpec("m0", "1b");
        again.id = "ollama~m0~1b";
        again.sha256 = QString(64, 'd');
        QVERIFY(LocalModels::remember(again.id, again));
        LocalModels::reloadRemembered();
        QCOMPARE(LocalModels::all().size(), qsizetype(LocalModels::kMaxModels));
    }

private:
    static MachineModelSpec ollamaSpec(const QString &name = "qwen3", const QString &tag = "8b") {
        MachineModelSpec spec;
        spec.id = "ollama~" + name + "~" + tag;
        spec.name = name + " " + tag;
        spec.company = "Ollama";
        spec.companyId = "ollama";
        spec.bytes = 5225376192;
        spec.sha256 = QString(64, 'a');
        spec.kind = "ollama";
        spec.ollamaName = name;
        spec.ollamaTag = tag;
        return spec;
    }
    static MachineModelSpec huggingSpec() {
        MachineModelSpec spec;
        spec.id = "qwen-3-4b";
        spec.name = "Qwen 3 4B";
        spec.company = "Alibaba";
        spec.companyId = "alibaba";
        spec.bytes = 2500000000;
        spec.sha256 = QString(64, 'e');
        spec.kind = "huggingface";
        spec.repository = "Qwen/Qwen3-4B-GGUF";
        spec.revision = QString(40, 'b');
        spec.file = "Qwen3-4B-Q4_K_M.gguf";
        return spec;
    }

    QTemporaryDir m_dir;
};

QTEST_GUILESS_MAIN(LocalModelsTests)
#include "localmodels_tests.moc"
