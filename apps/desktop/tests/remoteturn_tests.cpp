#include <QJsonArray>
#include <QJsonDocument>
#include <QSignalSpy>
#include <QtTest>

#include "llamafake.h"
#include "llamahost.h"
#include "localmodelclient.h"
#include "localchatstore.h"
#include "localmodels.h"
#include "remoteturnrunner.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kMachine = QStringLiteral("00000000-0000-4000-8000-0000000000aa"); // the id the harness gives this computer
const Project kCasa{"01PROJCASA", "Casa", false, "pentagon", 196};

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

QJsonObject turnOf(const QStringList &chunks, double delay = 0, bool hang = false) {
    QJsonArray pieces;
    for (const QString &chunk : chunks)
        pieces << chunk;
    QJsonObject turn{{"chunks", pieces}, {"delay", delay}};
    if (hang)
        turn.insert("hang", true);
    return turn;
}

QJsonObject scriptOf(const QList<QJsonObject> &turns) {
    QJsonArray list;
    for (const QJsonObject &turn : turns)
        list << turn;
    return {{"turns", list}};
}

QString newId() {
    return QUuid::createUuid().toString(QUuid::WithoutBraces);
}

// What the web asks for: the order the API would hand over for a message.
MachineOrder turnOrder(const QString &turnId, const QString &sessionId, const QString &message, bool resume = false,
                       const QString &model = QStringLiteral("bonsai-2-9b")) {
    MachineOrder order;
    order.kind = "turn";
    order.turnId = turnId;
    order.sessionId = sessionId;
    order.modelId = model;
    order.message = message;
    order.projectId = kCasa.id;
    order.resume = resume;
    return order;
}

MachineOrder stopOrder(const QString &turnId, const QString &sessionId) {
    MachineOrder order;
    order.kind = "stop";
    order.turnId = turnId;
    order.sessionId = sessionId;
    return order;
}

// This computer with the real LlamaHost and LocalModelSession over the fake `llama-server`, signed in to a fake API; what the web asks
// is `api.pushOrder`. The files of the models are sparse, with the mark; nothing is downloaded.
struct Rig {
    EnvGuard env; // first: it is taken back last
    LlamaHost host;
    Harness h;
    QString log;
    std::unique_ptr<RemoteTurnRunner> runner;

    explicit Rig(const QJsonObject &script = scriptOf({turnOf({"Olá", ", mundo"})}), bool autoStart = true) {
        env.set("XDG_DATA_HOME", h.dir.filePath("data"));
        log = h.dir.filePath("llama.log");
        const QString scriptPath = h.dir.filePath("script.json");
        writeLlamaScript(scriptPath, script);
        QDir().mkpath(h.dir.filePath("bin"));
        env.set("CANDEIA_LLAMA_SERVER", fakeLlamaWith(h.dir.filePath("bin"), {{"FAKE_LLAMA_LOG", log}, {"FAKE_LLAMA_SCRIPT", scriptPath}}));
        placeModel(*LocalModels::find("bonsai-2-9b"));
        host.setPollInterval(50);
        h.api.setProjects({kCasa});
        h.api.setOrderWait(20);
        if (autoStart)
            start();
    }
    void start() {
        QVERIFY(h.signIn());
        makeRunner();
    }
    void makeRunner() {
        runner = std::make_unique<RemoteTurnRunner>(&h.api, &h.session, &host, &h.localChats, kMachine);
        runner->setPollGap(10);
        runner->setRetryInterval(30);
        runner->setProgressInterval(40);
    }
    QList<QJsonObject> completions() const {
        QList<QJsonObject> out;
        for (const QJsonObject &line : llamaLog(log)) {
            const QJsonObject request = line.value("request").toObject();
            if (request.value("path").toString() == "/v1/chat/completions")
                out << request.value("body").toObject();
        }
        return out;
    }
    // What the API holds of a turn of the conversation: "<turn id>:<status>".
    bool holds(const QString &sessionId, const QString &turnId, const QString &status) const {
        return h.api.localTurnStatuses(sessionId).contains(turnId + ":" + status);
    }
    // The last report of a turn: what the web would show.
    LocalTurnReport lastReport(const QString &turnId) const {
        LocalTurnReport last;
        for (const FakeApiClient::LocalReport &report : h.api.localReports())
            for (const LocalTurnReport &turn : report.report.turns)
                if (turn.id == turnId)
                    last = turn;
        return last;
    }
};

} // namespace

// What the person asks from the web reaches this computer as an order, and the model of this computer answers it (spec #524, ADR 0093): the
// order runs only after the API's "yes", once, with the turn id and the session of the order, its progress goes to the API as the
// turns of the window do, and every way it can go wrong ends as a turn a person can read.
class RemoteTurnTests : public QObject {
    Q_OBJECT

private slots:
    void aMessageFromTheWebIsAnsweredByTheModelOfThisComputer() {
        Rig rig;
        const QString turn = newId();
        const QString session = newId();
        const qint64 order = rig.h.api.pushOrder(turnOrder(turn, session, "Quanto é 2 + 2?"));
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, turn, "completed"), 15000);
        QCOMPARE(rig.h.api.orderState(order), QString("accepted"));
        // The model got the question and its own turn id and session are the ones of the order.
        QCOMPARE(rig.completions().size(), 1);
        const QJsonArray messages = rig.completions().first().value("messages").toArray();
        QCOMPARE(messages.last().toObject().value("content").toString(), QString("Quanto é 2 + 2?"));
        QVERIFY(LocalChatStore::exists(session));
        QCOMPARE(LocalChatStore::load(session).turns.first().id, turn);
        // What was told: program and computer, the model by its catalog name, the full text of the answer.
        const FakeApiClient::LocalReport first = rig.h.api.localReports().first();
        QCOMPARE(first.report.program, QString("local-model"));
        QCOMPARE(first.report.machineId, kMachine);
        QCOMPARE(first.sessionId, session);
        const LocalTurnReport last = rig.lastReport(turn);
        QCOMPARE(last.status, QString("completed"));
        QCOMPARE(last.answer, QString("Olá, mundo"));
        QCOMPARE(last.model, QString("Bonsai 2 9B"));
        QCOMPARE(last.message, QString("Quanto é 2 + 2?"));
    }

    void whatTheModelHasSaidSoFarGoesAboutEverySecondWhileItAnswers() {
        Rig rig(scriptOf({turnOf({"um ", "dois ", "três ", "quatro"}, 0.25)}));
        const QString turn = newId();
        const QString session = newId();
        rig.h.api.pushOrder(turnOrder(turn, session, "conte"));
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, turn, "completed"), 15000);
        QStringList partials;
        for (const FakeApiClient::LocalReport &report : rig.h.api.localReports())
            for (const LocalTurnReport &item : report.report.turns)
                if (item.id == turn && item.status == "running" && !item.answer.isEmpty())
                    partials << item.answer;
        QVERIFY2(!partials.isEmpty(), "no report carried the text said so far");
        QVERIFY(partials.first().size() < QString("um dois três quatro").size());
        QCOMPARE(rig.lastReport(turn).answer, QString("um dois três quatro"));
    }

    void anOrderThatExpiredOrWasCancelledNeverRuns() {
        Rig rig(scriptOf({turnOf({"nao deve rodar"})}), false);
        QVERIFY(rig.h.signIn());
        const QString expiredTurn = newId();
        const QString cancelledTurn = newId();
        const qint64 expired = rig.h.api.pushOrder(turnOrder(expiredTurn, newId(), "velha"));
        const qint64 cancelled = rig.h.api.pushOrder(turnOrder(cancelledTurn, newId(), "parada"));
        rig.h.api.expireOrder(expired);
        rig.h.api.cancelOrder(cancelled);
        rig.makeRunner();
        QTest::qWait(400);
        QVERIFY(rig.completions().isEmpty());
        QVERIFY(rig.h.api.localReports().isEmpty());
        QCOMPARE(rig.runner->running(), 0);
        // The web's next order for this computer still goes through.
        const QString turn = newId();
        const QString session = newId();
        rig.h.api.pushOrder(turnOrder(turn, session, "esta sim"));
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, turn, "completed"), 15000);
        QCOMPARE(rig.completions().size(), 1);
    }

    void anOrderWhoseYesCouldNotBeAskedIsAskedAgainAndTheTurnRunsOnce() {
        Rig rig(scriptOf({turnOf({"ok"})}), false);
        QVERIFY(rig.h.signIn());
        rig.h.api.failNext("acceptMachineOrder", {ApiError::Unavailable, 503, 0, "x"}, 1);
        const QString turn = newId();
        const QString session = newId();
        // The same turn ordered twice (a repeated delivery): it still runs once.
        rig.h.api.pushOrder(turnOrder(turn, session, "uma vez"));
        rig.h.api.pushOrder(turnOrder(turn, session, "uma vez"));
        rig.makeRunner();
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, turn, "completed"), 15000);
        QTest::qWait(300);
        QCOMPARE(rig.completions().size(), 1);
        QVERIFY(rig.h.api.callCount("acceptMachineOrder") >= 2);
    }

    void aStopOrderStopsTheTurnAndKeepsTheTextSaid() {
        Rig rig(scriptOf({turnOf({"começo "}, 0, true)}));
        const QString turn = newId();
        const QString session = newId();
        rig.h.api.pushOrder(turnOrder(turn, session, "fale sem parar"));
        QTRY_VERIFY_WITH_TIMEOUT(rig.lastReport(turn).answer.contains("começo"), 15000);
        QCOMPARE(rig.runner->running(), 1);
        rig.h.api.pushOrder(stopOrder(turn, session));
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, turn, "cancelled"), 15000);
        QVERIFY(rig.lastReport(turn).answer.contains("começo"));
        QTRY_COMPARE(rig.runner->running(), 0);
    }

    void aConversationThatContinuesTakesUpTheHistoryOfThisComputer() {
        Rig rig(scriptOf({turnOf({"primeira"}), turnOf({"segunda"})}));
        const QString session = newId();
        const QString first = newId();
        const QString second = newId();
        rig.h.api.pushOrder(turnOrder(first, session, "pergunta um"));
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, first, "completed"), 15000);
        rig.h.api.pushOrder(turnOrder(second, session, "pergunta dois", true));
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, second, "completed"), 15000);
        QCOMPARE(rig.completions().size(), 2);
        const QJsonArray messages = rig.completions().last().value("messages").toArray();
        QStringList said;
        for (const QJsonValue &message : messages)
            said << message.toObject().value("content").toString();
        QVERIFY2(said.contains("pergunta um") && said.contains("primeira") && said.contains("pergunta dois"), qPrintable(said.join("|")));
        QCOMPARE(LocalChatStore::load(session).turns.size(), 2);
    }

    void aConversationWhoseHistoryIsNotHereFailsWithAReasonAndRunsNothing() {
        Rig rig;
        const QString turn = newId();
        const QString session = newId();
        rig.h.api.pushOrder(turnOrder(turn, session, "continuar", true));
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, turn, "failed"), 15000);
        QVERIFY(rig.lastReport(turn).answer.contains("histórico"));
        QVERIFY(rig.completions().isEmpty());
    }

    void aModelThatIsNotOnThisComputerFailsWithAReason() {
        Rig rig;
        const QString turn = newId();
        const QString session = newId();
        rig.h.api.pushOrder(turnOrder(turn, session, "oi", false, "gemma-4-e4b")); // its file was never placed
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, turn, "failed"), 15000);
        QVERIFY2(rig.lastReport(turn).answer.contains("não está instalado"), qPrintable(rig.lastReport(turn).answer));
        QVERIFY(rig.completions().isEmpty());
        // Nothing else was run in its place.
        QVERIFY(!LocalChatStore::exists(session));
    }

    void aConversationThatIsOpenInATabOfTheWindowIsNotTouched() {
        Rig rig(scriptOf({turnOf({"x"})}), false);
        QVERIFY(rig.h.signIn());
        rig.makeRunner();
        rig.runner->setHolds([](const QString &) { return true; });
        const QString turn = newId();
        const QString session = newId();
        rig.h.api.pushOrder(turnOrder(turn, session, "oi"));
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, turn, "failed"), 15000);
        QVERIFY(rig.lastReport(turn).answer.contains("aberta no app"));
        QVERIFY(rig.completions().isEmpty());
    }

    void aProgramThatIsNotOnThisComputerIsNotInstalledFromTheWeb() {
        Rig rig(scriptOf({turnOf({"x"})}), false);
        qputenv("CANDEIA_LLAMA_SERVER", QByteArray(rig.h.dir.filePath("nao-existe").toUtf8()));
        QVERIFY(rig.h.signIn());
        rig.makeRunner();
        const QString turn = newId();
        const QString session = newId();
        rig.h.api.pushOrder(turnOrder(turn, session, "oi"));
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, turn, "failed"), 15000);
        QVERIFY2(rig.lastReport(turn).answer.contains("llama-server"), qPrintable(rig.lastReport(turn).answer));
        QVERIFY(rig.completions().isEmpty());
    }

    void thePollGoesOnAfterAFailureAndNothingIsPolledBeforeTheSignIn() {
        Rig rig(scriptOf({turnOf({"ok"})}), false);
        rig.makeRunner(); // not signed in yet
        QTest::qWait(150);
        QCOMPARE(rig.h.api.callCount("pollMachineOrders"), 0);
        rig.h.api.failNext("pollMachineOrders", {ApiError::Network, 0, 0, "down"}, 2);
        QVERIFY(rig.h.signIn());
        const QString turn = newId();
        const QString session = newId();
        rig.h.api.pushOrder(turnOrder(turn, session, "voltei"));
        QTRY_VERIFY_WITH_TIMEOUT(rig.holds(session, turn, "completed"), 15000);
        QVERIFY(rig.h.api.callCount("pollMachineOrders") >= 3);
    }

    // The model of this very computer, chosen in the chat of this very window: the message goes to the API and comes back as an order.
    void aMessageOfTheChatHereIsAnsweredHereAndShowsOnce() {
        Rig rig(scriptOf({turnOf({"primeira"}), turnOf({"segunda"}), turnOf({"terceira"})}));
        LocalModelClient client(&rig.host);
        Chat &chat = rig.h.chat;
        chat.setAgentClient(&client);
        chat.setPollInterval(20);
        MachineList list;
        list.machines = {{kMachine, "aqui", true, {{"bonsai-2-9b", "Bonsai 2 9B", "prism-ml", 2'600'000'000, "good", "ready", -1}}}};
        rig.h.api.setMachines(list);
        const auto say = [&chat](const QString &text) {
            chat.setDraft(text);
            chat.send();
        };
        const auto answers = [&chat] {
            QStringList said;
            for (const QVariant &turn : chat.activeTurns())
                said << turn.toMap().value("message").toString();
            return said;
        };
        chat.openNewChat(kCasa, QString());
        chat.picker()->useComputer(chat.activeKey(), {kMachine, "bonsai-2-9b", "Bonsai 2 9B"});
        say("um");
        QTRY_COMPARE_WITH_TIMEOUT(answers(), QStringList({"primeira"}), 15000);
        const QString id = chat.activeConversationId();
        QVERIFY(!id.isEmpty());
        say("dois");
        QTRY_COMPARE_WITH_TIMEOUT(answers(), QStringList({"primeira", "segunda"}), 15000);
        QTest::qWait(150);
        // Still the same conversation, followed through the API; one run for each message.
        QCOMPARE(answers(), QStringList({"primeira", "segunda"}));
        QCOMPARE(chat.activeConversationId(), id);
        QVERIFY(!chat.elsewhere());
        QCOMPARE(rig.completions().size(), 2);
        QCOMPARE(chat.tabs().size(), 1);

        // Opened again, it is resumed from the history this computer keeps, and goes on.
        chat.closeTab(chat.activeKey());
        rig.h.workspace.openConversation(id, "um");
        QTRY_COMPARE_WITH_TIMEOUT(answers(), QStringList({"primeira", "segunda"}), 15000);
        QTRY_VERIFY(!chat.elsewhere());
        QTRY_COMPARE_WITH_TIMEOUT(chat.activeClaude().value("live").toString(), QString("idle"), 10000);
        say("tres");
        QTRY_COMPARE_WITH_TIMEOUT(answers(), QStringList({"primeira", "segunda", "terceira"}), 15000);
        QCOMPARE(rig.completions().size(), 3);
        QCOMPARE(rig.h.api.callCount("sendRequest"), 0);
    }

    void failuresAreToldInWordsAPersonReads() {
        QVERIFY(RemoteTurnRunner::readableFailure("missing", "").contains("llama-server"));
        QVERIFY(RemoteTurnRunner::readableFailure("memory", "").contains("memória"));
        QVERIFY(RemoteTurnRunner::readableFailure("modelFile", "").contains("arquivo do modelo"));
        QVERIFY(RemoteTurnRunner::readableFailure("context", "4096").contains("4096"));
        QVERIFY(RemoteTurnRunner::readableFailure("process", "exit 1").contains("exit 1"));
        QVERIFY(!RemoteTurnRunner::readableFailure("something-new", "").isEmpty());
        QVERIFY(RemoteTurnRunner::readableFailure("server", QString(1000, 'x')).size() < 400);
    }
};

QTEST_MAIN(RemoteTurnTests)
#include "remoteturn_tests.moc"
