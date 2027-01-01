#include <QCoreApplication>
#include <QElapsedTimer>
#include <QFile>
#include <QNetworkAccessManager>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QProcess>
#include <QTemporaryDir>
#include <QTextStream>
#include <QtTest>

#include <signal.h>

#include "llamafake.h"
#include "llamahost.h"
#include "localmodels.h"

namespace {

// Whether the process is still running (a zombie that nobody collected yet is not).
bool alive(qint64 pid) {
    if (pid <= 0)
        return false;
    QFile stat(QStringLiteral("/proc/%1/stat").arg(pid));
    if (!stat.open(QIODevice::ReadOnly))
        return false;
    const QByteArray text = stat.readAll();
    const int close = text.lastIndexOf(')');
    if (close < 0 || close + 2 >= text.size())
        return false;
    // Z: dead, not collected yet. X: being collected, for an instant before the file is gone.
    const char state = text.at(close + 2);
    return state != 'Z' && state != 'X';
}

struct Answer {
    bool done = false;
    LlamaReady ready;
};

// The environment variables the test sets on its own process, and takes back.
struct EnvGuard {
    QStringList names;
    void set(const QString &name, const QString &value) {
        qputenv(name.toUtf8().constData(), value.toUtf8());
        names << name;
    }
    ~EnvGuard() {
        for (const QString &name : std::as_const(names))
            qunsetenv(name.toUtf8().constData());
    }
};

} // namespace

// The `llama-server` of this computer, run by the app for the local models (ticket #530, ADR 0091), over a fake that speaks the part of
// its HTTP API the app uses: how it is started, who may talk to it, when it is stopped and what it reports when it cannot open.
class LlamaHostTests : public QObject {
    Q_OBJECT

private:
    // A fake `llama-server` that plays `script`, and a model of the catalog on the disk. The state of one test.
    struct Fixture {
        QTemporaryDir dir;
        EnvGuard env;
        QString log;
        QString script;

        explicit Fixture(const QJsonObject &scriptObject = {}) {
            QVERIFY(dir.isValid());
            env.set("XDG_DATA_HOME", dir.filePath("data"));
            log = dir.filePath("llama.log");
            script = dir.filePath("script.json");
            QVERIFY(writeLlamaScript(script, scriptObject));
            QDir().mkpath(dir.filePath("bin"));
            const QString bin = fakeLlamaWith(dir.filePath("bin"), {{"FAKE_LLAMA_LOG", log}, {"FAKE_LLAMA_SCRIPT", script}});
            QVERIFY(!bin.isEmpty());
            env.set("CANDEIA_LLAMA_SERVER", bin);
        }
        QJsonObject started() const {
            for (const QJsonObject &line : llamaLog(log))
                if (line.contains("start"))
                    return line.value("start").toObject();
            return {};
        }
        int starts() const {
            int count = 0;
            for (const QJsonObject &line : llamaLog(log))
                count += line.contains("start") ? 1 : 0;
            return count;
        }
    };

    static void acquire(LlamaHost &host, const LocalModel &model, QObject *owner, Answer *answer) {
        host.acquire(model, owner, [answer](const LlamaReady &ready) {
            answer->done = true;
            answer->ready = ready;
        });
    }

private slots:
    // ---- What does not need a program ----

    void theBuildIsReadFromWhatTheRealProgramPrints() {
        QCOMPARE(LlamaHost::buildOf("version: 1.2.0-dev (build 13368, commit 7b923e60a)\nbuilt with GNU for Linux x86_64"), 13368);
        QCOMPARE(LlamaHost::buildOf("version: 13368 (7b923e60a)"), -1);
        QCOMPARE(LlamaHost::buildOf(""), -1);
    }

    void theProgramGetsOnlyTheEnvironmentTheAllowlistLetsThrough() {
        QProcessEnvironment app;
        app.insert("PATH", "/usr/bin");
        app.insert("HOME", "/home/x");
        app.insert("LC_ALL", "C");
        app.insert("CUDA_VISIBLE_DEVICES", "0");
        app.insert("GGML_VK_VISIBLE_DEVICES", "0");
        app.insert("XDG_DATA_HOME", "/data");
        app.insert("XDG_RUNTIME_DIR", "/run/user/1000");
        app.insert("LLAMA_ARG_HOST", "0.0.0.0");   // would change the address
        app.insert("LLAMA_ARG_API_KEY", "weak");    // would change the key
        app.insert("LLAMA_ARG_WEBUI", "1");         // would bring the web interface back
        app.insert("LLAMA_API_KEY", "from the shell");
        app.insert("TOKEN_EXPORTED_IN_THE_SHELL", "secret");
        app.insert("ANOTHER_SECRET_IN_THE_SHELL", "secret");
        app.insert("HTTPS_PROXY", "http://proxy");
        const QProcessEnvironment given = LlamaHost::environmentFor(app, "thekey");
        QStringList names = given.keys();
        names.sort();
        QCOMPARE(names, (QStringList{"CUDA_VISIBLE_DEVICES", "GGML_VK_VISIBLE_DEVICES", "HOME", "LC_ALL", "LLAMA_API_KEY", "PATH",
                                     "XDG_DATA_HOME"}));
        QCOMPARE(given.value("LLAMA_API_KEY"), QString("thekey")); // the app's own, never the one of the shell
    }

    void theArgumentsBindTheLoopbackWithOneSlotNoWebInterfaceAndNeverTheKey() {
        const LocalModel model = LocalModels::all().first();
        const QStringList args = LlamaHost::argumentsFor(model, "/m/model.gguf", 41234);
        auto value = [&args](const QString &name) { return args.value(args.indexOf(name) + 1); };
        QCOMPARE(value("-m"), QString("/m/model.gguf"));
        QCOMPARE(value("--host"), QString("127.0.0.1"));
        QCOMPARE(value("--port"), QString("41234"));
        QCOMPARE(value("-np"), QString("1"));
        QCOMPARE(value("-c"), QString::number(model.contextTokens));
        QVERIFY(args.contains("--no-webui"));
        QVERIFY(args.contains("--jinja"));
        for (const QString &arg : args)
            QVERIFY2(!arg.contains("key", Qt::CaseInsensitive), qPrintable(arg));
    }

    void anExitIsAMemoryProblemOnlyWhenTheProgramSaysSoOrTheKernelKilledIt() {
        using E = QProcess;
        QCOMPARE(LlamaHost::classifyExit("llama_init_from_model: failed to initialize the context: std::bad_alloc", 1, E::NormalExit),
                 QString("memory"));
        QCOMPARE(LlamaHost::classifyExit("ggml_backend_cuda_buffer_type_alloc_buffer: allocating 9000 MiB on device 0: cudaMalloc failed: out of memory",
                                         1, E::NormalExit),
                 QString("memory"));
        QCOMPARE(LlamaHost::classifyExit("", SIGKILL, E::CrashExit), QString("memory"));
        QCOMPARE(LlamaHost::classifyExit("error: failed to load model", 1, E::NormalExit), QString("process"));
        QCOMPARE(LlamaHost::classifyExit("", SIGSEGV, E::CrashExit), QString("process"));
    }

    void whatIsShownOfTheProgramsWordsHasNoFolderAndNoClock() {
        const QString text = LlamaHost::tidy("0.00.016.101 E llama_model_load: error loading model: /home/someone/models/x.gguf\n"
                                              "\n"
                                              "0.00.016.200 E exiting due to model loading error\n");
        QVERIFY(!text.contains("/home"));
        QVERIFY(!text.contains("someone"));
        QVERIFY(!text.contains("0.00.016"));
        QVERIFY(text.contains("exiting due to model loading error"));
        QVERIFY(LlamaHost::tidy(QString(2000, 'a')).size() <= 300);
    }

    // ---- The program of this computer ----

    void withNoProgramTheSetupIsMissing() {
        Fixture f;
        f.env.set("CANDEIA_LLAMA_SERVER", f.dir.filePath("none/llama-server"));
        LlamaHost host;
        AgentSetup got{AgentSetup::Ready, {}};
        bool done = false;
        host.checkSetup([&](const AgentSetup &setup) {
            got = setup;
            done = true;
        });
        QTRY_VERIFY(done);
        QCOMPARE(got.state, AgentSetup::Missing);
    }

    void aProgramInstalledWithTheWindowOpenIsSeenWithoutStartingTheAppAgain() {
        Fixture f({{"version", LocalModels::kMinServerBuild}});
        const QString installed = qEnvironmentVariable("CANDEIA_LLAMA_SERVER");
        f.env.set("CANDEIA_LLAMA_SERVER", f.dir.filePath("none/llama-server"));
        LlamaHost host;
        auto state = [&host] {
            AgentSetup got{AgentSetup::NotLoggedIn, {}};
            bool done = false;
            host.checkSetup([&](const AgentSetup &setup) {
                got = setup;
                done = true;
            });
            QTest::qWaitFor([&] { return done; }, 10000);
            return got.state;
        };
        QCOMPARE(state(), AgentSetup::Missing);
        f.env.set("CANDEIA_LLAMA_SERVER", installed);
        QCOMPARE(state(), AgentSetup::Ready);
    }

    void aBuildBelowTheFloorIsNotUsedAndTheSetupSaysWhich() {
        Fixture f({{"version", 11000}});
        LlamaHost host;
        AgentSetup got;
        bool done = false;
        host.checkSetup([&](const AgentSetup &setup) {
            got = setup;
            done = true;
        });
        QTRY_VERIFY_WITH_TIMEOUT(done, 10000);
        QCOMPARE(got.state, AgentSetup::Unsupported);
        QCOMPARE(got.version, QString("11000"));
    }

    // ---- Which program: the person's, else the one the app set up (ticket #531) ----

    // A fake `llama-server` in `<dir>/<name>/llama-server` that says this build and these devices; its log is `<dir>/<name>.log`.
    static QString fakeIn(const QTemporaryDir &dir, const QString &name, int version, const QString &devices = {}) {
        QDir().mkpath(dir.filePath(name));
        const QString script = dir.filePath(name + ".json");
        QJsonObject object{{"version", version}};
        if (!devices.isEmpty())
            object["devices"] = devices;
        if (!writeLlamaScript(script, object))
            return {};
        return fakeLlamaWith(dir.filePath(name), {{"FAKE_LLAMA_LOG", dir.filePath(name + ".log")}, {"FAKE_LLAMA_SCRIPT", script}});
    }
    // Whether the app ran this fake at all (it only asks `--version` before it starts anything).
    static bool ran(const QTemporaryDir &dir, const QString &name) { return QFileInfo::exists(dir.filePath(name + ".log.probes")); }
    static AgentSetup setupOf(LlamaHost &host) {
        AgentSetup got{AgentSetup::NotLoggedIn, {}};
        bool done = false;
        host.checkSetup([&](const AgentSetup &setup) {
            got = setup;
            done = true;
        });
        QTest::qWaitFor([&] { return done; }, 15000);
        return got;
    }

    void theProgramOfThePathWinsWhenItServes() {
        QTemporaryDir dir;
        EnvGuard env;
        qunsetenv("CANDEIA_LLAMA_SERVER");
        const QString onPath = fakeIn(dir, "path", 13368);
        const QString own = fakeIn(dir, "own", 13368);
        env.set("PATH", QFileInfo(onPath).absolutePath() + ":/usr/bin:/bin");
        LlamaHost host;
        host.setAppProgram([own] { return own; });
        QCOMPARE(host.candidates().size(), qsizetype(2));
        QCOMPARE(setupOf(host).state, AgentSetup::Ready);
        QCOMPARE(host.program(), onPath);
        QCOMPARE(host.programSource(), QString("path"));
        QCOMPARE(host.programBuild(), 13368);
        QVERIFY(!ran(dir, "own")); // the app's package was never even asked
    }

    void aProgramOfThePathBelowTheFloorGivesWayToTheOneTheAppSetUp() {
        QTemporaryDir dir;
        EnvGuard env;
        qunsetenv("CANDEIA_LLAMA_SERVER");
        const QString onPath = fakeIn(dir, "path", 11000);
        const QString own = fakeIn(dir, "own", 13368);
        env.set("PATH", QFileInfo(onPath).absolutePath() + ":/usr/bin:/bin");
        LlamaHost host;
        host.setAppProgram([own] { return own; });
        QSignalSpy changed(&host, &LlamaHost::programChanged);
        const AgentSetup setup = setupOf(host);
        QCOMPARE(setup.state, AgentSetup::Ready);
        QCOMPARE(host.program(), own);
        QCOMPARE(host.programSource(), QString("app"));
        QCOMPARE(changed.count(), 1);
    }

    void withNoProgramOnThePathTheOneTheAppSetUpIsUsed() {
        QTemporaryDir dir;
        EnvGuard env;
        qunsetenv("CANDEIA_LLAMA_SERVER");
        const QString own = fakeIn(dir, "own", 13368);
        QDir().mkpath(dir.filePath("empty"));
        env.set("PATH", dir.filePath("empty") + ":/usr/bin:/bin");
        LlamaHost host;
        host.setAppProgram([own] { return own; });
        QCOMPARE(setupOf(host).state, AgentSetup::Ready);
        QCOMPARE(host.programSource(), QString("app"));
    }

    void withNoneThatServesTheSetupSaysWhichProblemTheFirstOneHas() {
        QTemporaryDir dir;
        EnvGuard env;
        qunsetenv("CANDEIA_LLAMA_SERVER");
        const QString onPath = fakeIn(dir, "path", 11000);
        env.set("PATH", QFileInfo(onPath).absolutePath() + ":/usr/bin:/bin");
        LlamaHost host;
        host.setAppProgram([] { return QString(); });
        const AgentSetup old = setupOf(host);
        QCOMPARE(old.state, AgentSetup::Unsupported);
        QCOMPARE(old.version, QString("11000"));
        QVERIFY(host.program().isEmpty());
        // And with nothing at all: missing.
        QDir().mkpath(dir.filePath("empty"));
        env.set("PATH", dir.filePath("empty") + ":/usr/bin:/bin");
        QCOMPARE(setupOf(host).state, AgentSetup::Missing);
    }

    void aPackageSetUpAfterTheCheckIsFoundOnceTheAppIsToldToLookAgain() {
        QTemporaryDir dir;
        EnvGuard env;
        qunsetenv("CANDEIA_LLAMA_SERVER");
        QDir().mkpath(dir.filePath("empty"));
        env.set("PATH", dir.filePath("empty") + ":/usr/bin:/bin");
        QString own;
        LlamaHost host;
        host.setAppProgram([&own] { return own; });
        QCOMPARE(setupOf(host).state, AgentSetup::Missing);
        own = fakeIn(dir, "own", 13368);
        host.forgetProgram();
        QCOMPARE(setupOf(host).state, AgentSetup::Ready);
        QCOMPARE(host.program(), own);
        // A program that served stays the one until it is forgotten: the answer is not read again for every message.
        QFile probes(dir.filePath("own.log.probes"));
        QVERIFY(probes.open(QIODevice::ReadOnly));
        const QByteArray before = probes.readAll();
        probes.close();
        QCOMPARE(setupOf(host).state, AgentSetup::Ready);
        QVERIFY(probes.open(QIODevice::ReadOnly));
        QCOMPARE(probes.readAll(), before);
    }

    void theVariableNamesTheProgramAndNothingElseIsLookedAt() {
        QTemporaryDir dir;
        EnvGuard env;
        const QString chosen = fakeIn(dir, "chosen", 13368);
        const QString onPath = fakeIn(dir, "path", 13368);
        env.set("CANDEIA_LLAMA_SERVER", chosen);
        env.set("PATH", QFileInfo(onPath).absolutePath() + ":/usr/bin:/bin");
        LlamaHost host;
        host.setAppProgram([onPath] { return onPath; });
        QCOMPARE(host.candidates().size(), qsizetype(1));
        QCOMPARE(setupOf(host).state, AgentSetup::Ready);
        QCOMPARE(host.programSource(), QString("env"));
        QCOMPARE(host.program(), chosen);
        QVERIFY(!ran(dir, "path"));
    }

    void theDevicesAreAskedOnlyOfTheProgramThatServes() {
        QTemporaryDir dir;
        EnvGuard env;
        const QString text = "  Vulkan0: AMD Radeon RX 6600 (RADV NAVI23) (8192 MiB, 7252 MiB free)\n";
        env.set("CANDEIA_LLAMA_SERVER", fakeIn(dir, "chosen", 13368, text));
        LlamaHost host;
        QString got;
        bool done = false;
        host.listDevices([&](const QString &devices) {
            got = devices;
            done = true;
        });
        QTRY_VERIFY_WITH_TIMEOUT(done, 15000);
        QVERIFY(got.contains("Vulkan0: AMD Radeon RX 6600"));
        // A program that does not serve is never asked.
        env.set("CANDEIA_LLAMA_SERVER", fakeIn(dir, "old", 11000, text));
        LlamaHost other;
        done = false;
        other.listDevices([&](const QString &devices) {
            got = devices;
            done = true;
        });
        QTRY_VERIFY_WITH_TIMEOUT(done, 15000);
        QVERIFY(got.isEmpty());
        QFile probes(dir.filePath("old.log.probes"));
        QVERIFY(probes.open(QIODevice::ReadOnly));
        QVERIFY2(!probes.readAll().contains("--list-devices"), "asked an old program");
    }

    void aBuildAtTheFloorIsReady() {
        Fixture f({{"version", LocalModels::kMinServerBuild}});
        LlamaHost host;
        AgentSetup got;
        bool done = false;
        host.checkSetup([&](const AgentSetup &setup) {
            got = setup;
            done = true;
        });
        QTRY_VERIFY_WITH_TIMEOUT(done, 10000);
        QCOMPARE(got.state, AgentSetup::Ready);
    }

    // ---- Starting it ----

    void itStartsOnTheLoopbackBehindAKeyThatIsNotInTheArgumentsAndInAnEnvironmentWithNoSecrets() {
        Fixture f({{"reasoning_effort_levels", QJsonArray{"low", "high"}}});
        f.env.set("LLAMA_ARG_HOST", "0.0.0.0");
        f.env.set("LLAMA_ARG_API_KEY", "weak");
        f.env.set("CANDEIA_TEST_SECRET_TOKEN", "secret");
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        LlamaHost host;
        host.setPollInterval(50);
        QObject owner;
        Answer answer;
        acquire(host, model, &owner, &answer);
        QTRY_VERIFY_WITH_TIMEOUT(answer.done, 10000);
        QVERIFY2(answer.ready.ok, qPrintable(answer.ready.kind + " " + answer.ready.detail));
        QCOMPARE(answer.ready.model, model.id);
        QCOMPARE(answer.ready.contextTokens, model.contextTokens); // what the server says it opened
        QCOMPARE(answer.ready.efforts, (QStringList{"low", "high"}));
        QCOMPARE(host.leases(), 1);

        const QJsonObject start = f.started();
        const QStringList argv = [&] {
            QStringList list;
            for (const QJsonValue &item : start.value("argv").toArray())
                list << item.toString();
            return list;
        }();
        QCOMPARE(argv.value(argv.indexOf("--host") + 1), QString("127.0.0.1"));
        QVERIFY(argv.contains("--no-webui"));
        QVERIFY(!start.value("keyInArgv").toBool());
        QVERIFY(start.value("keyInEnv").toBool());
        QStringList names;
        for (const QJsonValue &name : start.value("env").toArray())
            names << name.toString();
        QVERIFY(!names.contains("LLAMA_ARG_HOST"));
        QVERIFY(!names.contains("LLAMA_ARG_API_KEY"));
        QVERIFY(!names.contains("CANDEIA_TEST_SECRET_TOKEN"));
        QCOMPARE(start.value("ppid").toInteger(), QCoreApplication::applicationPid());
        host.release();
    }

    void aCallWithoutTheKeyIsRefusedAndTheHostsOwnCallsAreNot() {
        Fixture f;
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        LlamaHost host;
        host.setPollInterval(50);
        QObject owner;
        Answer answer;
        acquire(host, model, &owner, &answer);
        QTRY_VERIFY_WITH_TIMEOUT(answer.done && answer.ready.ok, 10000);

        QNetworkAccessManager other;
        other.setProxy(QNetworkProxy::NoProxy);
        QNetworkReply *bare = other.get(QNetworkRequest(QUrl(host.baseUrl() + "/props")));
        QTRY_VERIFY(bare->isFinished());
        QCOMPARE(bare->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt(), 401);
        bare->deleteLater();

        QNetworkReply *own = host.get("/props");
        QVERIFY(own);
        QTRY_VERIFY(own->isFinished());
        QCOMPARE(own->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt(), 200);
        own->deleteLater();
        QVERIFY(host.baseUrl().startsWith("http://127.0.0.1:"));
        host.release();
    }

    void theKeyIsOtherAtEveryStart() {
        Fixture f;
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        LlamaHost host;
        host.setPollInterval(50);
        QObject owner;
        QStringList seen;
        for (int round = 0; round < 2; ++round) {
            Answer answer;
            acquire(host, model, &owner, &answer);
            QTRY_VERIFY_WITH_TIMEOUT(answer.done && answer.ready.ok, 10000);
            QNetworkReply *reply = host.get("/props");
            QTRY_VERIFY(reply->isFinished());
            seen << QString::fromLatin1(reply->request().rawHeader("Authorization"));
            reply->deleteLater();
            host.release();
            host.stop();
            QTRY_VERIFY_WITH_TIMEOUT(!host.running() && host.pid() == 0, 10000);
        }
        QCOMPARE(f.starts(), 2);
        QVERIFY(seen.first().startsWith("Bearer "));
        QVERIFY(seen.first() != seen.last());
    }

    void whileTheModelLoadsTheHostSaysSoAndThenAnswers() {
        Fixture f({{"load_seconds", 0.8}});
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        LlamaHost host;
        host.setPollInterval(50);
        QObject owner;
        Answer answer;
        acquire(host, model, &owner, &answer);
        QTRY_VERIFY_WITH_TIMEOUT(host.loading(), 5000);
        QVERIFY(!answer.done);
        QTRY_VERIFY_WITH_TIMEOUT(answer.done, 10000);
        QVERIFY(answer.ready.ok);
        QVERIFY(!host.loading());
        host.release();
    }

    // ---- One at a time, and not for ever ----

    void anotherModelWaitsForTheLeaseAndThenTheFirstProgramIsGone() {
        Fixture f;
        const LocalModel first = *LocalModels::find("bonsai-2-9b");
        const LocalModel second = *LocalModels::find("gemma-4-e4b");
        QVERIFY(placeModel(first));
        QVERIFY(placeModel(second));
        LlamaHost host;
        host.setPollInterval(50);
        QObject a, b;
        Answer one, two;
        acquire(host, first, &a, &one);
        QTRY_VERIFY_WITH_TIMEOUT(one.done && one.ready.ok, 10000);
        const qint64 firstPid = host.pid();
        QVERIFY(alive(firstPid));

        acquire(host, second, &b, &two);
        QTest::qWait(400);
        QVERIFY(!two.done);          // the first is in use
        QVERIFY(alive(firstPid));    // and nothing was started beside it
        QCOMPARE(f.starts(), 1);

        host.release();
        QTRY_VERIFY_WITH_TIMEOUT(two.done && two.ready.ok, 15000);
        QCOMPARE(two.ready.model, second.id);
        QVERIFY(!alive(firstPid));
        QCOMPARE(f.starts(), 2);
        host.release();
    }

    void theProgramLeavesTheMemoryWhenNobodyUsesItAndIsStartedAgainByTheNextMessage() {
        Fixture f;
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        LlamaHost host;
        host.setPollInterval(50);
        host.setIdleTimeout(300);
        QObject owner;
        Answer one;
        acquire(host, model, &owner, &one);
        QTRY_VERIFY_WITH_TIMEOUT(one.done && one.ready.ok, 10000);
        const qint64 pid = host.pid();
        host.release();
        QTest::qWait(100);
        QVERIFY(alive(pid)); // not at once: a chat goes on after a pause
        QTRY_VERIFY_WITH_TIMEOUT(!alive(pid), 10000);
        QVERIFY(!host.running());

        Answer two;
        acquire(host, model, &owner, &two);
        QTRY_VERIFY_WITH_TIMEOUT(two.done && two.ready.ok, 10000);
        QVERIFY(host.pid() != pid);
        QCOMPARE(f.starts(), 2);
        host.release();
    }

    void aModelInUseIsNeverStoppedForIdleness() {
        Fixture f;
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        LlamaHost host;
        host.setPollInterval(50);
        host.setIdleTimeout(150);
        QObject owner;
        Answer one;
        acquire(host, model, &owner, &one);
        QTRY_VERIFY_WITH_TIMEOUT(one.done && one.ready.ok, 10000);
        const qint64 pid = host.pid();
        QTest::qWait(600);
        QVERIFY(alive(pid));
        host.release();
    }

    void theProgramDoesNotOutliveTheHost() {
        Fixture f;
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        qint64 pid = 0;
        {
            LlamaHost host;
            host.setPollInterval(50);
            QObject owner;
            Answer one;
            acquire(host, model, &owner, &one);
            QTRY_VERIFY_WITH_TIMEOUT(one.done && one.ready.ok, 10000);
            pid = host.pid();
            QVERIFY(alive(pid));
        }
        QTRY_VERIFY_WITH_TIMEOUT(!alive(pid), 10000);
    }

    // The kernel ends it when the app is killed, not only when the app ends well: the app is a process of its own here (this same
    // executable, run with --hold), killed with SIGKILL.
    void theProgramDiesWhenTheAppIsKilledWithoutAWord() {
        Fixture f;
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        QProcess app;
        app.setProgram(QCoreApplication::applicationFilePath());
        app.setArguments({"--hold"});
        app.setProcessChannelMode(QProcess::SeparateChannels);
        app.start();
        QVERIFY(app.waitForStarted(10000));
        QTRY_VERIFY_WITH_TIMEOUT(app.canReadLine() || app.waitForReadyRead(200), 20000);
        const qint64 pid = QString::fromUtf8(app.readLine()).trimmed().toLongLong();
        QVERIFY2(pid > 1, "the held app did not say the pid of the program");
        QVERIFY(alive(pid));
        ::kill(static_cast<pid_t>(app.processId()), SIGKILL);
        QVERIFY(app.waitForFinished(10000));
        QTRY_VERIFY_WITH_TIMEOUT(!alive(pid), 10000);
    }

    // ---- Why it could not open ----

    void aModelThatIsNotWholeOnTheDiskIsNeverStarted() {
        Fixture f;
        const LocalModel model = LocalModels::all().first(); // nothing placed
        LlamaHost host;
        QObject owner;
        Answer answer;
        acquire(host, model, &owner, &answer);
        QTRY_VERIFY(answer.done);
        QVERIFY(!answer.ready.ok);
        QCOMPARE(answer.ready.kind, QString("modelFile"));
        QCOMPARE(f.starts(), 0);
    }

    void aBuildTooOldForTheModelIsRefusedWithTheBuild() {
        Fixture f({{"version", 11000}});
        const LocalModel model = *LocalModels::find("bonsai-2-9b"); // its card asks for b11556
        QVERIFY(placeModel(model));
        LlamaHost host;
        QObject owner;
        Answer answer;
        acquire(host, model, &owner, &answer);
        QTRY_VERIFY_WITH_TIMEOUT(answer.done, 10000);
        QCOMPARE(answer.ready.kind, QString("version"));
        QCOMPARE(answer.ready.detail, QString("11000"));
        QCOMPARE(f.starts(), 0);
    }

    void aProgramThatCannotAllocateIsAMemoryProblem() {
        Fixture f({{"load_error", QJsonObject{{"stderr", "llama_init_from_model: failed to initialize the context: std::bad_alloc\n"}, {"code", 1}}}});
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        LlamaHost host;
        host.setPollInterval(50);
        QObject owner;
        Answer answer;
        acquire(host, model, &owner, &answer);
        QTRY_VERIFY_WITH_TIMEOUT(answer.done, 10000);
        QVERIFY(!answer.ready.ok);
        QCOMPARE(answer.ready.kind, QString("memory"));
        QVERIFY(!host.running());
    }

    void aProgramThatCrashesWhileLoadingIsAProcessProblemWithItsLastWords() {
        Fixture f({{"load_error", QJsonObject{{"stderr", "0.00.01.001 E something broke in /home/someone/x\n"}, {"code", 1}}}});
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        LlamaHost host;
        host.setPollInterval(50);
        QObject owner;
        Answer answer;
        acquire(host, model, &owner, &answer);
        QTRY_VERIFY_WITH_TIMEOUT(answer.done, 10000);
        QCOMPARE(answer.ready.kind, QString("process"));
        QVERIFY(answer.ready.detail.contains("something broke"));
        QVERIFY(!answer.ready.detail.contains("someone"));
    }

    void aProgramThatNeverFinishesLoadingIsStoppedAfterTheTimeLimit() {
        Fixture f({{"load_seconds", 60}});
        const LocalModel model = LocalModels::all().first();
        QVERIFY(placeModel(model));
        LlamaHost host;
        host.setPollInterval(50);
        host.setLoadTimeout(400);
        QObject owner;
        Answer answer;
        acquire(host, model, &owner, &answer);
        QTRY_VERIFY_WITH_TIMEOUT(answer.done, 10000);
        QCOMPARE(answer.ready.kind, QString("timeout"));
        QTRY_VERIFY_WITH_TIMEOUT(host.pid() == 0, 10000);
    }
};

int main(int argc, char **argv) {
    // The app that holds a model, for the test of a program left behind by an app that dies: it says the pid and waits to be killed.
    if (argc > 1 && QByteArray(argv[1]) == "--hold") {
        QCoreApplication app(argc, argv);
        LlamaHost host;
        host.setPollInterval(50);
        QObject owner;
        const LocalModel model = LocalModels::all().first();
        host.acquire(model, &owner, [&host](const LlamaReady &ready) {
            QTextStream out(stdout);
            out << (ready.ok ? host.pid() : 0) << "\n";
            out.flush();
        });
        return app.exec();
    }
    QCoreApplication app(argc, argv);
    LlamaHostTests tests;
    return QTest::qExec(&tests, argc, argv);
}
#include "llamahost_tests.moc"
