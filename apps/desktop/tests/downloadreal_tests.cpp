#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QEventLoop>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QTimer>
#include <QTemporaryDir>
#include <QtTest>

#include "llamahost.h"
#include "localmodels.h"
#include "modellibrary.h"

// The whole way of ticket #531 over the REAL internet, by hand: this test is skipped in the suite, which never downloads anything. With
// CANDEIA_REAL_DOWNLOADS=1 (and a computer that may reach github.com and huggingface.co) it runs the app's own code, in a temporary
// folder, over a computer with no `llama-server`:
//   1. a piece of a tiny public model is already on the disk (as if the connection had dropped);
//   2. the person asked for the model: the library says it needs the program, and downloads nothing;
//   3. the official pinned llama.cpp package (CPU, x86_64) is downloaded from GitHub, checked against the pinned sha256, opened and
//      put in place; the host finds its `llama-server`;
//   4. the model is finished from the piece (Range) from Hugging Face's pinned revision, checked, marked;
//   5. the real `llama-server` loads it and answers;
//   6. the model is deleted.
// The model is `ggml-org/test-model-stories260K` (1.1 MB), never one of the catalog; its values were read from the repository's API.
class DownloadRealTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() {
        if (qEnvironmentVariable("CANDEIA_REAL_DOWNLOADS") != QLatin1String("1"))
            QSKIP("set CANDEIA_REAL_DOWNLOADS=1 to download for real (a tiny public model and the official llama.cpp package)");
    }

    void theWholeWayWithTheRealServers() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        qputenv("XDG_DATA_HOME", dir.filePath("data").toUtf8());
        qunsetenv("CANDEIA_LLAMA_SERVER");
        QDir().mkpath(dir.filePath("empty"));
        const QByteArray oldPath = qgetenv("PATH");
        qputenv("PATH", dir.filePath("empty").toUtf8());

        LocalModel tiny;
        tiny.id = "tiny-real";
        tiny.name = "Tiny real";
        tiny.companyId = "ggml-org";
        tiny.company = "ggml-org";
        tiny.repository = "ggml-org/test-model-stories260K";
        tiny.revision = "479896ec924af6d40fd419ab8f4d1eb2101de00d";
        tiny.file = "stories260K-f32.gguf";
        tiny.bytes = 1185376;
        tiny.sha256 = "270cba1bd5109f42d03350f60406024560464db173c0e387d91f0426d3bd256d";
        tiny.license = "MIT";
        tiny.contextTokens = 512;
        LocalModels::CatalogOverride catalog({tiny});
        QCOMPARE(tiny.url(), QString("https://huggingface.co/ggml-org/test-model-stories260K/resolve/479896ec924af6d40fd419ab8f4d1eb2101de00d/stories260K-f32.gguf"));

        // 1. A piece, taken from the same file by curl (the connection "dropped" at 300000 bytes).
        const QString folder = QFileInfo(LocalModels::pathOf(tiny)).absolutePath();
        QDir().mkpath(folder);
        const QString partial = FileDownload::partialPath(folder, tiny.file);
        {
            QNetworkAccessManager http;
            QNetworkRequest request{QUrl(tiny.url())};
            request.setRawHeader("Range", "bytes=0-299999");
            request.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::NoLessSafeRedirectPolicy);
            QNetworkReply *reply = http.get(request);
            QEventLoop loop;
            QObject::connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
            QTimer::singleShot(60000, &loop, &QEventLoop::quit);
            loop.exec();
            QCOMPARE(reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt(), 206);
            const QByteArray piece = reply->readAll();
            reply->deleteLater();
            QCOMPARE(piece.size(), 300000);
            QFile out(partial);
            QVERIFY(out.open(QIODevice::WriteOnly));
            QCOMPARE(out.write(piece), qint64(300000));
        }
        QCOMPARE(QFileInfo(partial).size(), qint64(300000));

        LlamaHost host;
        ModelLibrary::Options options; // the app's own policy: https only, the real room, the real memory
        options.install.folder = dir.filePath("llama");
        options.install.arch = "x86_64";
        options.install.gpu = 0; // the CPU package, the one this proof ran
        options.install.vulkan = 0;
        ModelLibrary library(&host, options);
        QVERIFY(QTest::qWaitFor([&] { return library.program().value("state") == "missing"; }, 20000));
        QCOMPARE(library.modelOf("tiny-real").value("state").toString(), QString("partial"));
        qInfo() << "fits:" << library.modelOf("tiny-real").value("fits") << "memory:" << library.memory().ramTotal << library.memory().ramAvailable;

        // 2. The model is asked for: the program is needed, and nothing is downloaded before the ok.
        QCOMPARE(library.download("tiny-real"), ModelLibrary::Answer::NeedsProgram);
        QTest::qWait(1500);
        QCOMPARE(QFileInfo(partial).size(), qint64(300000));
        QVERIFY(!QFileInfo::exists(dir.filePath("llama/download")) || QDir(dir.filePath("llama/download")).isEmpty());

        // 3. The ok: the real package.
        library.installProgram();
        QVERIFY2(QTest::qWaitFor([&] { return library.program().value("state") == "ready"; }, 240000),
                 qPrintable(library.program().value("state").toString() + " " + library.program().value("error").toString()));
        qInfo() << "program:" << host.program() << "source" << host.programSource() << "build" << host.programBuild();
        QCOMPARE(host.programSource(), QString("app"));
        QVERIFY(host.programBuild() >= 13368);
        QVERIFY(QFileInfo(host.program()).isExecutable());

        // 4. The model, from the piece.
        qint64 smallest = -1;
        QVERIFY2(QTest::qWaitFor(
                     [&] {
                         const QVariantMap row = library.modelOf("tiny-real");
                         if (row.value("state") == "downloading" || row.value("state") == "verifying") {
                             const qint64 done = row.value("downloadedBytes").toLongLong();
                             if (smallest < 0 || done < smallest)
                                 smallest = done;
                         }
                         return row.value("state") == "ready" || row.value("state") == "failed";
                     },
                     120000),
                 "the model did not finish");
        QCOMPARE(library.modelOf("tiny-real").value("state").toString(), QString("ready"));
        qInfo() << "the first progress seen after the program was ready:" << smallest << "bytes (300000 were on the disk)";
        QVERIFY(smallest < 0 || smallest >= 300000); // it went on from the piece, never from zero
        QFile file(LocalModels::pathOf(tiny));
        QVERIFY(file.open(QIODevice::ReadOnly));
        QCryptographicHash hash(QCryptographicHash::Sha256);
        QVERIFY(hash.addData(&file));
        QCOMPARE(QString::fromLatin1(hash.result().toHex()), tiny.sha256);
        QVERIFY(LocalModels::isDownloaded(tiny));

        // 5. The real program loads the real model.
        QObject owner;
        LlamaReady answer;
        bool done = false;
        host.acquire(tiny, &owner, [&](const LlamaReady &ready) {
            answer = ready;
            done = true;
        });
        QVERIFY(QTest::qWaitFor([&] { return done; }, 120000));
        QVERIFY2(answer.ok, qPrintable(answer.kind + " " + answer.detail));
        qInfo() << "the real llama-server serves the model, context" << answer.contextTokens;
        host.release();

        // 6. Deleted: the model, its mark and the program that was holding it.
        QCOMPARE(library.remove("tiny-real"), ModelLibrary::Removal::Removed);
        QVERIFY(!QFileInfo::exists(folder));
        qputenv("PATH", oldPath);
    }
};

QTEST_MAIN(DownloadRealTests)
#include "downloadreal_tests.moc"
