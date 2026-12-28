#include <QBuffer>
#include <QFileInfo>
#include <QImage>
#include <QJsonArray>
#include <QJsonDocument>
#include <QQuickItem>
#include <QQuickWindow>
#include <QtTest>

#include "llamafake.h"
#include "llamahost.h"
#include "localchatstore.h"
#include "localmodelclient.h"
#include "localmodels.h"
#include "machineprograms.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const Project kCasa{"01PROJCASA", "Casa", false, "pentagon", 196};
const Project kDiario{"01PROJDIARIO", "diario", true};

QString textOf(QQuickItem *from, const QString &name) {
    QQuickItem *found = testsupport::item(from, name);
    return found ? found->property("text").toString() : QStringLiteral("<missing %1>").arg(name);
}

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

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

QJsonObject turnOf(const QStringList &chunks, double delay = 0) {
    QJsonArray pieces;
    for (const QString &chunk : chunks)
        pieces << chunk;
    return {{"chunks", pieces}, {"delay", delay}};
}

// The window, signed in, and the models of this computer replaced by the fake `llama-server` that plays a script. The real
// LlamaHost, LocalModelClient and LocalModelSession run; only the program and the model files (sparse, with the mark) are made up.
struct Lm {
    EnvGuard env; // first: it is taken back last
    LlamaHost host;
    LocalModelClient client;
    Harness h;
    QString log;
    QString script;

    explicit Lm(const QJsonObject &scriptObject = {}, const QStringList &models = {"bonsai-2-9b", "gemma-4-e4b"}) : client(&host) {
        env.set("XDG_DATA_HOME", h.dir.filePath("data"));
        log = h.dir.filePath("llama.log");
        script = h.dir.filePath("script.json");
        writeLlamaScript(script, scriptObject);
        QDir().mkpath(h.dir.filePath("bin"));
        env.set("CANDEIA_LLAMA_SERVER", fakeLlamaWith(h.dir.filePath("bin"), {{"FAKE_LLAMA_LOG", log}, {"FAKE_LLAMA_SCRIPT", script}}));
        for (const QString &id : models)
            placeModel(*LocalModels::find(id));
        host.setPollInterval(50);
        h.api.setProjects({kDiario, kCasa});
        h.chat.setPollInterval(20);
        h.chat.setAgentClient(&client);
    }
    void start() {
        QVERIFY(h.load());
        QVERIFY(h.signIn());
    }
    // The flow of a project with no folder, with the model of this computer chosen in it, and its start button pressed.
    void open(const QString &model = "bonsai-2-9b", const Project &project = kDiario, bool waitForIdle = true) {
        QVERIFY(h.claudeOpen.openForProjectWithoutFolder(project));
        QTRY_VERIFY(laidOut(h, "openFolderStart"));
        QTRY_VERIFY(laidOut(h, "openFolderProgram-local-model"));
        h.click(h.find("openFolderProgram-local-model"));
        QCOMPARE(h.claudeOpen.program(), QString("local-model"));
        QTRY_VERIFY(laidOut(h, "openFolderModel-" + model));
        h.click(h.find("openFolderModel-" + model));
        QCOMPARE(h.claudeOpen.model(), model);
        h.click(h.find("openFolderStart"));
        // The check of the program runs first, and the composer waits for it: the session is idle when it is done.
        if (waitForIdle)
            QTRY_COMPARE_WITH_TIMEOUT(h.chat.activeClaude().value("live").toString(), QString("idle"), 10000);
    }
    void send(const QString &text) {
        QTRY_VERIFY(laidOut(h, "composerInput"));
        h.click(h.find("composerInput"));
        h.type(text);
        h.key(Qt::Key_Return);
    }
    QVariantMap lastTurn() const { return h.chat.activeTurns().isEmpty() ? QVariantMap() : h.chat.activeTurns().last().toMap(); }
    QList<QJsonObject> lines() const { return llamaLog(log); }
    // The bodies of the chat completions the app sent.
    QList<QJsonObject> completions() const {
        QList<QJsonObject> out;
        for (const QJsonObject &line : lines()) {
            const QJsonObject request = line.value("request").toObject();
            if (request.value("path").toString() == "/v1/chat/completions")
                out << request.value("body").toObject();
        }
        return out;
    }
    int aborted() const {
        int count = 0;
        for (const QJsonObject &line : lines())
            count += line.value("aborted").toBool() ? 1 : 0;
        return count;
    }
    QStringList statuses() const {
        QStringList out;
        for (const FakeApiClient::LocalReport &report : h.api.localReports())
            for (const LocalTurnReport &turn : report.report.turns)
                out << turn.status;
        return out;
    }
};

} // namespace

// A chat with a model that runs on this computer (ticket #530, ADR 0091), in the real window, over a fake `llama-server`: choosing the
// model when the chat opens, the answer arriving gradually, stopping and writing again, the history kept and taken up again, what
// does not fit the context, and each way the program can fail. The models of the catalog are never loaded: the files are empty.
class LocalModelUiTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    // ---- Choosing it ----

    void theNewChatOfAProjectWithNoFolderOffersTheServerFirstAndTheModelsOfThisComputer() {
        Lm l;
        l.start();
        QVERIFY(l.h.claudeOpen.openForProjectWithoutFolder(kDiario));
        QTRY_VERIFY(laidOut(l.h, "openFolderStart"));
        QCOMPARE(l.h.claudeOpen.program(), QString("server")); // as it always was: nothing changes until the person picks a model
        QStringList ids;
        for (const QVariant &program : l.h.claudeOpen.programs())
            ids << program.toMap().value("id").toString();
        QCOMPARE(ids, (QStringList{"server", "local-model"})); // no program that works on a folder
        QVERIFY(!l.h.shown("openFolderModels"));
        QVERIFY(!l.h.shown("openFolderChosen")); // there is no folder to show

        l.h.click(l.h.find("openFolderProgram-local-model"));
        QTRY_VERIFY(laidOut(l.h, "openFolderModels"));
        QVERIFY(!l.h.shown("openFolderChosen"));
        QVERIFY(!l.h.shown("openFolderName")); // no session name, no worktree
        QVERIFY(!l.h.shown("openFolderWorktree"));
        QCOMPARE(l.h.claudeOpen.model(), QString("bonsai-2-9b")); // the first of the catalog that is downloaded
        // Each model downloaded, with who made it, in the order of the catalog; the others are not offered.
        QStringList models;
        for (const QVariant &model : l.h.claudeOpen.models())
            models << model.toMap().value("name").toString() + "/" + model.toMap().value("company").toString();
        QCOMPARE(models, (QStringList{"Bonsai 2 9B/PrismML", "Gemma 4 E4B/Google"}));
        QVERIFY(laidOut(l.h, "openFolderModel-gemma-4-e4b"));
        QVERIFY(!l.h.shown("openFolderModel-qwen3-5-9b"));
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    void choosingTheServerOpensTheChatOfTheServerAsBefore() {
        Lm l;
        l.start();
        QVERIFY(l.h.claudeOpen.openForProjectWithoutFolder(kDiario));
        QTRY_VERIFY(laidOut(l.h, "openFolderStart"));
        l.h.click(l.h.find("openFolderStart"));
        QTRY_VERIFY(!l.h.workspace.openFolderOpen());
        QCOMPARE(l.h.chat.activeKind(), QString("task"));
        QVERIFY(l.lines().isEmpty()); // no program was started
    }

    void withNoModelOnThisComputerThereIsNothingToChooseAndTheChatIsTheServers() {
        Lm l({}, {});
        l.start();
        QVERIFY(!l.h.claudeOpen.openForProjectWithoutFolder(kDiario));
        QVERIFY(!l.h.workspace.openFolderOpen());
        for (const QVariant &program : l.h.chat.availablePrograms())
            QVERIFY(program.toMap().value("id").toString() != "local-model");
        QVERIFY(l.h.claudeOpen.openForProject(kCasa, l.h.dir.path()));
        for (const QVariant &program : l.h.claudeOpen.programs())
            QVERIFY(program.toMap().value("id").toString() != "local-model");
        l.h.claudeOpen.cancel();
    }

    void aProjectWithAFolderOffersTheModelAmongItsProgramsAndTheChatStillHasNoFolder() {
        Lm l({{"turns", QJsonArray{turnOf({"ok"})}}});
        const QString folder = l.h.dir.filePath("work/casa-app");
        QDir().mkpath(folder);
        l.start();
        QVERIFY(l.h.folderLinks.link(kCasa.id, folder));
        QVERIFY(l.h.claudeOpen.openForProject(kCasa, folder));
        QTRY_VERIFY(laidOut(l.h, "openFolderStart"));
        QVERIFY(laidOut(l.h, "openFolderChosen")); // the folder is shown for the programs that work in it
        QStringList ids;
        for (const QVariant &program : l.h.claudeOpen.programs())
            ids << program.toMap().value("id").toString();
        QVERIFY(ids.contains("claude"));
        QVERIFY(ids.contains("local-model"));
        QVERIFY(!ids.contains("server")); // that choice is only for a project that has no folder
        QTRY_VERIFY(laidOut(l.h, "openFolderProgram-local-model"));
        l.h.click(l.h.find("openFolderProgram-local-model"));
        QTRY_VERIFY(laidOut(l.h, "openFolderModels"));
        QVERIFY(!l.h.shown("openFolderChosen")); // a model chat needs no folder: it is not shown
        l.h.click(l.h.find("openFolderStart"));
        QTRY_COMPARE_WITH_TIMEOUT(l.h.chat.activeClaude().value("live").toString(), QString("idle"), 10000);
        QCOMPARE(l.h.chat.activeProgram(), QString("local-model"));
        QCOMPARE(l.h.chat.activeClaude().value("cwd").toString(), QString()); // not the folder of the project
        l.send("oi");
        QTRY_VERIFY_WITH_TIMEOUT(l.statuses().contains("completed"), 15000);
        QCOMPARE(l.h.api.localReports().first().report.program, QString("local-model"));
        QCOMPARE(l.h.api.localReports().first().report.projectId, kCasa.id);
        QCOMPARE(l.h.api.localReports().last().report.turns.last().model, QString("Bonsai 2 9B"));
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    void theLastModelOfAProjectIsTheOneOfferedNextTime() {
        Lm l({turnOf({"ok"})});
        l.start();
        l.open("gemma-4-e4b");
        QTRY_COMPARE(l.h.chat.activeProgram(), QString("local-model"));
        QVERIFY(l.h.claudeOpen.openForProjectWithoutFolder(kDiario));
        QCOMPARE(l.h.claudeOpen.program(), QString("local-model"));
        QCOMPARE(l.h.claudeOpen.model(), QString("gemma-4-e4b"));
        l.h.claudeOpen.cancel();
    }

    // What the owner met: with a model ready, the flow offered the server and the model and no way to a folder.
    void aProjectWithNoFolderIsLinkedToOneRightWhereTheChatStarts() {
        Lm l;
        const QString folder = l.h.dir.filePath("work/casa-app");
        QDir().mkpath(folder);
        l.start();
        l.h.settings.setValue("agent/lastProgram/" + kDiario.id, "local-model");
        QVERIFY(l.h.claudeOpen.openForProjectWithoutFolder(kDiario));
        QTRY_VERIFY(laidOut(l.h, "openFolderLink"));
        QCOMPARE(l.h.claudeOpen.program(), QString("local-model"));
        l.h.click(l.h.find("openFolderLink"));
        QTRY_VERIFY(laidOut(l.h, "openFolderPickPath"));
        // A path that is no folder says so and changes nothing.
        l.h.type("/nope/nothing");
        l.h.key(Qt::Key_Return);
        QTRY_VERIFY(l.h.shown("openFolderPickError"));
        QVERIFY(l.h.claudeOpen.folder().isEmpty());
        l.h.find("openFolderPickPath")->setProperty("text", folder);
        l.h.key(Qt::Key_Return);
        QTRY_VERIFY(laidOut(l.h, "openFolderChosen"));
        QCOMPARE(l.h.folderLinks.folderOf(kDiario.id), folder);
        QCOMPARE(l.h.claudeOpen.folder(), folder);
        // A program that works in the folder is the one chosen, not the model of the last chat (which leaves the folder out).
        QCOMPARE(l.h.claudeOpen.program(), QString("claude"));
        QVERIFY(!l.h.shown("openFolderNone"));
        // Enter starts the chat, in the folder (Claude Code asks about one it does not know first).
        l.h.key(Qt::Key_Return);
        QTRY_COMPARE(l.h.claudeOpen.step(), QString("confirm"));
        l.h.claudeOpen.confirm();
        QTRY_VERIFY(l.h.claudeCode.last());
        QCOMPARE(l.h.claudeCode.last()->options().cwd, folder);
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    // ---- Answering ----

    void theModelOpensWithTheFirstMessageTheAnswerArrivesGraduallyAndNoFolderIsInvolved() {
        Lm l({{"load_seconds", 1.2}, {"turns", QJsonArray{turnOf({"Ola, ", "mundo", " ainda", " mais"}, 0.25)}}});
        l.start();
        l.open();
        QTRY_COMPARE(l.h.chat.activeProgram(), QString("local-model"));
        QCOMPARE(l.h.chat.activeClaude().value("programName").toString(), QString("Model on this computer"));
        QCOMPARE(l.h.chat.activeClaude().value("cwd").toString(), QString()); // pure chat: no folder
        QCOMPARE(l.h.chat.activeClaude().value("hasModes").toBool(), false);
        QVERIFY(l.lines().isEmpty()); // opening the chat did not start the program: no memory is held for nobody

        l.send("oi");
        QTRY_COMPARE_WITH_TIMEOUT(l.h.chat.activeClaude().value("opening").toBool(), true, 5000);
        QTRY_VERIFY(laidOut(l.h, "claudeOpeningText"));
        QCOMPARE(textOf(l.h.find("claudeStartStrip"), "claudeOpeningText"), QString("Opening the model…"));
        QTRY_COMPARE_WITH_TIMEOUT(l.h.chat.activeClaude().value("opening").toBool(), false, 10000);
        QTRY_VERIFY(!l.h.shown("claudeOpeningText"));

        // It arrives in pieces, not at the end.
        QTRY_VERIFY_WITH_TIMEOUT(!l.lastTurn().value("message").toString().isEmpty() && l.lastTurn().value("message").toString() != "Ola, mundo ainda mais", 10000);
        QVERIFY(l.h.chat.activeRunning());
        QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("Ola, mundo ainda mais"), 10000);
        QTRY_VERIFY(!l.h.chat.activeRunning());
        QCOMPARE(l.lastTurn().value("userText").toString(), QString("oi"));

        // A pure chat: no tool, no folder, no file reaches the model; the server was asked for nothing but the answer.
        const QList<QJsonObject> bodies = l.completions();
        QCOMPARE(bodies.size(), 1);
        QVERIFY(!bodies.first().contains("tools"));
        QVERIFY(bodies.first().value("stream").toBool());
        // It is told where it runs before the question: alone, it would say it runs in the cloud.
        const QJsonArray messages = bodies.first().value("messages").toArray();
        QCOMPARE(messages.size(), 2);
        QCOMPARE(messages.at(0).toObject().value("role").toString(), QString("system"));
        QCOMPARE(messages.at(0).toObject().value("content").toString(), LocalModelSession::instructions("Bonsai 2 9B"));
        QCOMPARE(messages.at(1).toObject().value("content").toString(), QString("oi"));
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    void everyReportOfAModelChatNamesTheModelAndTheProgram() {
        Lm l({{"load_seconds", 0.5}, {"turns", QJsonArray{turnOf({"pronto"})}}});
        l.start();
        l.open("gemma-4-e4b");
        l.send("quanto e dois mais dois");
        QTRY_VERIFY_WITH_TIMEOUT(l.statuses().contains("completed"), 15000);
        QVERIFY(l.statuses().size() >= 2); // preparing or running, then completed
        const QString session = l.h.api.localReports().first().sessionId;
        QVERIFY(!QUuid::fromString(session).isNull());
        for (const FakeApiClient::LocalReport &report : l.h.api.localReports()) {
            QCOMPARE(report.report.program, QString("local-model"));
            QCOMPARE(report.report.projectId, kDiario.id);
            QCOMPARE(report.sessionId, session);
            for (const LocalTurnReport &turn : report.report.turns)
                QCOMPARE(turn.model, QString("Gemma 4 E4B")); // on every turn, whatever its status: the contract asks it
        }
        const LocalTurnReport last = l.h.api.localReports().last().report.turns.last();
        QCOMPARE(last.answer, QString("pronto"));
        QVERIFY(last.trace.isEmpty()); // no tool
        QVERIFY(!last.finishedAt.isEmpty());
        QCOMPARE(last.costUsd, 0.0);
        QVERIFY(last.outputTokens >= 0);
    }

    void aModelThatThinksShowsItsThoughtBeforeTheAnswer() {
        QJsonObject turn = turnOf({"42"});
        turn.insert("reasoning", "somando");
        Lm l({{"turns", QJsonArray{turn}}});
        l.start();
        l.open();
        l.send("quanto");
        QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("42"), 15000);
        const QVariantList entries = l.lastTurn().value("trace").toMap().value("entries").toList();
        QVERIFY(!entries.isEmpty());
    }

    // ---- The model and the effort ----

    void theChipListsTheDownloadedModelsAndTheOtherOneAnswersTheNextMessage() {
        Lm l({{"turns", QJsonArray{turnOf({"um"})}}}); // every program answers "um": each start of the fake begins its script again
        l.start();
        l.open();
        l.send("primeira");
        QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("um"), 15000);
        QTRY_VERIFY(!l.h.chat.activeRunning());
        const QVariantMap info = l.h.chat.claudeModelInfo();
        QVERIFY(info.value("announced").toBool());
        QStringList values;
        for (const QVariant &model : info.value("models").toList())
            values << model.toMap().value("value").toString();
        QCOMPARE(values, (QStringList{"bonsai-2-9b", "gemma-4-e4b"}));
        QCOMPARE(info.value("model").toMap().value("value").toString(), QString("bonsai-2-9b"));

        l.h.chat.chooseClaudeModel("gemma-4-e4b");
        QTRY_COMPARE(l.h.chat.claudeModelInfo().value("model").toMap().value("value").toString(), QString("gemma-4-e4b"));
        l.send("segunda");
        QTRY_COMPARE_WITH_TIMEOUT(int(l.completions().size()), 2, 20000);
        QTRY_VERIFY_WITH_TIMEOUT(!l.h.chat.activeRunning(), 10000);
        QCOMPARE(l.lastTurn().value("userText").toString(), QString("segunda"));
        QCOMPARE(l.lastTurn().value("message").toString(), QString("um"));
        // The program was started again for the other model, and the history went with the question.
        int starts = 0;
        for (const QJsonObject &line : l.lines())
            starts += line.contains("start") ? 1 : 0;
        QCOMPARE(starts, 2);
        const QJsonArray messages = l.completions().last().value("messages").toArray();
        QCOMPARE(messages.size(), 4);
        // The instructions name the model that answers now, not the one before.
        QCOMPARE(messages.at(0).toObject().value("content").toString(), LocalModelSession::instructions("Gemma 4 E4B"));
        QCOMPARE(l.h.api.localReports().last().report.turns.last().model, QString("Gemma 4 E4B"));
    }

    void theEffortIsOfferedOnlyWhenTheModelTemplateAcceptsIt() {
        {
            Lm l({{"reasoning_effort_levels", QJsonArray{"low", "high"}}, {"turns", QJsonArray{turnOf({"ok"})}}});
            l.start();
            l.open();
            l.send("a");
            QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("ok"), 15000);
            QTRY_VERIFY(!l.h.chat.activeRunning());
            QCOMPARE(l.h.chat.claudeModelInfo().value("efforts").toStringList(), (QStringList{"low", "high"}));
            l.h.chat.chooseClaudeEffort("high");
            QTRY_COMPARE(l.h.chat.claudeModelInfo().value("effort").toString(), QString("high"));
            l.send("b");
            QTRY_COMPARE_WITH_TIMEOUT(int(l.completions().size()), 2, 15000);
            QCOMPARE(l.completions().last().value("reasoning_effort").toString(), QString("high"));
            QVERIFY(!l.completions().first().contains("reasoning_effort"));
        }
        {
            Lm l({{"turns", QJsonArray{turnOf({"ok"})}}}); // a template with no levels
            l.start();
            l.open();
            l.send("a");
            QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("ok"), 15000);
            QTRY_VERIFY(!l.h.chat.activeRunning());
            QVERIFY(l.h.chat.claudeModelInfo().value("efforts").toStringList().isEmpty());
            l.h.chat.chooseClaudeEffort("high");
            QVERIFY(l.h.chat.claudeModelInfo().value("effort").toString().isEmpty());
            l.send("b");
            QTRY_COMPARE_WITH_TIMEOUT(int(l.completions().size()), 2, 15000);
            QVERIFY(!l.completions().last().contains("reasoning_effort"));
        }
    }

    // ---- Stopping, resuming, closing ----

    void stoppingAnAnswerClosesTheStreamAndTheNextMessageGoesOnWithTheSameProgram() {
        QJsonObject hanging = turnOf({"comecando"});
        hanging.insert("hang", true);
        Lm l({{"turns", QJsonArray{hanging, turnOf({"de novo"})}}});
        l.start();
        l.open();
        l.send("comece");
        QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("comecando"), 15000);
        QVERIFY(l.h.chat.activeRunning());
        l.h.chat.interruptActive();
        QTRY_VERIFY_WITH_TIMEOUT(!l.h.chat.activeRunning(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(l.statuses().contains("cancelled"), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(l.aborted() == 1, 10000); // the program was told by the closed connection, and stopped generating
        QCOMPARE(l.lastTurn().value("message").toString(), QString("comecando")); // what arrived stays

        l.send("de novo");
        QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("de novo"), 15000);
        // The same program, and what the model said before the stop is part of what it is told.
        int starts = 0;
        for (const QJsonObject &line : l.lines())
            starts += line.contains("start") ? 1 : 0;
        QCOMPARE(starts, 1);
        const QJsonArray messages = l.completions().last().value("messages").toArray();
        QCOMPARE(messages.size(), 4);
        QCOMPARE(messages.at(2).toObject().value("content").toString(), QString("comecando"));
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    void theHistoryIsKeptOnThisComputerInAPrivateFolderAndTakenUpAgainFromTheList() {
        Lm l({{"turns", QJsonArray{turnOf({"resposta um"}), turnOf({"resposta dois"})}}});
        l.start();
        l.open();
        l.send("pergunta um");
        QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("resposta um"), 15000);
        QTRY_VERIFY(l.statuses().contains("completed"));
        const QString session = l.h.api.localReports().first().sessionId;

        // Kept at once, readable by the person only: the folder and the file.
        const QString file = LocalChatStore::pathOf(session);
        QVERIFY(QFileInfo::exists(file));
        QCOMPARE(QFileInfo(file).permissions() & (QFile::ReadGroup | QFile::WriteGroup | QFile::ExeGroup | QFile::ReadOther | QFile::WriteOther | QFile::ExeOther),
                 QFileDevice::Permissions());
        QCOMPARE(QFileInfo(QFileInfo(file).absolutePath()).permissions() & (QFile::ReadGroup | QFile::WriteGroup | QFile::ExeGroup | QFile::ReadOther | QFile::WriteOther | QFile::ExeOther),
                 QFileDevice::Permissions());
        QVERIFY(LocalChatStore::exists(session));

        // The app's tab is closed (the program is stopped with it); the chat is in the list.
        l.h.chat.closeActiveTab();
        QTRY_VERIFY(l.h.chat.tabs().size() <= 1);
        const QString task = l.h.api.localTaskId(session);
        QTRY_VERIFY(laidOut(l.h, "threadRow-" + task));
        QCOMPARE(textOf(l.h.find("threadRow-" + task), "threadProgram"), QString("Model on this computer"));
        l.h.click(l.h.find("threadRow-" + task));
        QTRY_COMPARE_WITH_TIMEOUT(l.h.chat.activeProgram(), QString("local-model"), 10000);
        QTRY_COMPARE_WITH_TIMEOUT(int(l.h.chat.activeTurns().size()), 1, 10000);
        QCOMPARE(l.h.chat.activeTurns().first().toMap().value("userText").toString(), QString("pergunta um"));
        QCOMPARE(l.h.chat.activeTurns().first().toMap().value("message").toString(), QString("resposta um"));

        // It goes on from there: the model is told the earlier turn, and what was shown is not reported again as new.
        l.send("pergunta dois");
        QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("resposta dois"), 20000);
        const QJsonArray messages = l.completions().last().value("messages").toArray();
        QCOMPARE(messages.size(), 4);
        QCOMPARE(messages.at(1).toObject().value("content").toString(), QString("pergunta um"));
        QCOMPARE(messages.at(2).toObject().value("content").toString(), QString("resposta um"));
        for (const FakeApiClient::LocalReport &report : l.h.api.localReports())
            QCOMPARE(report.sessionId, session);
    }

    void aChatWhoseHistoryIsNotOnThisComputerStaysReadOnly() {
        Lm l;
        LocalTurnReport turn;
        turn.id = "turn-1";
        turn.message = "pergunta antiga";
        turn.status = "completed";
        turn.answer = "resposta antiga";
        turn.model = "Bonsai 2 9B";
        turn.startedAt = "2026-12-06T10:00:00.000Z";
        turn.finishedAt = "2026-12-06T10:00:05.000Z";
        l.h.api.seedLocalChat("5e55a10e-0530-4530-8530-000000000530", kDiario, {turn}, "local-model");
        l.start();
        const QString task = l.h.api.localTaskId("5e55a10e-0530-4530-8530-000000000530");
        QTRY_VERIFY(laidOut(l.h, "threadRow-" + task));
        QVERIFY(!l.client.canResume("5e55a10e-0530-4530-8530-000000000530"));
        l.h.click(l.h.find("threadRow-" + task));
        QTRY_VERIFY_WITH_TIMEOUT(!l.h.chat.activeTurns().isEmpty(), 10000);
        QVERIFY(l.lines().isEmpty()); // nothing was started to read it
    }

    // ---- What does not fit ----

    void theOldestTurnsAreLeftOutWhenTheHistoryDoesNotFitAndTheQuestionIsNeverCut() {
        const QString a(130, 'a'), b(130, 'b'), c(130, 'c'), d(130, 'd');
        // Room for the instructions, over the 1100 of the turns: a quarter of the context is kept for the answer.
        const int window = 1100 + int(LocalModelSession::tokenBound(LocalModelSession::instructions("Bonsai 2 9B"))) * 4 / 3;
        Lm l({{"n_ctx", window}, {"chars_per_token", 1},
              {"turns", QJsonArray{turnOf({QString(130, 'x')}), turnOf({QString(130, 'y')}), turnOf({QString(130, 'z')}), turnOf({"fim"})}}});
        l.start();
        l.open();
        int expected = 0;
        for (const QString &question : {a, b, c}) {
            l.send(question);
            ++expected;
            QTRY_COMPARE_WITH_TIMEOUT(int(l.completions().size()), expected, 20000);
            QTRY_VERIFY_WITH_TIMEOUT(!l.h.chat.activeRunning(), 10000);
        }
        // The first three questions fit with all of the history before them.
        QCOMPARE(l.completions().at(2).value("messages").toArray().size(), 6);
        l.send(d);
        QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("fim"), 20000);
        const QJsonArray messages = l.completions().last().value("messages").toArray();
        QVERIFY2(messages.size() < 8, "the history was not cut");
        QVERIFY(messages.size() >= 4);
        // The instructions are never what is cut.
        QCOMPARE(messages.first().toObject().value("role").toString(), QString("system"));
        // Cut from the start: what is left is the end of the history, then the question, whole.
        QCOMPARE(messages.last().toObject().value("content").toString(), d);
        QCOMPARE(messages.at(messages.size() - 3).toObject().value("content").toString(), c);
        QVERIFY(messages.at(1).toObject().value("content").toString() != a);
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    void aQuestionThatAloneDoesNotFitFailsInTheOpenInsteadOfBeingCut() {
        Lm l({{"n_ctx", 600}, {"chars_per_token", 1}, {"turns", QJsonArray{turnOf({"nao deve responder"})}}});
        l.start();
        l.open();
        l.send(QString(900, 'q'));
        QTRY_COMPARE_WITH_TIMEOUT(l.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("context"), 15000);
        QTRY_VERIFY(laidOut(l.h, "turnClaudeError"));
        QVERIFY(textOf(l.h.find("turnClaudeError"), "turnClaudeErrorText").contains("does not fit the context of the model"));
        QCOMPARE(l.lastTurn().value("userText").toString(), QString(900, 'q')); // the question is still on the screen, whole
        QVERIFY(l.completions().isEmpty());
        QTRY_VERIFY(l.statuses().contains("failed"));
        QVERIFY(!l.h.chat.activeClaude().value("error").toMap().value("retryable").toBool());
    }

    // ---- When the program cannot be used ----

    void aProgramThatIsNotInstalledSaysSoBeforeAnythingIsSent() {
        Lm l;
        l.env.set("CANDEIA_LLAMA_SERVER", l.h.dir.filePath("bin/does-not-exist"));
        l.start();
        l.open("bonsai-2-9b", kDiario, false);
        QTRY_COMPARE_WITH_TIMEOUT(l.h.chat.activeClaude().value("setup").toString(), QString("missing"), 10000);
        QTRY_VERIFY(laidOut(l.h, "composerClaudeSetup"));
        const QString text = l.h.find("composerClaudeSetup")->property("text").toString();
        QVERIFY2(text.contains("llama-server is not installed"), qPrintable(text));
        QVERIFY(!text.contains("auth login"));
    }

    void aBuildTooOldIsNotUsedAndSaysWhich() {
        Lm l({{"version", 11000}});
        l.start();
        l.open("bonsai-2-9b", kDiario, false);
        QTRY_COMPARE_WITH_TIMEOUT(l.h.chat.activeClaude().value("setup").toString(), QString("unsupported"), 10000);
        QTRY_VERIFY(laidOut(l.h, "composerClaudeSetup"));
        const QString text = l.h.find("composerClaudeSetup")->property("text").toString();
        QVERIFY2(text.contains("build 11000"), qPrintable(text));
        QVERIFY(l.completions().isEmpty());
    }

    void aModelThatRunsOutOfMemoryHasItsOwnMessage() {
        Lm l({{"load_error", QJsonObject{{"stderr", "llama_init_from_model: failed to initialize the context: std::bad_alloc"}, {"code", 1}}}});
        l.start();
        l.open();
        l.send("oi");
        QTRY_COMPARE_WITH_TIMEOUT(l.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("memory"), 15000);
        QTRY_VERIFY(laidOut(l.h, "turnClaudeError"));
        QVERIFY(textOf(l.h.find("turnClaudeError"), "turnClaudeErrorText").contains("not enough memory"));
        QTRY_VERIFY(laidOut(l.h, "turnRetry"));
        QVERIFY(l.h.chat.activeClaude().value("error").toMap().value("retryable").toBool());
        QTRY_VERIFY(l.statuses().contains("failed"));
        QVERIFY(!l.h.chat.activeClaude().value("opening").toBool());
    }

    void aProgramThatCrashesInTheMiddleOfTheAnswerHasItsOwnMessageAndTriesAgain() {
        QJsonObject dying = turnOf({"meio", " da"}, 0.05);
        dying.insert("die_after", 1);
        Lm l({{"turns", QJsonArray{dying, turnOf({"inteira"})}}});
        l.start();
        l.open();
        l.send("oi");
        QTRY_COMPARE_WITH_TIMEOUT(l.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("process"), 15000);
        QTRY_VERIFY(laidOut(l.h, "turnClaudeError"));
        QVERIFY(textOf(l.h.find("turnClaudeError"), "turnClaudeErrorText").contains("stopped before the answer was done"));
        QVERIFY(!l.h.chat.activeRunning());
        QTRY_VERIFY(laidOut(l.h, "turnRetry"));
        // The program is started again for the retry, and this time it answers whole.
        QVERIFY(writeLlamaScript(l.script, {{"turns", QJsonArray{turnOf({"inteira"})}}}));
        l.h.click(l.h.find("turnRetry"));
        QTRY_COMPARE_WITH_TIMEOUT(l.lastTurn().value("message").toString(), QString("inteira"), 20000);
    }

    void aFileThatWentAwayAfterTheChatOpenedIsAnErrorOfItsOwn() {
        Lm l;
        l.start();
        l.open();
        QVERIFY(QFile::remove(LocalModels::markPathOf(*LocalModels::find("bonsai-2-9b"))));
        l.send("oi");
        QTRY_COMPARE_WITH_TIMEOUT(l.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("modelFile"), 15000);
        QTRY_VERIFY(laidOut(l.h, "turnClaudeError"));
        QVERIFY(textOf(l.h.find("turnClaudeError"), "turnClaudeErrorText").contains("missing or incomplete"));
        QVERIFY(l.lines().isEmpty()); // the program was not even started
    }

    // ---- Not an agent of the computer ----

    void theReportOfTheComputerNeverNamesTheModelProgram() {
        Lm l;
        const QList<MachineProgram> reported =
            MachinePrograms::reported([&l](const QString &id) -> AgentClient * { return id == "local-model" ? &l.client : nullptr; });
        QVERIFY(reported.isEmpty());
    }

    void aModelChatTakesNoImage() {
        Lm l({{"turns", QJsonArray{turnOf({"ok"})}}});
        l.start();
        l.open();
        QImage picture(8, 8, QImage::Format_RGB32);
        picture.fill(Qt::blue);
        QByteArray png;
        QBuffer buffer(&png);
        QVERIFY(buffer.open(QIODevice::WriteOnly));
        QVERIFY(picture.save(&buffer, "PNG"));
        QVERIFY(!l.h.chat.attachImageBytes(png, "foto.png"));
        QVERIFY(l.h.chat.images().isEmpty());
    }
};

QTEST_MAIN(LocalModelUiTests)
#include "localmodel_ui_tests.moc"
