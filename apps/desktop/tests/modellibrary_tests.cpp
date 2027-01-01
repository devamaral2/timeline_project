#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QProcess>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>
#include <memory>

#include "fileserverfake.h"
#include "llamafake.h"
#include "fakeapiclient.h"
#include "llamahost.h"
#include "localmodels.h"
#include "machinemodels.h"
#include "machinereporter.h"
#include "session.h"
#include "sessionstore.h"
#include "modellibrary.h"
#include "tarbuilder.h"

using namespace tarbuilder;

namespace {

QString hashOf(const QByteArray &body) {
    return QString::fromLatin1(QCryptographicHash::hash(body, QCryptographicHash::Sha256).toHex());
}

// A body of `size` bytes that is not the same all through (a wrong or a shifted piece would be seen).
QByteArray bodyOf(int size, char seed) {
    QByteArray body(size, seed);
    for (int i = 0; i < size; ++i)
        body[i] = char(seed + (i * 7) % 61 + (i / 4096));
    return body;
}

bool write(const QString &path, const QByteArray &contents) {
    QDir().mkpath(QFileInfo(path).absolutePath());
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write(contents) == contents.size();
}

// Found once, before a test empties the path.
QString &gzipPath() {
    static QString path = QStandardPaths::findExecutable("gzip");
    return path;
}

QByteArray gzipOf(const QByteArray &tar, const QString &scratch) {
    const QString plain = scratch + "/in.tar";
    if (!write(plain, tar))
        return {};
    QProcess gzip;
    gzip.start(gzipPath(), {"-6", "-f", plain});
    if (!gzip.waitForFinished(30000) || gzip.exitCode() != 0)
        return {};
    QFile file(plain + ".gz");
    return file.open(QIODevice::ReadOnly) ? file.readAll() : QByteArray();
}

// The environment a test changes on its own process: given back as it was.
struct Env {
    QHash<QString, QByteArray> before;
    QSet<QString> unset;
    void set(const QString &name, const QString &value) {
        remember(name);
        qputenv(name.toUtf8().constData(), value.toUtf8());
    }
    void remove(const QString &name) {
        remember(name);
        qunsetenv(name.toUtf8().constData());
    }
    void remember(const QString &name) {
        if (before.contains(name) || unset.contains(name))
            return;
        if (qEnvironmentVariableIsSet(name.toUtf8().constData()))
            before[name] = qgetenv(name.toUtf8().constData());
        else
            unset << name;
    }
    ~Env() {
        for (auto it = before.cbegin(); it != before.cend(); ++it)
            qputenv(it.key().toUtf8().constData(), it.value());
        for (const QString &name : std::as_const(unset))
            qunsetenv(name.toUtf8().constData());
    }
};

} // namespace

// The models screen's object (ticket #531): what it says of each model, and what downloading, stopping, setting the program up and
// deleting do, over a fake file server on 127.0.0.1, small files in place of the models and a fake `llama-server`. Nothing here goes
// to the internet or starts a real model.
class ModelLibraryTests : public QObject {
    Q_OBJECT

private:
    QTemporaryDir m_dir;
    FakeFileServer m_server;
    std::unique_ptr<LocalModels::CatalogOverride> m_catalog;
    std::unique_ptr<LocalModels::RemoteOverride> m_remote;
    QByteArray m_bodyA, m_bodyB, m_bodyWrong;
    std::unique_ptr<Env> m_env = std::make_unique<Env>();
    QString m_gzip;

    // What a test has: its own data folder, a host with a program that serves, a library over them.
    struct Rig {
        std::unique_ptr<LlamaHost> host;
        std::unique_ptr<ModelLibrary> library;
    };

    // A model that is not in the catalog as the web describes it: one of the Ollama library, whose file is `body`. A test serves it at
    // `/<id>/model.gguf` (the `RemoteOverride` puts the fake server where the registry would be).
    static MachineModelSpec outsideSpec(const QString &id, const QByteArray &body) {
        MachineModelSpec spec;
        spec.id = id;
        spec.name = "Outside " + id.section('~', 1, 1);
        spec.company = "Ollama";
        spec.companyId = "ollama";
        spec.bytes = body.size();
        spec.sha256 = hashOf(body);
        spec.kind = "ollama";
        spec.ollamaName = id.section('~', 1, 1);
        spec.ollamaTag = id.section('~', 2, 2);
        return spec;
    }
    static QString outsideFolder(const QString &data, const QString &id) { return data + "/candeia/models/" + id; }

    static LocalModel tiny(const QString &id, const QByteArray &body, const QString &base) {
        LocalModel model;
        model.id = id;
        model.name = "Tiny " + id;
        model.companyId = "acme";
        model.company = "Acme";
        model.repository = "acme/" + id;
        model.revision = QString(40, 'a');
        model.file = id + ".gguf";
        model.bytes = body.size();
        model.sha256 = hashOf(body);
        model.license = "MIT";
        model.contextTokens = 1024;
        model.urlBase = base + "/" + id;
        return model;
    }
    QString dataDir() const { return m_dir.filePath("data"); }
    static Memory roomy() {
        Memory memory;
        memory.ramTotal = 64LL << 30;
        memory.ramAvailable = 48LL << 30;
        return memory;
    }
    ModelLibrary::Options options() const {
        ModelLibrary::Options options;
        options.policy.allowLoopbackHttp = true;
        options.policy.reserveBytes = 0;
        options.policy.retryDelayMs = 20;
        options.policy.progressMs = 0;
        options.policy.freeSpace = [](const QString &) { return qint64(1) << 40; };
        options.memory = [] { return roomy(); };
        options.install.folder = m_dir.filePath("llama");
        options.install.arch = "x86_64";
        options.install.gpu = 0;
        options.install.vulkan = 0;
        options.install.policy = options.policy;
        return options;
    }
    // The program of this computer: a fake `llama-server` the host finds by the variable.
    void programOnTheComputer() {
        QDir().mkpath(m_dir.filePath("bin"));
        const QString script = m_dir.filePath("script.json");
        QVERIFY(writeLlamaScript(script, QJsonObject{{"version", 13368}}));
        const QString bin = fakeLlamaWith(m_dir.filePath("bin"), {{"FAKE_LLAMA_LOG", m_dir.filePath("llama.log")}, {"FAKE_LLAMA_SCRIPT", script}});
        QVERIFY(!bin.isEmpty());
        m_env->set("CANDEIA_LLAMA_SERVER", bin);
    }
    // No program anywhere: not in the variable, nothing on the path, none set up by the app.
    void noProgram() {
        QDir().mkpath(m_dir.filePath("empty"));
        m_env->remove("CANDEIA_LLAMA_SERVER");
        m_env->set("PATH", m_dir.filePath("empty"));
    }
    // The official package, small: a program that says its build and its libraries. Served at /pkg.tar.gz.
    LlamaPackage servePackage(const QString &sha = {}) {
        const QByteArray script = "#!/bin/sh\necho 'version: 1.2.0-dev (build 99999, commit fake)' >&2\n";
        QDir().mkpath(m_dir.filePath("scratch"));
        const QByteArray archive = gzipOf(tarOf({{"llama-b99999/", '5', {}, {}, 0755},
                                                 {"llama-b99999/llama-server", '0', script, {}, 0755},
                                                 {"llama-b99999/libllama.so", '0', QByteArray(3000, 'l'), {}, 0755}}),
                                          m_dir.filePath("scratch"));
        m_server.serve("/pkg.tar.gz", archive);
        return LlamaPackage{"b99999", 99999, "cpu", "pkg.tar.gz", archive.size(), sha.isEmpty() ? hashOf(archive) : sha};
    }
    ModelLibrary::Options withPackage(const LlamaPackage &package) const {
        ModelLibrary::Options opts = options();
        opts.install.packages = {package};
        const QString base = m_server.base();
        opts.install.urlOf = [base](const LlamaPackage &pkg) { return QUrl(base + "/" + pkg.file); };
        return opts;
    }
    Rig rig(const ModelLibrary::Options &opts) {
        Rig made;
        made.host = std::make_unique<LlamaHost>();
        made.library = std::make_unique<ModelLibrary>(made.host.get(), opts);
        return made;
    }
    // The program of the computer and a library; waits until the program was looked at.
    Rig readyRig(ModelLibrary::Options opts = {}) {
        programOnTheComputer();
        Rig made = rig(opts.policy.freeSpace ? opts : options());
        const bool seen = QTest::qWaitFor([&] { return made.library->program().value("state") == "ready"; }, 15000);
        if (!seen)
            qWarning("the program was not seen");
        return made;
    }
    // The report of this computer over a fake API: what the web would read, and what it asks.
    struct Far {
        FakeApiClient api{"https://fake.invalid"};
        MemorySessionStore store;
        QSettings settings;
        Session session{&api, &store, &settings, "https://fake.invalid"};
        MachineModels models;
        MachineReporter reporter;
        Far(ModelLibrary *library, const QString &file, const QString &user = "01USER")
            : settings(file, QSettings::IniFormat), models(library), reporter(&api, &session, &settings, {"pc", "someone", "0.1.0"}, {}) {
            api.setAccount({user, "me@x.io", "Me"}, "right");
            reporter.setModels(&models);
            reporter.setHeartbeatInterval(60);
            reporter.setSoonInterval(10);
        }
        void signIn() { session.login("me@x.io", "right"); }
        MachineReport last() const { return api.machineReports().isEmpty() ? MachineReport() : api.machineReports().last().report; }
        MachineModelReport model(const QString &id) const {
            for (const MachineModelReport &model : last().models)
                if (model.id == id)
                    return model;
            return {};
        }
    };
    static QVariantMap row(const Rig &r, const QString &id) { return r.library->modelOf(id); }
    static bool waitState(const Rig &r, const QString &id, const QString &state, int ms = 20000) {
        return QTest::qWaitFor([&] { return row(r, id).value("state").toString() == state; }, ms);
    }
    QStringList modelRequests() const {
        QStringList paths;
        for (const FakeFileServer::Request &request : m_server.requests())
            if (request.path.startsWith("/tiny-"))
                paths << request.path;
        return paths;
    }

private slots:
    void initTestCase() {
        QVERIFY(m_dir.isValid());
        QVERIFY(m_server.ok());
        QVERIFY(!gzipPath().isEmpty());
        m_bodyA = bodyOf(180 * 1024, 'a');
        m_bodyB = bodyOf(90 * 1024, 'k');
        m_bodyWrong = bodyOf(180 * 1024, 'q'); // the size of A, other bytes
        const QString base = m_server.base();
        m_catalog = std::make_unique<LocalModels::CatalogOverride>(QList<LocalModel>{
            tiny("tiny-a", m_bodyA, base), tiny("tiny-b", m_bodyB, base), tiny("tiny-wrong", m_bodyA, base),
            [&] { // a model a computer of 64 GB cannot run
                LocalModel huge = tiny("tiny-huge", m_bodyB, base);
                huge.bytes = 100LL << 30;
                return huge;
            }()});
        m_remote = std::make_unique<LocalModels::RemoteOverride>(base);
    }
    void cleanupTestCase() {
        m_remote.reset();
        m_catalog.reset();
    }
    void init() {
        m_env = std::make_unique<Env>(); // the variables the last test changed are given back
        QDir(dataDir()).removeRecursively();
        QDir(m_dir.filePath("llama")).removeRecursively();
        QDir(m_dir.filePath("scratch")).removeRecursively();
        m_env->set("XDG_DATA_HOME", dataDir());
        LocalModels::reloadRemembered(); // nothing the last test asked for
        m_server.serve("/tiny-a/tiny-a.gguf", m_bodyA);
        m_server.serve("/tiny-b/tiny-b.gguf", m_bodyB);
        m_server.serve("/tiny-wrong/tiny-wrong.gguf", m_bodyWrong);
        m_server.clearRequests();
    }

    // ---- What each model says ----

    void everyModelSaysItsSizeItsFitAndItsState() {
        Rig r = readyRig();
        const QVariantList all = r.library->models();
        QCOMPARE(all.size(), 4);
        const QVariantMap a = all[0].toMap();
        QCOMPARE(a["id"].toString(), QString("tiny-a"));
        QCOMPARE(a["name"].toString(), QString("Tiny tiny-a"));
        QCOMPARE(a["company"].toString(), QString("Acme"));
        QCOMPARE(a["companyId"].toString(), QString("acme"));
        QCOMPARE(a["bytes"].toLongLong(), qint64(m_bodyA.size()));
        QCOMPARE(a["fits"].toString(), QString("good"));
        QCOMPARE(a["state"].toString(), QString("notDownloaded"));
        QCOMPARE(a["downloadedBytes"].toLongLong(), qint64(0));
        QCOMPARE(a["inUse"].toBool(), false);
        QCOMPARE(all[3].toMap()["fits"].toString(), QString("no"));
        QVERIFY(!r.library->anyReady());
    }

    // ---- What the API is told, and what the person asks from afar (ticket #532) ----

    void aRowIsToldInTheWordsOfTheContract() {
        auto told = [](const QVariantMap &extra, bool installing = false) {
            QVariantMap row{{"id", "m"}, {"name", "M"}, {"company", "Acme"}, {"companyId", "acme"}, {"bytes", 100}, {"fits", "slow"}, {"downloadedBytes", 40}};
            row.insert(extra);
            const MachineModelReport model = MachineModels::reportOf(row, installing);
            return QStringList{model.state, QString::number(model.downloadedBytes), model.failure};
        };
        QCOMPARE(told({{"state", "ready"}}), (QStringList{"ready", "-1", ""}));
        QCOMPARE(told({{"state", "downloading"}}), (QStringList{"downloading", "40", ""}));
        QCOMPARE(told({{"state", "downloading"}, {"downloadedBytes", 900}}), (QStringList{"downloading", "100", ""}));
        QCOMPARE(told({{"state", "verifying"}}), (QStringList{"downloading", "40", ""}));
        QCOMPARE(told({{"state", "queued"}}), (QStringList{"downloading", "40", ""}));
        QCOMPARE(told({{"state", "queued"}, {"waitsProgram", true}}), (QStringList{"available", "-1", "needs_program"}));
        QCOMPARE(told({{"state", "queued"}, {"waitsProgram", true}}, true), (QStringList{"downloading", "40", ""}));
        QCOMPARE(told({{"state", "partial"}}), (QStringList{"available", "-1", ""}));
        QCOMPARE(told({{"state", "notDownloaded"}, {"notice", "doesNotFit"}}), (QStringList{"available", "-1", "does_not_fit"}));
        QCOMPARE(told({{"state", "partial"}, {"notice", "noSpace"}}), (QStringList{"available", "-1", "no_space"}));
        QCOMPARE(told({{"state", "failed"}, {"error", "diskFull"}}), (QStringList{"available", "-1", "no_space"}));
        QCOMPARE(told({{"state", "failed"}, {"error", "hash"}}), (QStringList{"available", "-1", "failed"}));
    }

    // The real catalog fits the schema of the API: a name or an id it refused would stop every report of this computer.
    void theCatalogOfTheAppIsWhatTheApiAccepts() {
        const QRegularExpression id("^[a-z0-9][a-z0-9._~-]{0,119}$"), name("^[\\p{L}\\p{N}][\\p{L}\\p{N} ._()'\\x{2019}-]*$");
        const QList<LocalModel> real = LocalModels::shipped();
        QVERIFY(!real.isEmpty() && real.size() <= LocalModels::kMaxModels);
        for (const LocalModel &model : real) {
            QVERIFY2(id.match(model.id).hasMatch(), qPrintable(model.id));
            QVERIFY2(id.match(model.companyId).hasMatch(), qPrintable(model.companyId));
            QVERIFY2(name.match(model.name).hasMatch() && model.name.size() <= 40, qPrintable(model.name));
            QVERIFY2(name.match(model.company).hasMatch() && model.company.size() <= 40, qPrintable(model.company));
        }
    }

    void whatIsAskedFromAfarIsDoneOnceConfirmedAndTold() {
        Rig r = readyRig();
        Far far(r.library.get(), m_dir.filePath("far.ini"));
        far.api.setMachineRequests({{7, "tiny-a", "download"}, {8, "tiny-huge", "download"}, {9, "nobody", "download"}, {10, "tiny-b", "stop"}});
        far.signIn();
        QTRY_VERIFY_WITH_TIMEOUT(far.model("tiny-a").state == "ready", 15000);
        QCOMPARE(far.last().handledRequestId, qint64(10));
        QCOMPARE(far.model("tiny-huge").state, QString("available"));
        QCOMPARE(far.model("tiny-huge").failure, QString("does_not_fit"));
        QCOMPARE(far.model("tiny-b").failure, QString());
        QCOMPARE(far.api.machineReports().first().report.handledRequestId, qint64(0));
        QCOMPARE(modelRequests(), QStringList{"/tiny-a/tiny-a.gguf"});

        // An old request that comes again (its confirmation was lost) is not done twice.
        QCOMPARE(r.library->remove("tiny-a"), ModelLibrary::Removal::Removed);
        m_server.clearRequests();
        const int before = int(far.api.machineReports().size());
        far.api.setMachineRequests({{7, "tiny-a", "download"}});
        QTRY_VERIFY(far.api.machineReports().size() > before + 1);
        QTest::qWait(200);
        QVERIFY(modelRequests().isEmpty());
        QCOMPARE(far.model("tiny-a").state, QString("available"));
    }

    void aDownloadIsStoppedFromAfar() {
        FakeFileServer::Route slow;
        slow.body = m_bodyA;
        slow.pieceBytes = 2048;
        slow.pauseMs = 30;
        m_server.serve("/tiny-a/tiny-a.gguf", slow);
        Rig r = readyRig();
        Far far(r.library.get(), m_dir.filePath("far-stop.ini"));
        far.api.setMachineRequests({{1, "tiny-a", "download"}});
        far.signIn();
        QTRY_COMPARE(far.model("tiny-a").state, QString("downloading"));
        QVERIFY(far.model("tiny-a").downloadedBytes >= 0);
        far.api.setMachineRequests({{2, "tiny-a", "stop"}});
        QTRY_COMPARE(far.model("tiny-a").state, QString("available"));
        QTRY_COMPARE(far.last().handledRequestId, qint64(2));
        QCOMPARE(far.model("tiny-a").failure, QString());
        QCOMPARE(row(r, "tiny-a").value("state").toString(), QString("notDownloaded"));
    }

    void aRequestFromAfarNeverSetsTheProgramUp() {
        const LlamaPackage package = servePackage();
        noProgram();
        Rig r = rig(withPackage(package));
        QTRY_COMPARE(r.library->program().value("state").toString(), QString("missing"));
        Far far(r.library.get(), m_dir.filePath("far-program.ini"));
        far.api.setMachineRequests({{3, "tiny-a", "download"}});
        far.signIn();
        QTRY_COMPARE(far.model("tiny-a").failure, QString("needs_program"));
        QTRY_COMPARE(far.last().handledRequestId, qint64(3));
        QTest::qWait(300);
        QVERIFY(m_server.requests().isEmpty()); // neither the program nor the model
        QVERIFY(r.library->program().value("asking").toBool()); // the window asks the person
    }

    void whatWasDealtWithIsKeptPerPerson() {
        Rig r = readyRig();
        const QString file = m_dir.filePath("far-person.ini");
        {
            Far far(r.library.get(), file);
            far.api.setMachineRequests({{5, "tiny-b", "stop"}});
            far.signIn();
            QTRY_COMPARE(far.last().handledRequestId, qint64(5));
        }
        Far again(r.library.get(), file);
        again.signIn();
        QTRY_VERIFY(!again.api.machineReports().isEmpty());
        QCOMPARE(again.api.machineReports().first().report.handledRequestId, qint64(5));
        Far other(r.library.get(), file, "01OTHER");
        other.signIn();
        QTRY_VERIFY(!other.api.machineReports().isEmpty());
        QCOMPARE(other.api.machineReports().first().report.handledRequestId, qint64(0));
    }

    // ---- Downloading ----

    void aModelIsReadyOnlyWhenTheBytesAreTheCatalogsAndTheMarkSaysSo() {
        Rig r = readyRig();
        QSignalSpy ready(r.library.get(), &ModelLibrary::readyChanged);
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::Accepted);
        QVERIFY(waitState(r, "tiny-a", "ready"));
        const LocalModel *model = LocalModels::find("tiny-a");
        QVERIFY(LocalModels::isDownloaded(*model));
        QFile file(LocalModels::pathOf(*model));
        QVERIFY(file.open(QIODevice::ReadOnly));
        QCOMPARE(file.readAll(), m_bodyA);
        QCOMPARE(row(r, "tiny-a")["downloadedBytes"].toLongLong(), qint64(m_bodyA.size()));
        QVERIFY(r.library->anyReady());
        QCOMPARE(ready.count(), 1);
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::AlreadyReady);
        // No piece is left in the folder.
        QCOMPARE(QDir(QFileInfo(LocalModels::pathOf(*model)).absolutePath()).entryList(QDir::Files | QDir::Hidden).size(), 2);
    }

    void theProgressGrowsWhileItDownloads() {
        Rig r = readyRig();
        FakeFileServer::Route route;
        route.body = m_bodyA;
        route.pieceBytes = 8192;
        route.pauseMs = 10;
        m_server.serve("/tiny-a/tiny-a.gguf", route);
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::Accepted);
        QVERIFY(QTest::qWaitFor([&] { return row(r, "tiny-a")["state"] == "downloading" && row(r, "tiny-a")["downloadedBytes"].toLongLong() > 0; }, 15000));
        const qint64 first = row(r, "tiny-a")["downloadedBytes"].toLongLong();
        QVERIFY(first < m_bodyA.size());
        QVERIFY(QTest::qWaitFor([&] { return row(r, "tiny-a")["downloadedBytes"].toLongLong() > first; }, 15000));
        QVERIFY(waitState(r, "tiny-a", "ready"));
    }

    void aDownloadThatWasCutOffIsFinishedFromWhereItWas() {
        Rig r = readyRig();
        // A piece left by an earlier run: the first 50000 bytes.
        const LocalModel *model = LocalModels::find("tiny-a");
        const QString folder = QFileInfo(LocalModels::pathOf(*model)).absolutePath();
        QVERIFY(write(FileDownload::partialPath(folder, model->file), m_bodyA.left(50000)));
        QCOMPARE(row(r, "tiny-a")["state"].toString(), QString("partial"));
        QCOMPARE(row(r, "tiny-a")["downloadedBytes"].toLongLong(), qint64(50000));
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::Accepted);
        QVERIFY(waitState(r, "tiny-a", "ready"));
        const auto requests = m_server.requestsFor("/tiny-a/tiny-a.gguf");
        QCOMPARE(requests.size(), qsizetype(1));
        QCOMPARE(requests[0].rangeStart, qint64(50000));
        QFile file(LocalModels::pathOf(*model));
        QVERIFY(file.open(QIODevice::ReadOnly));
        QCOMPARE(file.readAll(), m_bodyA);
    }

    void aFileWithAnotherHashIsDeletedAndTheModelIsNeverReady() {
        Rig r = readyRig();
        QSignalSpy ready(r.library.get(), &ModelLibrary::readyChanged);
        QCOMPARE(r.library->download("tiny-wrong"), ModelLibrary::Answer::Accepted);
        QVERIFY(waitState(r, "tiny-wrong", "failed"));
        QCOMPARE(row(r, "tiny-wrong")["error"].toString(), QString("hash"));
        const LocalModel *model = LocalModels::find("tiny-wrong");
        QVERIFY(!LocalModels::isDownloaded(*model));
        QVERIFY(!QFileInfo::exists(LocalModels::pathOf(*model)));
        QVERIFY(!QFileInfo::exists(LocalModels::markPathOf(*model)));
        QVERIFY(!QFileInfo::exists(FileDownload::partialPath(QFileInfo(LocalModels::pathOf(*model)).absolutePath(), model->file)));
        QCOMPARE(ready.count(), 0);
        QVERIFY(!r.library->anyReady());
    }

    void stoppingADownloadLeavesNothingOnTheDisk() {
        Rig r = readyRig();
        FakeFileServer::Route route;
        route.body = m_bodyA;
        route.pieceBytes = 4096;
        route.pauseMs = 15;
        m_server.serve("/tiny-a/tiny-a.gguf", route);
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::Accepted);
        QVERIFY(QTest::qWaitFor([&] { return row(r, "tiny-a")["downloadedBytes"].toLongLong() > 8192; }, 15000));
        QVERIFY(r.library->stop("tiny-a"));
        QCOMPARE(row(r, "tiny-a")["state"].toString(), QString("notDownloaded"));
        QCOMPARE(row(r, "tiny-a")["downloadedBytes"].toLongLong(), qint64(0));
        const LocalModel *model = LocalModels::find("tiny-a");
        QVERIFY(!QFileInfo::exists(FileDownload::partialPath(QFileInfo(LocalModels::pathOf(*model)).absolutePath(), model->file)));
        QVERIFY(!r.library->stop("tiny-a")); // nothing to stop any more
    }

    void oneDownloadRunsAtATimeAndTheNextWaitsItsTurn() {
        Rig r = readyRig();
        FakeFileServer::Route route;
        route.body = m_bodyA;
        route.pieceBytes = 8192;
        route.pauseMs = 10;
        m_server.serve("/tiny-a/tiny-a.gguf", route);
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::Accepted);
        QCOMPARE(r.library->download("tiny-b"), ModelLibrary::Answer::Accepted);
        QCOMPARE(r.library->download("tiny-b"), ModelLibrary::Answer::Accepted); // asking again changes nothing
        QCOMPARE(row(r, "tiny-b")["state"].toString(), QString("queued"));
        QVERIFY(QTest::qWaitFor([&] { return row(r, "tiny-a")["downloadedBytes"].toLongLong() > 0; }, 15000));
        QVERIFY(m_server.requestsFor("/tiny-b/tiny-b.gguf").isEmpty()); // not asked for before the first is over
        QVERIFY(waitState(r, "tiny-a", "ready"));
        QVERIFY(waitState(r, "tiny-b", "ready"));
        QCOMPARE(m_server.requestsFor("/tiny-b/tiny-b.gguf").size(), qsizetype(1));
    }

    void aModelThatWaitsInTheLineCanBeTakenOutOfIt() {
        Rig r = readyRig();
        FakeFileServer::Route route;
        route.body = m_bodyA;
        route.pieceBytes = 8192;
        route.pauseMs = 10;
        m_server.serve("/tiny-a/tiny-a.gguf", route);
        r.library->download("tiny-a");
        r.library->download("tiny-b");
        QVERIFY(r.library->stop("tiny-b"));
        QCOMPARE(row(r, "tiny-b")["state"].toString(), QString("notDownloaded"));
        QVERIFY(waitState(r, "tiny-a", "ready"));
        QVERIFY(m_server.requestsFor("/tiny-b/tiny-b.gguf").isEmpty());
    }

    void aModelThatDoesNotFitIsRefusedBeforeAnythingIsAsked() {
        Rig r = readyRig();
        QCOMPARE(r.library->download("tiny-huge"), ModelLibrary::Answer::DoesNotFit);
        QCOMPARE(row(r, "tiny-huge")["notice"].toString(), QString("doesNotFit"));
        QVERIFY(row(r, "tiny-huge")["needed"].toLongLong() > (100LL << 30));
        QCOMPARE(row(r, "tiny-huge")["state"].toString(), QString("notDownloaded"));
        QTest::qWait(200);
        QVERIFY(modelRequests().isEmpty());
        QVERIFY(!QFileInfo::exists(dataDir() + "/candeia/models/tiny-huge"));
    }

    void withoutRoomTheWarningComesBeforeTheFirstByte() {
        ModelLibrary::Options opts = options();
        opts.policy.reserveBytes = 64 * 1024;
        opts.policy.freeSpace = [](const QString &folder) {
            Q_UNUSED(folder);
            return qint64(100 * 1024); // 100 KiB free, 180 KiB + 64 KiB needed
        };
        Rig r = readyRig(opts);
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::NoSpace);
        const QVariantMap a = row(r, "tiny-a");
        QCOMPARE(a["notice"].toString(), QString("noSpace"));
        QCOMPARE(a["needed"].toLongLong(), qint64(m_bodyA.size() + 64 * 1024));
        QCOMPARE(a["available"].toLongLong(), qint64(100 * 1024));
        QCOMPARE(a["state"].toString(), QString("notDownloaded"));
        QTest::qWait(200);
        QVERIFY(modelRequests().isEmpty());
        QVERIFY(!QFileInfo::exists(dataDir() + "/candeia/models/tiny-a")); // not even the folder
        // The small one fits in the 100 KiB minus the reserve? No: 90 KiB + 64 KiB is more than 100. It is refused the same way.
        QCOMPARE(r.library->download("tiny-b"), ModelLibrary::Answer::NoSpace);
    }

    void thePieceAlreadyOnTheDiskCountsAgainstTheSpaceNeeded() {
        ModelLibrary::Options opts = options();
        opts.policy.reserveBytes = 0;
        opts.policy.freeSpace = [](const QString &) { return qint64(140 * 1024); };
        Rig r = readyRig(opts);
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::NoSpace); // 180 KiB needed, 140 KiB free
        const LocalModel *model = LocalModels::find("tiny-a");
        QVERIFY(write(FileDownload::partialPath(QFileInfo(LocalModels::pathOf(*model)).absolutePath(), model->file), m_bodyA.left(100 * 1024)));
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::Accepted); // 80 KiB are missing: they fit
        QVERIFY(waitState(r, "tiny-a", "ready"));
    }

    void anUnknownModelIsRefused() {
        Rig r = readyRig();
        QCOMPARE(r.library->download("nope"), ModelLibrary::Answer::Unknown);
        QCOMPARE(r.library->remove("nope"), ModelLibrary::Removal::Unknown);
        QVERIFY(!r.library->stop("nope"));
        QVERIFY(r.library->modelOf("nope").isEmpty());
    }

    void theWordsTheWindowGets() {
        Rig r = readyRig();
        QCOMPARE(r.library->askDownload("tiny-huge"), QString("doesNotFit"));
        QCOMPARE(r.library->askDownload("nope"), QString("unknown"));
        QCOMPARE(r.library->askDownload("tiny-b"), QString("accepted"));
        QVERIFY(waitState(r, "tiny-b", "ready"));
        QCOMPARE(r.library->askDownload("tiny-b"), QString("alreadyReady"));
        QCOMPARE(r.library->askRemove("tiny-b"), QString("removed"));
    }

    // ---- The program ----

    void withoutAProgramNothingIsDownloadedAndThePersonIsAsked() {
        noProgram();
        const LlamaPackage package = servePackage();
        Rig r = rig(withPackage(package));
        QVERIFY(QTest::qWaitFor([&] { return r.library->program().value("state") == "missing"; }, 15000));
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::NeedsProgram);
        const QVariantMap program = r.library->program();
        QCOMPARE(program["asking"].toBool(), true);
        QCOMPARE(program["wanted"].toString(), QString("Tiny tiny-a"));
        QCOMPARE(program["packageBytes"].toLongLong(), qint64(package.bytes));
        QCOMPARE(row(r, "tiny-a")["state"].toString(), QString("queued"));
        // A request that comes from another machine ends here: nothing is set up and nothing is downloaded until the person says ok.
        QTest::qWait(400);
        QVERIFY(m_server.requests().isEmpty());
        QVERIFY(!QFileInfo::exists(m_dir.filePath("llama")) || QDir(m_dir.filePath("llama")).isEmpty());
    }

    void withTheOkTheProgramIsSetUpCheckedAndTheModelThatWaitedIsDownloaded() {
        noProgram();
        const LlamaPackage package = servePackage();
        Rig r = rig(withPackage(package));
        QVERIFY(QTest::qWaitFor([&] { return r.library->program().value("state") == "missing"; }, 15000));
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::NeedsProgram);
        QCOMPARE(r.library->download("tiny-b"), ModelLibrary::Answer::NeedsProgram);
        r.library->installProgram();
        QVERIFY(QTest::qWaitFor([&] { return r.library->program().value("state") == "ready"; }, 30000));
        QCOMPARE(r.library->program()["source"].toString(), QString("app"));
        QCOMPARE(r.library->program()["asking"].toBool(), false);
        QVERIFY(waitState(r, "tiny-a", "ready"));
        QVERIFY(waitState(r, "tiny-b", "ready"));
        QCOMPARE(m_server.requestsFor("/pkg.tar.gz").size(), qsizetype(1));
        // The program is where the app keeps it, and the host runs that one.
        QCOMPARE(r.host->programSource(), QString("app"));
        QVERIFY(r.host->program().startsWith(m_dir.filePath("llama")));
        // With the program there, the next request goes straight in.
        QCOMPARE(r.library->download("tiny-huge"), ModelLibrary::Answer::DoesNotFit);
    }

    void aPackageWithAnotherHashIsNotSetUpAndTheAskStays() {
        noProgram();
        const LlamaPackage package = servePackage(QString(64, '0'));
        Rig r = rig(withPackage(package));
        QVERIFY(QTest::qWaitFor([&] { return r.library->program().value("state") == "missing"; }, 15000));
        QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::NeedsProgram);
        r.library->installProgram();
        QVERIFY(QTest::qWaitFor([&] { return r.library->program().value("state") == "failed"; }, 30000));
        QCOMPARE(r.library->program()["error"].toString(), QString("hash"));
        QCOMPARE(r.library->program()["asking"].toBool(), true);
        QTest::qWait(200);
        QVERIFY(modelRequests().isEmpty());
        QVERIFY(r.host->program().isEmpty());
    }

    void sayingNoForgetsTheModelsThatWaited() {
        noProgram();
        const LlamaPackage package = servePackage();
        Rig r = rig(withPackage(package));
        QVERIFY(QTest::qWaitFor([&] { return r.library->program().value("state") == "missing"; }, 15000));
        r.library->download("tiny-a");
        r.library->declineProgram();
        QCOMPARE(r.library->program()["asking"].toBool(), false);
        QCOMPARE(row(r, "tiny-a")["state"].toString(), QString("notDownloaded"));
        QTest::qWait(200);
        QVERIFY(m_server.requests().isEmpty());
    }

    void aModelThatWaitsForTheOkCanBeTakenBack() {
        noProgram();
        const LlamaPackage package = servePackage();
        Rig r = rig(withPackage(package));
        QVERIFY(QTest::qWaitFor([&] { return r.library->program().value("state") == "missing"; }, 15000));
        r.library->download("tiny-a");
        QVERIFY(r.library->stop("tiny-a")); // taken out of what waits for the ok
        QCOMPARE(r.library->program()["asking"].toBool(), false);
    }

    // ---- Deleting ----

    void deletingFreesTheModelItsMarkAndItsPiece() {
        Rig r = readyRig();
        r.library->download("tiny-a");
        QVERIFY(waitState(r, "tiny-a", "ready"));
        const LocalModel *model = LocalModels::find("tiny-a");
        const QString folder = QFileInfo(LocalModels::pathOf(*model)).absolutePath();
        QVERIFY(write(FileDownload::partialPath(folder, model->file), "leftover"));
        QSignalSpy ready(r.library.get(), &ModelLibrary::readyChanged);
        QCOMPARE(r.library->remove("tiny-a"), ModelLibrary::Removal::Removed);
        QVERIFY(!QFileInfo::exists(folder));
        QVERIFY(!LocalModels::isDownloaded(*model));
        QCOMPARE(row(r, "tiny-a")["state"].toString(), QString("notDownloaded"));
        QCOMPARE(ready.count(), 1);
        QVERIFY(!r.library->anyReady());
        QVERIFY(LocalModels::downloaded().isEmpty());
    }

    void aPieceThatIsNotAModelYetCanBeDiscarded() {
        Rig r = readyRig();
        const LocalModel *model = LocalModels::find("tiny-a");
        const QString folder = QFileInfo(LocalModels::pathOf(*model)).absolutePath();
        QVERIFY(write(FileDownload::partialPath(folder, model->file), m_bodyA.left(1000)));
        QCOMPARE(row(r, "tiny-a")["state"].toString(), QString("partial"));
        QCOMPARE(r.library->remove("tiny-a"), ModelLibrary::Removal::Removed);
        QCOMPARE(row(r, "tiny-a")["state"].toString(), QString("notDownloaded"));
        QVERIFY(!QFileInfo::exists(folder));
    }

    void deletingAModelThatIsBeingDownloadedStopsItAndTakesAllAway() {
        Rig r = readyRig();
        FakeFileServer::Route route;
        route.body = m_bodyA;
        route.pieceBytes = 4096;
        route.pauseMs = 15;
        m_server.serve("/tiny-a/tiny-a.gguf", route);
        r.library->download("tiny-a");
        QVERIFY(QTest::qWaitFor([&] { return row(r, "tiny-a")["downloadedBytes"].toLongLong() > 8192; }, 15000));
        QCOMPARE(r.library->remove("tiny-a"), ModelLibrary::Removal::Removed);
        QCOMPARE(row(r, "tiny-a")["state"].toString(), QString("notDownloaded"));
        QVERIFY(!QFileInfo::exists(dataDir() + "/candeia/models/tiny-a"));
    }

    void aModelThatAnswersIsNeverDeletedAndOneThatOnlySitsInMemoryIsUnloadedFirst() {
        Rig r = readyRig();
        r.library->download("tiny-a");
        QVERIFY(waitState(r, "tiny-a", "ready"));
        const LocalModel model = *LocalModels::find("tiny-a");
        QObject owner;
        LlamaReady answer;
        bool done = false;
        r.host->acquire(model, &owner, [&](const LlamaReady &ready) {
            answer = ready;
            done = true;
        });
        QVERIFY(QTest::qWaitFor([&] { return done; }, 20000));
        QVERIFY2(answer.ok, qPrintable(answer.kind + " " + answer.detail));
        QCOMPARE(row(r, "tiny-a")["inUse"].toBool(), true);
        // A turn is answering: refused, and every file is still there.
        QCOMPARE(r.library->remove("tiny-a"), ModelLibrary::Removal::InUse);
        QVERIFY(LocalModels::isDownloaded(model));
        QVERIFY(r.host->running());
        // The turn ends; the program stays loaded for a while, and the deletion unloads it before the file goes.
        r.host->release();
        QCOMPARE(row(r, "tiny-a")["inUse"].toBool(), false);
        QVERIFY(r.host->running());
        QCOMPARE(r.library->remove("tiny-a"), ModelLibrary::Removal::Removed);
        QVERIFY(!r.host->running());
        QVERIFY(!LocalModels::isDownloaded(model));
    }

    void deletingOneModelDoesNotTouchTheProgramThatRunsAnother() {
        Rig r = readyRig();
        r.library->download("tiny-a");
        r.library->download("tiny-b");
        QVERIFY(waitState(r, "tiny-a", "ready"));
        QVERIFY(waitState(r, "tiny-b", "ready"));
        const LocalModel a = *LocalModels::find("tiny-a");
        QObject owner;
        bool done = false;
        r.host->acquire(a, &owner, [&](const LlamaReady &) { done = true; });
        QVERIFY(QTest::qWaitFor([&] { return done; }, 20000));
        QCOMPARE(r.library->remove("tiny-b"), ModelLibrary::Removal::Removed);
        QVERIFY(r.host->running());
        QCOMPARE(r.host->modelId(), QString("tiny-a"));
        r.host->release();
    }

    // ---- Models that are not in the catalog, and deleting, asked from afar (ADR 0100) ----

    void aModelOutsideTheCatalogIsDownloadedKeptListedAndDeletedFromAfar() {
        const QString id = "ollama~tiny~1b";
        const QString path = "/ollama~tiny~1b/model.gguf";
        m_server.serve(path, m_bodyB);
        const QString file = m_dir.filePath("far-outside.ini");
        {
            Rig r = readyRig();
            Far far(r.library.get(), file);
            far.api.setMachineRequests({{20, id, "download", outsideSpec(id, m_bodyB)}});
            far.signIn();
            QTRY_VERIFY_WITH_TIMEOUT(far.model(id).state == "ready", 15000);
            const MachineModelReport told = far.model(id);
            QCOMPARE(told.name, QString("Outside tiny"));
            QCOMPARE(told.company, QString("Ollama"));
            QCOMPARE(told.companyId, QString("ollama"));
            QCOMPARE(told.bytes, qint64(m_bodyB.size()));
            QCOMPARE(told.fit, QString("good"));
            QCOMPARE(told.failure, QString());
            QCOMPARE(far.last().handledRequestId, qint64(20));
            QCOMPARE(far.last().models.size(), 5); // the four of the catalog and this one, last
            QCOMPARE(far.last().models.last().id, id);
            // Listed, remembered, and the file is the bytes of the registry's.
            const LocalModel *model = LocalModels::find(id);
            QVERIFY(model && model->remembered);
            QFile bytes(LocalModels::pathOf(*model));
            QVERIFY(bytes.open(QIODevice::ReadOnly));
            QCOMPARE(bytes.readAll(), m_bodyB);
            QVERIFY(QFileInfo::exists(outsideFolder(dataDir(), id) + "/model.json"));
            QCOMPARE(r.library->models().size(), 5);
            QVERIFY(r.library->anyReady());
            QCOMPARE(m_server.requestsFor(path).size(), 1);
            QVERIFY(!m_server.requestsFor(path).first().headers.contains("authorization"));
        }
        // A restart: the model is still there, ready, and told again.
        {
            LocalModels::reloadRemembered();
            Rig r = readyRig();
            QCOMPARE(row(r, id)["state"].toString(), QString("ready"));
            QCOMPARE(row(r, id)["name"].toString(), QString("Outside tiny"));
            QVERIFY(r.library->anyReady());
            QVERIFY(LocalModels::downloaded().last().id == id);
            Far far(r.library.get(), file);
            far.signIn();
            QTRY_VERIFY_WITH_TIMEOUT(far.model(id).state == "ready", 15000);
            // The person deletes it from the web: file, mark, piece and what the app remembered are gone, and so is the row.
            far.api.setMachineRequests({{21, id, "delete"}});
            QTRY_VERIFY_WITH_TIMEOUT(far.model(id).id.isEmpty() && far.last().handledRequestId == 21, 15000);
            QCOMPARE(far.last().models.size(), 4);
            QVERIFY(!LocalModels::find(id));
            QVERIFY(!QFileInfo::exists(outsideFolder(dataDir(), id)));
            QCOMPARE(r.library->models().size(), 4);
            QVERIFY(!r.library->anyReady());
        }
        LocalModels::reloadRemembered();
        QVERIFY(!LocalModels::find(id));
    }

    void aRequestWithASpecThatIsNotValidIsConfirmedAndDoesNothing() {
        Rig r = readyRig();
        Far far(r.library.get(), m_dir.filePath("far-bad.ini"));
        const QString id = "ollama~tiny~1b";
        m_server.serve("/ollama~tiny~1b/model.gguf", m_bodyB);
        MachineModelSpec badHash = outsideSpec(id, m_bodyB);
        badHash.sha256 = "../../etc";
        MachineModelSpec otherId = outsideSpec("ollama~other~1b", m_bodyB);
        MachineModelSpec upName = outsideSpec(id, m_bodyB);
        upName.ollamaName = "../../etc";
        MachineModelSpec extraSlash = outsideSpec(id, m_bodyB);
        extraSlash.ollamaName = "a/b/c";
        MachineModelSpec odd = outsideSpec(id, m_bodyB);
        odd.kind = "gopher";
        MachineModelSpec upId = outsideSpec("../escape", m_bodyB);
        MachineModelSpec noBytes = outsideSpec(id, m_bodyB);
        noBytes.bytes = -1;
        far.api.setMachineRequests({{1, id, "download", badHash},
                                    {2, id, "download", otherId}, // the request says one id, the spec another
                                    {3, id, "download", upName},
                                    {4, id, "download", extraSlash},
                                    {5, id, "download", odd},
                                    {6, "../escape", "download", upId},
                                    {7, id, "download", noBytes},
                                    {8, id, "download"}, // outside the catalog, says nothing of the model
                                    {9, "nobody", "delete"}});
        far.signIn();
        QTRY_COMPARE_WITH_TIMEOUT(far.last().handledRequestId, qint64(9), 15000);
        QTest::qWait(300);
        QCOMPARE(far.last().models.size(), 4); // nothing was added to the list
        QVERIFY(m_server.requests().isEmpty()); // and nothing was fetched
        QVERIFY(!LocalModels::find(id));
        QVERIFY(!QFileInfo::exists(dataDir() + "/candeia/models") || QDir(dataDir() + "/candeia/models").entryList(QDir::NoDotAndDotDot | QDir::AllEntries).isEmpty());
    }

    void aModelOfTheCatalogComesFromTheCatalogWhateverARequestSays() {
        Rig r = readyRig();
        Far far(r.library.get(), m_dir.filePath("far-catalog.ini"));
        // It says the model is an Ollama one with other bytes: the catalog's own file is the one downloaded, from its own place.
        far.api.setMachineRequests({{1, "tiny-a", "download", outsideSpec("tiny-a", m_bodyB)}});
        far.signIn();
        QTRY_VERIFY_WITH_TIMEOUT(far.model("tiny-a").state == "ready", 15000);
        QCOMPARE(far.model("tiny-a").name, QString("Tiny tiny-a"));
        QCOMPARE(far.model("tiny-a").bytes, qint64(m_bodyA.size()));
        QCOMPARE(modelRequests(), QStringList{"/tiny-a/tiny-a.gguf"});
        QVERIFY(!LocalModels::remembered("tiny-a"));
        QVERIFY(!QFileInfo::exists(outsideFolder(dataDir(), "tiny-a") + "/model.json"));
        QCOMPARE(far.last().models.size(), 4);
    }

    void aModelThatDoesNotFitIsToldSoAndStaysListedAsAvailable() {
        const QString id = "ollama~huge~70b";
        Rig r = readyRig();
        Far far(r.library.get(), m_dir.filePath("far-huge.ini"));
        MachineModelSpec spec = outsideSpec(id, m_bodyB);
        spec.bytes = 100LL << 30;
        far.api.setMachineRequests({{1, id, "download", spec}});
        far.signIn();
        QTRY_VERIFY_WITH_TIMEOUT(far.model(id).state == "available", 15000);
        QCOMPARE(far.model(id).failure, QString("does_not_fit"));
        QCOMPARE(far.model(id).fit, QString("no"));
        QVERIFY(m_server.requests().isEmpty());
        // It is on the list, so the person can delete it from the web too.
        far.api.setMachineRequests({{2, id, "delete"}});
        QTRY_VERIFY_WITH_TIMEOUT(far.model(id).id.isEmpty(), 15000);
        QVERIFY(!LocalModels::find(id));
    }

    void theRegistrysRedirectIsFollowedAndTheBytesAreStillChecked() {
        const QString id = "ollama~tiny~1b";
        // The registry sends the blob to another place; it comes from there, whole and checked.
        FakeFileServer::Route redirect;
        redirect.redirectTo = "/cdn/blob-ok";
        m_server.serve("/ollama~tiny~1b/model.gguf", redirect);
        m_server.serve("/cdn/blob-ok", m_bodyB);
        Rig r = readyRig();
        QCOMPARE(r.library->download(id, outsideSpec(id, m_bodyB)), ModelLibrary::Answer::Accepted);
        QVERIFY(waitState(r, id, "ready"));
        QCOMPARE(m_server.requestsFor("/cdn/blob-ok").size(), 1);
        QVERIFY(r.library->remove(id) == ModelLibrary::Removal::Removed);

        // The same size with other bytes is not that model.
        redirect.redirectTo = "/cdn/blob-wrong";
        m_server.serve("/ollama~tiny~1b/model.gguf", redirect);
        m_server.serve("/cdn/blob-wrong", bodyOf(m_bodyB.size(), 'z'));
        QCOMPARE(r.library->download(id, outsideSpec(id, m_bodyB)), ModelLibrary::Answer::Accepted);
        QVERIFY(waitState(r, id, "failed"));
        QCOMPARE(row(r, id)["error"].toString(), QString("hash"));
        QVERIFY(!LocalModels::isDownloaded(*LocalModels::find(id)));
        QVERIFY(!QFileInfo::exists(LocalModels::pathOf(*LocalModels::find(id))));
        // A model that failed stays on the list as available, with the reason.
        const MachineModelReport told = MachineModels::reportOf(row(r, id), false);
        QCOMPARE(told.state, QString("available"));
        QCOMPARE(told.failure, QString("failed"));
    }

    void aSecondFileForTheSameIdLeavesAReadyModelAloneAndReplacesAnIdleOne() {
        const QString id = "ollama~tiny~1b";
        m_server.serve("/ollama~tiny~1b/model.gguf", m_bodyB);
        Rig r = readyRig();
        QCOMPARE(r.library->download(id, outsideSpec(id, m_bodyB)), ModelLibrary::Answer::Accepted);
        QVERIFY(waitState(r, id, "ready"));
        // The tag moved on the registry: a model that is ready is not touched, and it stays the first file.
        QCOMPARE(r.library->download(id, outsideSpec(id, m_bodyA)), ModelLibrary::Answer::AlreadyReady);
        QCOMPARE(LocalModels::find(id)->sha256, hashOf(m_bodyB));
        QVERIFY(LocalModels::isDownloaded(*LocalModels::find(id)));
        QCOMPARE(r.library->remove(id), ModelLibrary::Removal::Removed);

        // An idle one with a piece of the first file: asked for with another file, the piece goes and the new one is downloaded whole.
        QVERIFY(LocalModels::remember(id, outsideSpec(id, m_bodyB)));
        const QString folder = outsideFolder(dataDir(), id);
        QVERIFY(write(FileDownload::partialPath(folder, "model.gguf"), m_bodyB.left(5000)));
        QCOMPARE(row(r, id)["state"].toString(), QString("partial"));
        m_server.serve("/ollama~tiny~1b/model.gguf", m_bodyA);
        m_server.clearRequests();
        QCOMPARE(r.library->download(id, outsideSpec(id, m_bodyA)), ModelLibrary::Answer::Accepted);
        QVERIFY(waitState(r, id, "ready"));
        QCOMPARE(LocalModels::find(id)->sha256, hashOf(m_bodyA));
        QCOMPARE(m_server.requestsFor("/ollama~tiny~1b/model.gguf").first().rangeStart, qint64(-1)); // from the start, not from the old piece
        QFile bytes(LocalModels::pathOf(*LocalModels::find(id)));
        QVERIFY(bytes.open(QIODevice::ReadOnly));
        QCOMPARE(bytes.readAll(), m_bodyA);
        // What is kept on the disk says the new file.
        LocalModels::reloadRemembered();
        QCOMPARE(LocalModels::find(id)->sha256, hashOf(m_bodyA));
    }

    void whatIsAskedToDeleteIsDeletedAndToldAndWhatAnswersIsRefusedAsInUse() {
        Rig r = readyRig();
        r.library->download("tiny-a");
        r.library->download("tiny-b");
        QVERIFY(waitState(r, "tiny-a", "ready"));
        QVERIFY(waitState(r, "tiny-b", "ready"));
        Far far(r.library.get(), m_dir.filePath("far-delete.ini"));
        far.signIn();
        QTRY_VERIFY_WITH_TIMEOUT(far.model("tiny-a").state == "ready", 15000);
        QCOMPARE(far.model("tiny-a").failure, QString());

        // A turn is answering with tiny-a: asking to delete it is refused, it stays ready, and it says why.
        const LocalModel a = *LocalModels::find("tiny-a");
        QObject owner;
        bool done = false;
        r.host->acquire(a, &owner, [&](const LlamaReady &) { done = true; });
        QVERIFY(QTest::qWaitFor([&] { return done; }, 20000));
        far.api.setMachineRequests({{1, "tiny-a", "delete"}, {2, "tiny-b", "delete"}, {3, "nobody", "delete"}});
        QTRY_COMPARE_WITH_TIMEOUT(far.last().handledRequestId, qint64(3), 15000);
        QCOMPARE(far.model("tiny-a").state, QString("ready"));
        QCOMPARE(far.model("tiny-a").failure, QString("in_use"));
        QVERIFY(LocalModels::isDownloaded(a));
        // The other one was deleted, and told as one that can be downloaded again.
        QCOMPARE(far.model("tiny-b").state, QString("available"));
        QCOMPARE(far.model("tiny-b").failure, QString());
        QVERIFY(!QFileInfo::exists(outsideFolder(dataDir(), "tiny-b")));
        QCOMPARE(far.last().models.size(), 4); // an id nobody knows added nothing

        // The word stays through the next reports (it is the person's to see), until the model is asked for again.
        const int before = int(far.api.machineReports().size());
        QTRY_VERIFY_WITH_TIMEOUT(far.api.machineReports().size() > before, 15000);
        QCOMPARE(far.model("tiny-a").failure, QString("in_use"));
        far.api.setMachineRequests({{4, "tiny-a", "download"}});
        QTRY_COMPARE_WITH_TIMEOUT(far.last().handledRequestId, qint64(4), 15000);
        QTRY_COMPARE(far.model("tiny-a").failure, QString());
        QCOMPARE(far.model("tiny-a").state, QString("ready"));

        // Refused again, then the turn ends and the person asks again: it goes.
        far.api.setMachineRequests({{5, "tiny-a", "delete"}});
        QTRY_COMPARE_WITH_TIMEOUT(far.model("tiny-a").failure, QString("in_use"), 15000);
        r.host->release();
        far.api.setMachineRequests({{6, "tiny-a", "delete"}});
        QTRY_COMPARE_WITH_TIMEOUT(far.model("tiny-a").state, QString("available"), 15000);
        QCOMPARE(far.model("tiny-a").failure, QString());
        QVERIFY(!LocalModels::isDownloaded(a));
    }

    void anInUseWordGoesWhenTheModelIsDeletedFromTheWindow() {
        Rig r = readyRig();
        r.library->download("tiny-a");
        QVERIFY(waitState(r, "tiny-a", "ready"));
        Far far(r.library.get(), m_dir.filePath("far-inuse.ini"));
        far.signIn();
        QTRY_VERIFY_WITH_TIMEOUT(far.model("tiny-a").state == "ready", 15000);
        const LocalModel a = *LocalModels::find("tiny-a");
        QObject owner;
        bool done = false;
        r.host->acquire(a, &owner, [&](const LlamaReady &) { done = true; });
        QVERIFY(QTest::qWaitFor([&] { return done; }, 20000));
        far.api.setMachineRequests({{1, "tiny-a", "delete"}});
        QTRY_COMPARE_WITH_TIMEOUT(far.model("tiny-a").failure, QString("in_use"), 15000);
        r.host->release();
        QCOMPARE(r.library->remove("tiny-a"), ModelLibrary::Removal::Removed); // the person did it in the window
        QTRY_COMPARE_WITH_TIMEOUT(far.model("tiny-a").state, QString("available"), 15000);
        QCOMPARE(far.model("tiny-a").failure, QString());
        // Downloaded again, it is not told as in use.
        far.api.setMachineRequests({{2, "tiny-a", "download"}});
        QTRY_COMPARE_WITH_TIMEOUT(far.model("tiny-a").state, QString("ready"), 15000);
        QCOMPARE(far.model("tiny-a").failure, QString());
    }

    void deletingAModelThatIsDownloadingFromAfarStopsItAndTakesItAllAway() {
        const QString id = "ollama~tiny~1b";
        FakeFileServer::Route slow;
        slow.body = m_bodyA;
        slow.pieceBytes = 2048;
        slow.pauseMs = 30;
        m_server.serve("/ollama~tiny~1b/model.gguf", slow);
        Rig r = readyRig();
        Far far(r.library.get(), m_dir.filePath("far-stopdel.ini"));
        far.api.setMachineRequests({{1, id, "download", outsideSpec(id, m_bodyA)}});
        far.signIn();
        QTRY_COMPARE(far.model(id).state, QString("downloading"));
        far.api.setMachineRequests({{2, id, "delete"}});
        QTRY_VERIFY_WITH_TIMEOUT(far.model(id).id.isEmpty() && far.last().handledRequestId == 2, 15000);
        QVERIFY(!LocalModels::find(id));
        QVERIFY(!QFileInfo::exists(outsideFolder(dataDir(), id)));
        QVERIFY(!r.library->anyReady());
    }

    void aModelDeletedWhileAChatHasItChosenDoesNotBreakTheChat() {
        const QString id = "ollama~tiny~1b";
        m_server.serve("/ollama~tiny~1b/model.gguf", m_bodyB);
        Rig r = readyRig();
        QCOMPARE(r.library->download(id, outsideSpec(id, m_bodyB)), ModelLibrary::Answer::Accepted);
        QVERIFY(waitState(r, id, "ready"));
        // What the screens and a conversation ask for: with the model gone, they find none and fall back, never crash.
        QCOMPARE(r.library->remove(id), ModelLibrary::Removal::Removed);
        QVERIFY(!LocalModels::find(id));
        QVERIFY(!LocalModels::findByName("Outside tiny"));
        QVERIFY(LocalModels::downloaded().isEmpty());
        QVERIFY(r.library->modelOf(id).isEmpty());
        QCOMPARE(r.library->download(id), ModelLibrary::Answer::Unknown);
        QCOMPARE(r.library->remove(id), ModelLibrary::Removal::Unknown);
        QVERIFY(!r.library->stop(id));
    }

    void aReportHoldsAtMostAHundredModelsAndTheListRefusesTheNextOne() {
        Rig r = readyRig();
        const int room = LocalModels::kMaxModels - int(LocalModels::all().size());
        for (int i = 0; i < room; ++i) {
            const QString id = "ollama~m" + QString::number(i) + "~1b";
            QVERIFY(LocalModels::remember(id, outsideSpec(id, m_bodyB)));
        }
        MachineModels models(r.library.get());
        QCOMPARE(models.report().size(), LocalModels::kMaxModels);
        const QString next = "ollama~next~1b";
        models.fulfil(MachineModelRequest{1, next, "download", outsideSpec(next, m_bodyB)});
        QVERIFY(!LocalModels::find(next));
        QCOMPARE(models.report().size(), LocalModels::kMaxModels);
        QVERIFY(m_server.requests().isEmpty());
        // The ids the contract allows: up to 120 characters.
        QVERIFY(MachineModels::reportOf({{"id", QString("a").repeated(120)}, {"state", "ready"}}, false).id.size() == 120);
    }

    // ---- Seen from outside ----

    void theChangeSignalCarriesTheProgress() {
        Rig r = readyRig();
        QSignalSpy changed(r.library.get(), &ModelLibrary::changed);
        r.library->download("tiny-b");
        QVERIFY(waitState(r, "tiny-b", "ready"));
        QVERIFY(changed.count() >= 2);
    }

    void aLibraryOverAFolderThatHoldsModelsStartsWithThemReady() {
        const LocalModel *model = LocalModels::find("tiny-b");
        QVERIFY(placeModel(*model));
        Rig r = readyRig();
        QCOMPARE(row(r, "tiny-b")["state"].toString(), QString("ready"));
        QVERIFY(r.library->anyReady());
        QCOMPARE(r.library->download("tiny-b"), ModelLibrary::Answer::AlreadyReady);
    }

    void theRemoteWayInHasNoDoorToSettingTheProgramUp() {
        // `download` is the only call a request from another machine reaches: with no program it only answers.
        noProgram();
        const LlamaPackage package = servePackage();
        Rig r = rig(withPackage(package));
        QVERIFY(QTest::qWaitFor([&] { return r.library->program().value("state") == "missing"; }, 15000));
        for (int i = 0; i < 3; ++i)
            QCOMPARE(r.library->download("tiny-a"), ModelLibrary::Answer::NeedsProgram);
        QTest::qWait(300);
        QVERIFY(m_server.requestsFor("/pkg.tar.gz").isEmpty());
        QCOMPARE(r.library->program()["state"].toString(), QString("missing"));
    }
};

QTEST_MAIN(ModelLibraryTests)
#include "modellibrary_tests.moc"
