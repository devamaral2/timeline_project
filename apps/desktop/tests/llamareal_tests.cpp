#include <QCoreApplication>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QNetworkAccessManager>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QProcess>
#include <QTemporaryDir>
#include <QTextStream>
#include <QtTest>

#include <signal.h>

#include "llamahost.h"
#include "localmodels.h"

// The REAL `llama-server` (llama.cpp), by hand: this test is skipped in the suite, which never runs a real server or a real model. To
// run it, point CANDEIA_REAL_LLAMA_SERVER at the program and CANDEIA_REAL_LLAMA_MODEL at a small public .gguf (the proof of ticket
// #530 used the b13368 CPU release and ggml-org/test-model-stories260K, 1.1 MB): `LlamaHost` starts it as the app does, with the
// key in the environment, and the HTTP the sessions use is tried against it. It never downloads anything.
namespace {

bool alive(qint64 pid) {
    QFile stat(QStringLiteral("/proc/%1/stat").arg(pid));
    if (pid <= 0 || !stat.open(QIODevice::ReadOnly))
        return false;
    const QByteArray text = stat.readAll();
    const int close = text.lastIndexOf(')');
    if (close < 0 || close + 2 >= text.size())
        return false;
    // Z: dead, not collected yet. X: being collected, for an instant before the file is gone.
    const char state = text.at(close + 2);
    return state != 'Z' && state != 'X';
}

// A model that is the small file the person gave: not one of the catalog (nothing of the catalog is ever loaded here).
LocalModel tinyModel(const QString &file) {
    LocalModel model;
    model.id = "tiny-real";
    model.name = "Tiny";
    model.file = QFileInfo(file).fileName();
    model.bytes = QFileInfo(file).size();
    model.sha256 = QString(64, 'a');
    model.contextTokens = 512;
    return model;
}

bool place(const LocalModel &model, const QString &source) {
    QDir().mkpath(QFileInfo(LocalModels::pathOf(model)).absolutePath());
    if (!QFile::copy(source, LocalModels::pathOf(model)))
        return false;
    QFile mark(LocalModels::markPathOf(model));
    return mark.open(QIODevice::WriteOnly) && mark.write(LocalModels::markTextOf(model).toUtf8()) > 0;
}

} // namespace

class LlamaRealTests : public QObject {
    Q_OBJECT

private slots:
    void theHostRunsTheRealProgramBehindItsKeyAndStreamsAndCancels() {
        const QString server = qEnvironmentVariable("CANDEIA_REAL_LLAMA_SERVER");
        const QString file = qEnvironmentVariable("CANDEIA_REAL_LLAMA_MODEL");
        if (server.isEmpty() || file.isEmpty())
            QSKIP("by hand: set CANDEIA_REAL_LLAMA_SERVER and CANDEIA_REAL_LLAMA_MODEL");
        QTemporaryDir dir;
        qputenv("XDG_DATA_HOME", dir.filePath("data").toUtf8());
        qputenv("CANDEIA_LLAMA_SERVER", server.toUtf8());
        qputenv("LLAMA_ARG_HOST", "0.0.0.0"); // what the allowlist must stop
        const LocalModel model = tinyModel(file);
        QVERIFY(place(model, file));

        LlamaHost host;
        host.setPollInterval(100);
        AgentSetup setup{AgentSetup::Missing, {}};
        bool setupDone = false;
        host.checkSetup([&](const AgentSetup &s) {
            setup = s;
            setupDone = true;
        });
        QTRY_VERIFY_WITH_TIMEOUT(setupDone, 20000);
        QCOMPARE(setup.state, AgentSetup::Ready);
        qInfo() << "build" << setup.version;

        QObject owner;
        LlamaReady ready;
        bool done = false;
        host.acquire(model, &owner, [&](const LlamaReady &r) {
            ready = r;
            done = true;
        });
        QTRY_VERIFY_WITH_TIMEOUT(done, 60000);
        QVERIFY2(ready.ok, qPrintable(ready.kind + " " + ready.detail));
        QCOMPARE(ready.contextTokens, 512); // from the program's own /props: -np 1 keeps the whole context
        qInfo() << "efforts" << ready.efforts;
        const qint64 pid = host.pid();
        QVERIFY(alive(pid));

        // The key: without it the program refuses; and it is in no argument of the process.
        QNetworkAccessManager other;
        other.setProxy(QNetworkProxy::NoProxy);
        QNetworkReply *bare = other.get(QNetworkRequest(QUrl(host.baseUrl() + "/props")));
        QTRY_VERIFY_WITH_TIMEOUT(bare->isFinished(), 10000);
        QCOMPARE(bare->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt(), 401);
        QFile cmdline(QStringLiteral("/proc/%1/cmdline").arg(pid));
        QVERIFY(cmdline.open(QIODevice::ReadOnly));
        const QByteArray arguments = cmdline.readAll();
        QVERIFY(!arguments.contains("api-key"));
        QVERIFY(arguments.contains("127.0.0.1"));
        QFile environ(QStringLiteral("/proc/%1/environ").arg(pid));
        QVERIFY(environ.open(QIODevice::ReadOnly));
        const QByteArray variables = environ.readAll();
        QVERIFY(variables.contains("LLAMA_API_KEY="));
        QVERIFY(!variables.contains("LLAMA_ARG_HOST"));

        // The tokenizer the trimming uses.
        QNetworkReply *tokens = host.post("/tokenize", {{"content", "hello world"}}, false);
        QTRY_VERIFY_WITH_TIMEOUT(tokens->isFinished(), 10000);
        QCOMPARE(tokens->error(), QNetworkReply::NoError);
        QVERIFY(QJsonDocument::fromJson(tokens->readAll()).object().value("tokens").toArray().size() > 0);

        // A stream answers in pieces and ends with the usage.
        QNetworkReply *stream = host.post("/v1/chat/completions",
                                          {{"model", "tiny"}, {"messages", QJsonArray{QJsonObject{{"role", "user"}, {"content", "hi"}}}},
                                           {"max_tokens", 12}, {"stream", true}, {"stream_options", QJsonObject{{"include_usage", true}}}},
                                          true);
        QByteArray received;
        connect(stream, &QNetworkReply::readyRead, this, [&] { received += stream->readAll(); });
        QTRY_VERIFY_WITH_TIMEOUT(stream->isFinished(), 60000);
        received += stream->readAll();
        QVERIFY2(received.contains("data: [DONE]"), received.left(300).constData());
        QVERIFY(received.contains("\"usage\""));

        // Closing the connection mid-answer frees the program's slot.
        QNetworkReply *long_ = host.post("/v1/chat/completions",
                                         {{"model", "tiny"}, {"messages", QJsonArray{QJsonObject{{"role", "user"}, {"content", "hi"}}}},
                                          {"max_tokens", 400}, {"stream", true}, {"temperature", 1.5}},
                                         true);
        bool first = false;
        connect(long_, &QNetworkReply::readyRead, this, [&] { first = true; });
        QTRY_VERIFY_WITH_TIMEOUT(first, 20000);
        long_->abort();
        QTest::qWait(1500);
        QNetworkReply *slotList = host.get("/slots");
        QTRY_VERIFY_WITH_TIMEOUT(slotList->isFinished(), 10000);
        const QJsonArray list = QJsonDocument::fromJson(slotList->readAll()).array();
        QVERIFY(!list.isEmpty());
        QVERIFY(!list.first().toObject().value("is_processing").toBool());

        // The stop of the app: the program is gone.
        host.release();
        host.stop();
        QTRY_VERIFY_WITH_TIMEOUT(!alive(pid), 15000);
    }

    // The app is killed without a word: the kernel ends the real program (the app's own prctl, the real binary).
    void theRealProgramDiesWithTheAppEvenWhenTheAppIsKilled() {
        const QString server = qEnvironmentVariable("CANDEIA_REAL_LLAMA_SERVER");
        const QString file = qEnvironmentVariable("CANDEIA_REAL_LLAMA_MODEL");
        if (server.isEmpty() || file.isEmpty())
            QSKIP("by hand: set CANDEIA_REAL_LLAMA_SERVER and CANDEIA_REAL_LLAMA_MODEL");
        QProcess app;
        app.setProgram(QCoreApplication::applicationFilePath());
        app.setArguments({"--hold"});
        app.start();
        QVERIFY(app.waitForStarted(10000));
        QVERIFY(app.waitForReadyRead(60000));
        const qint64 pid = QString::fromUtf8(app.readLine()).trimmed().toLongLong();
        QVERIFY2(pid > 1, "the held app did not say the pid of the program");
        QVERIFY(alive(pid));
        ::kill(static_cast<pid_t>(app.processId()), SIGKILL);
        QVERIFY(app.waitForFinished(10000));
        QTRY_VERIFY_WITH_TIMEOUT(!alive(pid), 10000);
    }
};

int main(int argc, char **argv) {
    if (argc > 1 && QByteArray(argv[1]) == "--hold") {
        QCoreApplication app(argc, argv);
        static QTemporaryDir dir;
        qputenv("XDG_DATA_HOME", dir.filePath("data").toUtf8());
        qputenv("CANDEIA_LLAMA_SERVER", qgetenv("CANDEIA_REAL_LLAMA_SERVER"));
        const LocalModel model = tinyModel(qEnvironmentVariable("CANDEIA_REAL_LLAMA_MODEL"));
        place(model, qEnvironmentVariable("CANDEIA_REAL_LLAMA_MODEL"));
        static LlamaHost host;
        host.setPollInterval(100);
        static QObject owner;
        host.acquire(model, &owner, [](const LlamaReady &ready) {
            QTextStream out(stdout);
            out << (ready.ok ? host.pid() : 0) << "\n";
            out.flush();
        });
        return app.exec();
    }
    QCoreApplication app(argc, argv);
    LlamaRealTests tests;
    return QTest::qExec(&tests, argc, argv);
}
#include "llamareal_tests.moc"
