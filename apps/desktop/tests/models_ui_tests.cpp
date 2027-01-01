#include <QAccessible>
#include <QCryptographicHash>
#include <QDir>
#include <QFileInfo>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>
#include <memory>

#include "fileserverfake.h"
#include "llamafake.h"
#include "llamahost.h"
#include "localmodels.h"
#include "machinemodels.h"
#include "machinereporter.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const Project kDiario{"01PROJDIARIO", "diario", true};

QString hashOf(const QByteArray &body) {
    return QString::fromLatin1(QCryptographicHash::hash(body, QCryptographicHash::Sha256).toHex());
}

QByteArray bodyOf(int size, char seed) {
    QByteArray body(size, seed);
    for (int i = 0; i < size; ++i)
        body[i] = char(seed + (i * 7) % 61 + (i / 4096));
    return body;
}

LocalModel tiny(const QString &id, const QByteArray &body, const QString &base) {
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

struct EnvGuard {
    QHash<QString, QByteArray> before;
    QSet<QString> unset;
    void remember(const QString &name) {
        if (before.contains(name) || unset.contains(name))
            return;
        if (qEnvironmentVariableIsSet(name.toUtf8().constData()))
            before[name] = qgetenv(name.toUtf8().constData());
        else
            unset << name;
    }
    void set(const QString &name, const QString &value) {
        remember(name);
        qputenv(name.toUtf8().constData(), value.toUtf8());
    }
    void remove(const QString &name) {
        remember(name);
        qunsetenv(name.toUtf8().constData());
    }
    ~EnvGuard() {
        for (auto it = before.cbegin(); it != before.cend(); ++it)
            qputenv(it.key().toUtf8().constData(), it.value());
        for (const QString &name : std::as_const(unset))
            qunsetenv(name.toUtf8().constData());
    }
};

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

QString textOf(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return item ? item->property("text").toString() : QStringLiteral("<missing %1>").arg(name);
}

QString accessibleName(const Harness &h, const QString &name) {
    QAccessibleInterface *interface = QAccessible::queryAccessibleInterface(h.find(name));
    return interface ? interface->text(QAccessible::Name) : QStringLiteral("<no interface>");
}

// The window, signed in, with tiny files in place of the models of the catalog, a fake file server, and a program of this computer that
// is a fake `llama-server`. The real ModelLibrary and screen run; nothing goes to the internet.
struct Mv {
    EnvGuard env; // first: taken back last
    QTemporaryDir dir;
    // Before the harness is built: the library reads what is downloaded as it starts.
    const bool emptyData = (env.set("XDG_DATA_HOME", dir.filePath("data")), true);
    FakeFileServer server;
    QByteArray bodyA = bodyOf(180 * 1024, 'a');
    QByteArray bodyB = bodyOf(90 * 1024, 'k');
    std::unique_ptr<LocalModels::CatalogOverride> catalog;
    Harness h;

    Mv() {
        QDir().mkpath(dir.filePath("bin"));
        const QString script = dir.filePath("script.json");
        writeLlamaScript(script, QJsonObject{{"version", 13368}});
        env.set("CANDEIA_LLAMA_SERVER", fakeLlamaWith(dir.filePath("bin"), {{"FAKE_LLAMA_LOG", dir.filePath("llama.log")}, {"FAKE_LLAMA_SCRIPT", script}}));
        server.serve("/tiny-a/tiny-a.gguf", bodyA);
        server.serve("/tiny-b/tiny-b.gguf", bodyB);
        LocalModel huge = tiny("tiny-huge", bodyB, server.base());
        huge.bytes = 100LL << 30;
        catalog = std::make_unique<LocalModels::CatalogOverride>(
            QList<LocalModel>{tiny("tiny-a", bodyA, server.base()), tiny("tiny-b", bodyB, server.base()), huge});
        h.api.setProjects({kDiario});
    }
    void start() {
        QVERIFY(h.load());
        QVERIFY(h.signIn());
    }
    void open() {
        h.click(h.find("sidebarModels"));
        QTRY_VERIFY(laidOut(h, "modelsView"));
        QTRY_VERIFY(laidOut(h, "modelRow-tiny-a"));
    }
    QString state(const QString &id) const { return h.modelLibrary.modelOf(id).value("state").toString(); }
};

} // namespace

// The models screen in the real window (ticket #531, ADR 0091): reached from the left bar, what each row says, downloading, stopping,
// deleting with a confirmation, and the question before the program is set up. Over tiny files and a fake file server.
class ModelsUiTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void theScreenOpensFromTheLeftBarWithNoModelDownloadedAndEscClosesIt() {
        Mv m;
        m.start();
        QVERIFY(laidOut(m.h, "sidebarModels"));
        QVERIFY(!m.h.shown("modelsView"));
        m.open();
        QVERIFY(laidOut(m.h, "modelRow-tiny-b"));
        QVERIFY(laidOut(m.h, "modelRow-tiny-huge"));
        QCOMPARE(textOf(m.h, "modelsTitle"), QString("Models on this computer"));
        m.h.key(Qt::Key_Escape);
        QTRY_VERIFY(!m.h.shown("modelsView"));
        QVERIFY_NO_QML_WARNINGS(m.h);
    }

    void theCloseButtonClosesIt() {
        Mv m;
        m.start();
        m.open();
        m.h.click(m.h.find("modelsClose"));
        QTRY_VERIFY(!m.h.shown("modelsView"));
        m.open();
    }

    void eachRowSaysItsSizeAndWhetherItRunsWellOrSlowlyOrNot() {
        Mv m;
        m.start();
        m.open();
        QTRY_COMPARE(textOf(m.h, "modelState-tiny-a"), QString("0.0 GB, runs well"));
        QCOMPARE(textOf(m.h, "modelState-tiny-huge"), QString("107.4 GB, does not fit"));
        QVERIFY(laidOut(m.h, "modelDownload-tiny-a"));
        QVERIFY(!m.h.shown("modelDownload-tiny-huge")); // no action for what does not fit
        QCOMPARE(accessibleName(m.h, "modelDownload-tiny-a"), QString("Download Tiny tiny-a, 0.0 GB"));
        QVERIFY_NO_QML_WARNINGS(m.h);
    }

    void theButtonsAndTheTextStayInsideTheirRowAndTheCardInsideTheWindow() {
        Mv m;
        QVERIFY(placeModel(*LocalModels::find("tiny-b")));
        m.start();
        m.open();
        QTRY_VERIFY(laidOut(m.h, "modelUse-tiny-b"));
        QQuickItem *view = m.h.find("modelsView");
        auto inside = [&](const QString &name, const QString &container) {
            QQuickItem *item = m.h.find(name);
            QQuickItem *box = m.h.find(container);
            if (!item || !box || !item->isVisible())
                return false;
            const QRectF rect = item->mapRectToItem(box, QRectF(0, 0, item->width(), item->height()));
            return rect.left() >= -0.5 && rect.right() <= box->width() + 0.5 && rect.top() >= -0.5 && rect.bottom() <= box->height() + 0.5;
        };
        QVERIFY(inside("modelDownload-tiny-a", "modelRow-tiny-a"));
        QVERIFY(inside("modelState-tiny-a", "modelRow-tiny-a"));
        QVERIFY(inside("modelUse-tiny-b", "modelRow-tiny-b"));
        QVERIFY(inside("modelDelete-tiny-b", "modelRow-tiny-b"));
        QVERIFY(inside("modelState-tiny-b", "modelRow-tiny-b"));
        QVERIFY(inside("modelState-tiny-huge", "modelRow-tiny-huge"));
        QVERIFY(inside("modelsList", "modelsView"));
        QVERIFY(inside("modelRow-tiny-huge", "modelsView"));
        // The longest text of a row (the delete question) wraps inside it too.
        m.h.click(m.h.find("modelDelete-tiny-b"));
        QTRY_VERIFY(laidOut(m.h, "modelDeleteSure-tiny-b"));
        QVERIFY(inside("modelState-tiny-b", "modelRow-tiny-b"));
        QVERIFY(inside("modelDeleteSure-tiny-b", "modelRow-tiny-b"));
        QVERIFY(inside("modelDeleteCancel-tiny-b", "modelRow-tiny-b"));
        QVERIFY(view->width() > 0);
    }

    void downloadingShowsProgressStoppingStopsAndTheModelIsReadyWhenItIsWhole() {
        Mv m;
        FakeFileServer::Route route;
        route.body = m.bodyA;
        route.pieceBytes = 4096;
        route.pauseMs = 15;
        m.server.serve("/tiny-a/tiny-a.gguf", route);
        m.start();
        m.open();
        QTRY_VERIFY(laidOut(m.h, "modelDownload-tiny-a"));
        m.h.click(m.h.find("modelDownload-tiny-a"));
        QTRY_VERIFY_WITH_TIMEOUT(m.state("tiny-a") == "downloading" && m.h.modelLibrary.modelOf("tiny-a").value("downloadedBytes").toLongLong() > 0, 15000);
        QTRY_VERIFY(textOf(m.h, "modelState-tiny-a").startsWith("Downloading"));
        QTRY_VERIFY(laidOut(m.h, "modelProgress-tiny-a"));
        QTRY_VERIFY(laidOut(m.h, "modelStop-tiny-a")); // placed, not only created: a click goes where the button is
        QCOMPARE(accessibleName(m.h, "modelStop-tiny-a"), QString("Stop downloading Tiny tiny-a"));
        // The same button all along: one made again at each step of the progress would lose the click between press and release.
        const QPointer<QQuickItem> button = m.h.find("modelStop-tiny-a");
        const qint64 before = m.h.modelLibrary.modelOf("tiny-a").value("downloadedBytes").toLongLong();
        QTRY_VERIFY(m.h.modelLibrary.modelOf("tiny-a").value("downloadedBytes").toLongLong() > before + 8192);
        QVERIFY(button && button == m.h.find("modelStop-tiny-a"));
        m.h.click(m.h.find("modelStop-tiny-a"));
        QCOMPARE(m.state("tiny-a"), QString("notDownloaded"));
        QTRY_COMPARE(textOf(m.h, "modelState-tiny-a"), QString("0.0 GB, runs well"));
        QVERIFY(!m.h.shown("modelStop-tiny-a"));

        m.server.serve("/tiny-a/tiny-a.gguf", m.bodyA);
        QTRY_VERIFY(laidOut(m.h, "modelDownload-tiny-a")); // the button is back before it is pressed
        m.h.click(m.h.find("modelDownload-tiny-a"));
        QTRY_COMPARE_WITH_TIMEOUT(m.state("tiny-a"), QString("ready"), 15000);
        QTRY_COMPARE(textOf(m.h, "modelState-tiny-a"), QString("0.0 GB, ready"));
        QVERIFY(laidOut(m.h, "modelUse-tiny-a"));
        QVERIFY(laidOut(m.h, "modelDelete-tiny-a"));
        QVERIFY(LocalModels::isDownloaded(*LocalModels::find("tiny-a")));
        QVERIFY_NO_QML_WARNINGS(m.h);
    }

    void aModelThatIsReadyShowsInTheNewChatWithoutRestartingTheApp() {
        Mv m;
        m.start();
        // Nobody has a model: the new chat dialog says how to get one.
        m.h.workspace.setNewChatOpen(true);
        QTRY_VERIFY(laidOut(m.h, "newChatModels"));
        m.h.click(m.h.find("newChatModelsOpen"));
        QTRY_VERIFY(laidOut(m.h, "modelsView"));
        QTRY_VERIFY(!m.h.shown("newChat"));
        QTRY_VERIFY(laidOut(m.h, "modelDownload-tiny-a"));
        m.h.click(m.h.find("modelDownload-tiny-a"));
        QTRY_COMPARE_WITH_TIMEOUT(m.state("tiny-a"), QString("ready"), 20000);

        m.h.workspace.setNewChatOpen(true);
        QTRY_VERIFY(laidOut(m.h, "newChat"));
        QVERIFY(!m.h.shown("newChatModels"));
        QVERIFY_NO_QML_WARNINGS(m.h);
    }

    // `main.cpp` reads the model options again on this: the server offers a model of this computer only after it was told of it.
    void theReporterSaysWhenTheServerWasToldOfAnotherSetOfReadyModels() {
        Mv m;
        m.start();
        MachineReporter reporter(&m.h.api, &m.h.session, &m.h.settings, {"mesa", "me", "0.4.0"}, {});
        MachineModels models(&m.h.modelLibrary);
        QSignalSpy told(&reporter, &MachineReporter::modelsTold);
        reporter.setSoonInterval(10);
        reporter.setHeartbeatInterval(40);
        reporter.setModels(&models);
        QTRY_COMPARE(told.count(), 1); // the first report of the session
        const int reports = int(m.h.api.machineReports().size());
        QTRY_VERIFY(int(m.h.api.machineReports().size()) > reports + 2);
        QCOMPARE(told.count(), 1); // a beat with the same models says nothing

        m.open(); // the screen looks at the program, which a download waits for
        QTRY_COMPARE(m.h.modelLibrary.program().value("state").toString(), QString("ready"));
        QCOMPARE(m.h.modelLibrary.download("tiny-a"), ModelLibrary::Answer::Accepted);
        QTRY_COMPARE_WITH_TIMEOUT(m.state("tiny-a"), QString("ready"), 20000);
        QTRY_COMPARE(told.count(), 2);
        m.h.modelLibrary.remove("tiny-a");
        QTRY_COMPARE(told.count(), 3);
    }

    void theScreenSaysInUseWhileAChatAnswersAndLetsGoWhenItEndsWithoutBeingReopened() {
        Mv m;
        const LocalModel model = *LocalModels::find("tiny-a");
        QVERIFY(placeModel(model));
        m.start();
        m.open();
        QTRY_VERIFY(laidOut(m.h, "modelDelete-tiny-a"));
        QVERIFY(m.h.find("modelDelete-tiny-a")->isEnabled());
        QObject owner;
        bool done = false;
        m.h.modelHost.acquire(model, &owner, [&](const LlamaReady &) { done = true; });
        QTRY_VERIFY_WITH_TIMEOUT(done, 20000);
        QTRY_VERIFY(!m.h.find("modelDelete-tiny-a")->isEnabled()); // a turn is answering: it cannot be deleted
        QVERIFY(m.h.modelLibrary.modelOf("tiny-a").value("inUse").toBool());
        m.h.modelHost.release();
        QTRY_VERIFY(m.h.find("modelDelete-tiny-a")->isEnabled()); // no new opening of the screen was needed
        QVERIFY(!m.h.modelLibrary.modelOf("tiny-a").value("inUse").toBool());
        QVERIFY_NO_QML_WARNINGS(m.h);
    }

    // ADR 0107: "Chat" opens a new conversation of the Assistant with that model chosen.
    void theChatButtonOfAReadyModelOpensAnAssistantChatWithThatModel() {
        Mv m;
        QVERIFY(placeModel(*LocalModels::find("tiny-a")));
        m.start();
        m.open();
        QTRY_VERIFY(laidOut(m.h, "modelUse-tiny-a"));
        m.h.click(m.h.find("modelUse-tiny-a"));
        QTRY_VERIFY(!m.h.shown("modelsView"));
        QTRY_VERIFY(laidOut(m.h, "newChat"));
        QVERIFY(!m.h.shown("newChatModels")); // a model is there now
        QCOMPARE(textOf(m.h, "newChatModel"), QString("The Assistant answers with Tiny tiny-a, which runs on this computer."));
        QTRY_VERIFY(laidOut(m.h, "newChatProject-0"));
        m.h.click(m.h.find("newChatStart"));
        QTRY_VERIFY(!m.h.shown("newChat"));
        QTRY_VERIFY(m.h.find("composerInput")->hasActiveFocus());
        m.h.type("oi");
        m.h.key(Qt::Key_Return);
        QTRY_COMPARE(m.h.api.callCount("sendRequest"), 1);
        QVariantMap sent;
        for (const FakeApiClient::Call &call : m.h.api.calls())
            if (call.method == "sendRequest")
                sent = call.args;
        QCOMPARE(sent.value("route").toString(), QString("steps"));
        QCOMPARE(sent.value("model").toMap().value("provider").toString(), QString("machine-00000000-0000-4000-8000-0000000000aa"));
        QCOMPARE(sent.value("model").toMap().value("model").toString(), QString("tiny-a"));

        // Opened again by hand, the dialog asks for no model.
        m.h.workspace.setNewChatOpen(true);
        QTRY_VERIFY(laidOut(m.h, "newChat"));
        QVERIFY(!m.h.shown("newChatModel"));
        QVERIFY_NO_QML_WARNINGS(m.h);
    }

    void aDownloadedModelWithNoProgramOffersToSetItUp() {
        Mv m;
        QVERIFY(placeModel(*LocalModels::find("tiny-a")));
        QDir().mkpath(m.dir.filePath("empty"));
        m.env.remove("CANDEIA_LLAMA_SERVER");
        m.env.set("PATH", m.dir.filePath("empty"));
        m.start();
        m.open();
        QTRY_VERIFY(laidOut(m.h, "modelsProgram"));
        QVERIFY(textOf(m.h, "modelsProgramText").startsWith("The models downloaded here need the llama.cpp program to answer."));
        QVERIFY(laidOut(m.h, "modelsProgramOk"));
        QVERIFY(!m.h.shown("modelsProgramNo")); // nothing was asked, so there is nothing to drop
        QVERIFY(m.server.requests().isEmpty());
    }

    void deletingAsksFirstAndFreesTheModelOnlyAfterTheOk() {
        Mv m;
        const LocalModel *model = LocalModels::find("tiny-a");
        QVERIFY(placeModel(*model));
        m.start();
        m.open();
        m.h.click(m.h.find("modelDelete-tiny-a"));
        QTRY_VERIFY(laidOut(m.h, "modelDeleteSure-tiny-a"));
        QCOMPARE(textOf(m.h, "modelState-tiny-a"), QString("Delete Tiny tiny-a and free 0.0 GB?"));
        QVERIFY(!m.h.shown("modelDelete-tiny-a"));
        QVERIFY(LocalModels::isDownloaded(*model)); // asked, nothing deleted yet
        m.h.click(m.h.find("modelDeleteCancel-tiny-a"));
        QTRY_VERIFY(laidOut(m.h, "modelDelete-tiny-a"));
        QVERIFY(LocalModels::isDownloaded(*model));

        m.h.click(m.h.find("modelDelete-tiny-a"));
        QTRY_VERIFY(laidOut(m.h, "modelDeleteSure-tiny-a"));
        m.h.click(m.h.find("modelDeleteSure-tiny-a"));
        QTRY_VERIFY(!LocalModels::isDownloaded(*model));
        QVERIFY(!QFileInfo::exists(QFileInfo(LocalModels::pathOf(*model)).absolutePath()));
        QTRY_VERIFY(laidOut(m.h, "modelDownload-tiny-a"));
        QVERIFY_NO_QML_WARNINGS(m.h);
    }

    void withoutAProgramThePersonIsAskedBeforeAnythingIsDownloadedAndSayingNoDropsTheAsk() {
        Mv m;
        QDir().mkpath(m.dir.filePath("empty"));
        m.env.remove("CANDEIA_LLAMA_SERVER");
        m.env.set("PATH", m.dir.filePath("empty"));
        m.start();
        m.open();
        QTRY_COMPARE(m.h.modelLibrary.program().value("state").toString(), QString("missing"));
        QVERIFY(!m.h.shown("modelsProgram"));
        QTRY_VERIFY(laidOut(m.h, "modelDownload-tiny-a"));
        m.h.click(m.h.find("modelDownload-tiny-a"));
        QTRY_VERIFY(laidOut(m.h, "modelsProgram"));
        QVERIFY(textOf(m.h, "modelsProgramText").startsWith("To run Tiny tiny-a this computer needs the llama.cpp program."));
        QVERIFY(textOf(m.h, "modelsProgramText").contains("MB"));
        QVERIFY(laidOut(m.h, "modelsProgramOk"));
        QTest::qWait(300);
        QVERIFY(m.server.requests().isEmpty()); // nothing was asked of the internet before the ok
        QCOMPARE(textOf(m.h, "modelState-tiny-a"), QString("Waiting for its turn"));

        m.h.click(m.h.find("modelsProgramNo"));
        QTRY_VERIFY(!m.h.shown("modelsProgram"));
        QTRY_COMPARE(textOf(m.h, "modelState-tiny-a"), QString("0.0 GB, runs well"));
        QVERIFY(m.server.requests().isEmpty());
    }

    void theOkStartsTheSetUpAndAProgramThatCannotBeFetchedIsToldPlainlyWithAWayToTryAgain() {
        Mv m;
        QDir().mkpath(m.dir.filePath("empty"));
        m.env.remove("CANDEIA_LLAMA_SERVER");
        m.env.set("PATH", m.dir.filePath("empty"));
        m.start();
        m.open();
        QTRY_COMPARE(m.h.modelLibrary.program().value("state").toString(), QString("missing"));
        QTRY_VERIFY(laidOut(m.h, "modelDownload-tiny-a"));
        m.h.click(m.h.find("modelDownload-tiny-a"));
        QTRY_VERIFY(laidOut(m.h, "modelsProgramOk"));
        m.h.click(m.h.find("modelsProgramOk"));
        // The test's package link is a port nobody listens on: it fails, and says so.
        QTRY_COMPARE_WITH_TIMEOUT(m.h.modelLibrary.program().value("state").toString(), QString("failed"), 20000);
        QTRY_COMPARE(textOf(m.h, "modelsProgramText"), QString("The connection failed. Continue when it is back."));
        QVERIFY(laidOut(m.h, "modelsProgramOk"));
        QCOMPARE(accessibleName(m.h, "modelsProgramOk"), QString("Try again"));
        QVERIFY(m.server.requests().isEmpty());
        QVERIFY_NO_QML_WARNINGS(m.h);
    }
};

QTEST_MAIN(ModelsUiTests)
#include "models_ui_tests.moc"
