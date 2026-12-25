#include <QElapsedTimer>
#include <QJsonArray>
#include <QJsonDocument>
#include <QQuickItem>
#include <QQuickWindow>
#include <QUrl>
#include <QtTest>

#include "claudestream.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const Project kDiario{"01PROJDIARIO", "diario", true};
const Project kCasa{"01PROJCASA", "Casa", false, "pentagon", 196};
const QString kSession = "5e55a10e-0288-4288-8288-000000000288";

QString textOf(QQuickItem *from, const QString &name) {
    QQuickItem *found = testsupport::item(from, name);
    return found ? found->property("text").toString() : QStringLiteral("<missing %1>").arg(name);
}

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

QByteArray savedLine(const QString &id, const QString &cwd) {
    return QByteArray("{\"type\":\"user\",\"uuid\":\"u1\",\"sessionId\":\"") + id.toUtf8() + "\",\"cwd\":\"" + cwd.toUtf8()
           + "\",\"message\":{\"role\":\"user\",\"content\":\"saved on disk\"}}\n";
}

LocalTurnReport doneTurn(const QString &id, const QString &message, const QString &answer) {
    LocalTurnReport turn;
    turn.id = id;
    turn.message = message;
    turn.status = "completed";
    turn.answer = answer;
    turn.startedAt = "2026-12-06T10:00:00.000Z";
    turn.finishedAt = "2026-12-06T10:00:05.000Z";
    return turn;
}

// The window, signed in, with the folder of "Casa" linked and known to Claude Code, and a
// `claude` that replays a recorded turn when the test says so.
struct Local {
    Harness h;
    QString repo;
    QString fixture;

    explicit Local(const QString &stream = CLAUDE_STREAM("a_plain_text"), bool git = false) : fixture(stream) {
        h.api.setProjects({kDiario, kCasa});
        h.chat.setPollInterval(20);
        repo = h.dir.filePath("work/casa-app");
        QDir().mkpath(repo);
        if (git)
            QDir().mkpath(repo + "/.git");
        testsupport::write(h.claudeJson, "{\"projects\":{\"" + repo.toUtf8() + "\":{\"hasTrustDialogAccepted\":true}}}");
        h.claudeCode.setOnStart([this](FakeClaudeProcess *process) { process->loadFixture(fixture); });
    }
    void start() {
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QVERIFY(h.folderLinks.link(kCasa.id, repo));
    }
    // The new chat: the project with a folder, then the options of a local chat.
    void chooseCasa() {
        h.key(Qt::Key_T, Qt::AltModifier);
        QTRY_VERIFY(laidOut(h, "newChatProject-1"));
        h.click(h.find("newChatProject-1"));
        h.click(h.find("newChatStart"));
        QTRY_VERIFY(laidOut(h, "openFolderStart"));
    }
    void open() {
        chooseCasa();
        h.click(h.find("openFolderStart"));
        QTRY_VERIFY(h.claudeCode.last());
    }
    void send(const QString &text) {
        QTRY_VERIFY(laidOut(h, "composerInput"));
        h.click(h.find("composerInput"));
        h.type(text);
        h.key(Qt::Key_Return);
        QTRY_VERIFY(process()->userTexts().contains(text));
    }
    FakeClaudeProcess *process() { return h.claudeCode.last(); }
    QString sessionId() { return h.claudeCode.processes().first()->options().sessionId; }
    // The statuses of the turns as the server holds them.
    QStringList held() {
        QStringList statuses;
        for (const QString &entry : h.api.localTurnStatuses(sessionId()))
            statuses << entry.section(':', 1);
        return statuses;
    }
    QString held(int turn) { return held().value(turn); }
};

} // namespace

// A chat with the Claude Code of this computer (ticket 288), in the real window: made from the new
// chat of a project with a folder, a chat task of the API whose status follows what `claude` does,
// resent when the network was out, and taken up again from the list.
class LocalChatUiTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    // ---- Starting ----

    void aProjectWithAFolderStartsClaudeInItAndMakesALocalChatTaskOfTheProject() {
        Local l;
        l.start();
        l.chooseCasa();
        QCOMPARE(textOf(l.h.find("openFolder"), "openFolderTitle"), QString("New chat in Casa"));
        QVERIFY(!l.h.shown("openFolderChange")); // the folder is the project's
        QVERIFY(l.h.claudeCode.processes().isEmpty());
        l.h.click(l.h.find("openFolderStart"));
        QTRY_VERIFY(l.process());
        QCOMPARE(l.process()->options().cwd, l.repo);
        QVERIFY(!l.process()->options().useWorktree);
        QCOMPARE(l.h.api.callCount("reportLocalChat"), 0); // nothing was said yet

        l.send("arrume o portao");
        QTRY_COMPARE(l.held(), QStringList{"running"});
        const FakeApiClient::LocalReport first = l.h.api.localReports().first();
        QCOMPARE(first.sessionId, l.sessionId());
        QCOMPARE(first.report.program, QString("claude"));
        QCOMPARE(first.report.projectId, kCasa.id);
        QVERIFY(first.report.title.isEmpty()); // no name given: the API titles it
        QCOMPARE(first.report.turns.first().message, QString("arrume o portao"));

        l.process()->playThroughResult();
        QTRY_COMPARE(l.held(), QStringList{"completed"});
        const LocalTurnReport last = l.h.api.localReports().last().report.turns.last();
        QVERIFY(!last.answer.isEmpty());
        QVERIFY(!last.model.isEmpty());
        QVERIFY(!last.finishedAt.isEmpty());

        // The task is in the list, as a local chat; nothing went to a server route.
        const QString task = l.h.api.localTaskId(l.sessionId());
        QTRY_VERIFY(laidOut(l.h, "threadRow-" + task));
        QCOMPARE(textOf(l.h.find("threadRow-" + task), "threadProgram"), QString("Claude (local)"));
        QCOMPARE(l.h.api.callCount("sendRequest"), 0);
        // Opening it from the list brings the tab it already has.
        const int tabs = int(l.h.chat.tabs().size());
        l.h.click(l.h.find("threadRow-" + task));
        QCOMPARE(int(l.h.chat.tabs().size()), tabs);
        QCOMPARE(l.h.chat.activeKind(), QString("claude"));
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    void aNewWorktreeAndTheSessionNameGoToClaudeAndNameTheTask() {
        Local l(CLAUDE_STREAM("a_plain_text"), true);
        l.start();
        l.chooseCasa();
        l.h.click(l.h.find("openFolderName"));
        l.h.type("portao novo");
        QTRY_VERIFY(laidOut(l.h, "openFolderWorktree"));
        l.h.click(l.h.find("openFolderWorktree"));
        l.h.click(l.h.find("openFolderStart"));
        QTRY_VERIFY(l.process());
        QVERIFY(l.process()->options().useWorktree);
        QCOMPARE(l.process()->options().worktree, QString("portao-novo"));
        QCOMPARE(l.process()->options().name, QString("portao novo"));
        l.send("oi");
        QTRY_COMPARE(l.h.api.localReports().size(), 1);
        QCOMPARE(l.h.api.localReports().first().report.title, QString("portao novo"));
    }

    void aFolderClaudeDoesNotKnowAsksBeforeTheLocalChatStarts() {
        Local l;
        testsupport::write(l.h.claudeJson, "{}");
        l.start();
        l.chooseCasa();
        l.h.click(l.h.find("openFolderStart"));
        QTRY_VERIFY(laidOut(l.h, "openFolderConfirmOpen"));
        QVERIFY(l.h.claudeCode.processes().isEmpty());
        // The button moves as the question is laid out: press until it was where it was clicked.
        QTRY_VERIFY([&] {
            QQuickItem *open = l.h.find("openFolderConfirmOpen");
            if (l.h.claudeCode.processes().isEmpty() && open && open->mapToScene(QPointF(open->width(), 0)).x() <= 1280)
                l.h.click(open);
            return !l.h.claudeCode.processes().isEmpty();
        }());
        QCOMPARE(l.process()->options().cwd, l.repo);
        QVERIFY(l.h.chat.tabs().first().toMap().value("local").toBool());
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    // Story 20, the assistant's route too: a new chat does not offer the server's Claude there either.
    void theAssistantRouteOffersNoServerClaudeInANewChat() {
        Local l;
        l.h.api.setModelOptions(ModelOptions::fromJson(QJsonDocument::fromJson(
            R"j({"companies":[
                 {"id":"anthropic","name":"Anthropic","models":[
                   {"id":"anthropic/claude-opus-5-5","name":"Opus","connections":[{"provider":"claude_code","name":"Claude (local)","model":"claude-opus-5-5","efforts":["medium"],"fast":false,"ultracode":false},
                     {"provider":"anthropic","name":"Anthropic","model":"claude-opus-5-5","efforts":["medium"],"fast":false,"ultracode":false}]},
                   {"id":"anthropic/claude-x","name":"Claude X","connections":[{"provider":"openrouter","name":"OpenRouter","model":"anthropic/claude-x","efforts":["medium"],"fast":false,"ultracode":false}]}]},
                 {"id":"qwen","name":"Qwen","models":[
                   {"id":"qwen/q","name":"Qwen","connections":[{"provider":"openrouter","name":"OpenRouter","model":"qwen/q","efforts":["medium"],"fast":false,"ultracode":false}]}]}],
                 "default":{"provider":"anthropic","model":"claude-opus-5-5","effort":"medium"}})j").object()));
        l.start();
        QCOMPARE(l.h.chat.route(), QString("steps"));
        QTRY_COMPARE(l.h.chat.modelChoices().size(), 1);
        QCOMPARE(l.h.chat.modelChoice().value("model").toString(), QString("qwen/q"));
        l.h.chat.chooseModel("anthropic", "claude-opus-5-5");
        l.h.chat.setDraft("oi");
        l.h.chat.send();
        QTRY_COMPARE(l.h.api.callCount("sendRequest"), 1);
        QVariantMap sent;
        for (const FakeApiClient::Call &call : l.h.api.calls())
            if (call.method == "sendRequest")
                sent = call.args;
        QCOMPARE(sent.value("model").toMap().value("model").toString(), QString("qwen/q"));
    }

    // Story 20: the Claude of model mode runs on the server, and the desktop does not offer it.
    void withoutAFolderTheModelRouteOffersNoServerClaude() {
        Local l;
        l.h.api.setModelOptions(ModelOptions::fromJson(QJsonDocument::fromJson(
            R"j({"companies":[
                 {"id":"anthropic","name":"Anthropic","models":[
                   {"id":"anthropic/claude-opus-5-5","name":"Opus","connections":[{"provider":"claude_code","name":"Claude (local)","model":"claude-opus-5-5","efforts":["medium"],"fast":false,"ultracode":false},
                     {"provider":"anthropic","name":"Anthropic","model":"claude-opus-5-5","efforts":["medium"],"fast":false,"ultracode":false}]},
                   {"id":"anthropic/claude-x","name":"Claude X","connections":[{"provider":"openrouter","name":"OpenRouter","model":"anthropic/claude-x","efforts":["medium"],"fast":false,"ultracode":false}]}]},
                 {"id":"qwen","name":"Qwen","models":[
                   {"id":"qwen/q","name":"Qwen","connections":[{"provider":"openrouter","name":"OpenRouter","model":"qwen/q","efforts":["medium"],"fast":false,"ultracode":false}]}]}],
                 "default":{"provider":"anthropic","model":"claude-opus-5-5","effort":"medium"}})j").object()));
        l.start();
        QTRY_COMPARE(l.h.chat.modelChoices().size(), 1);
        l.h.chat.chooseRoute("model");
        QCOMPARE(l.h.chat.modelChoices().size(), 1);
        QCOMPARE(l.h.chat.modelChoice().value("model").toString(), QString("qwen/q"));
        l.h.chat.chooseModel("anthropic", "claude-opus-5-5");
        l.h.chat.setDraft("oi");
        l.h.chat.send();
        QTRY_COMPARE(l.h.api.callCount("sendRequest"), 1);
        QVariantMap sent;
        for (const FakeApiClient::Call &call : l.h.api.calls())
            if (call.method == "sendRequest")
                sent = call.args;
        QCOMPARE(sent.value("model").toMap().value("provider").toString(), QString("openrouter"));
        QCOMPARE(sent.value("model").toMap().value("model").toString(), QString("qwen/q"));
    }

    void aServerWithOnlyItsClaudeHasNoModelRouteHere() {
        Local l;
        l.h.api.setModelOptions(ModelOptions::fromJson(QJsonDocument::fromJson(
            R"j({"companies":[{"id":"anthropic","name":"Anthropic","models":[
                   {"id":"anthropic/claude-opus-5-5","name":"Opus","connections":[{"provider":"anthropic","name":"Anthropic","model":"claude-opus-5-5","efforts":["medium"],"fast":false,"ultracode":false}]}]}],
                 "default":{"provider":"anthropic","model":"claude-opus-5-5","effort":"medium"}})j").object()));
        l.start();
        QTRY_VERIFY(!l.h.chat.routes().at(1).toMap().value("available").toBool()); // "model", once the options are in
        QVERIFY(l.h.chat.modelChoices().isEmpty()); // nothing but its Claude: the assistant picks its own
        l.h.chat.chooseRoute("model");
        QCOMPARE(l.h.chat.route(), QString("steps"));
        for (const QVariant &route : l.h.chat.routes())
            if (route.toMap().value("id") == "model")
                QVERIFY(!route.toMap().value("available").toBool());
    }

    // ---- The statuses ----

    void whileClaudeIsStillStartingTheTurnIsPreparing() {
        Local l;
        l.h.claudeCode.holdStart(true);
        l.start();
        l.open();
        QTRY_VERIFY(laidOut(l.h, "composerInput"));
        l.h.click(l.h.find("composerInput"));
        l.h.type("oi");
        l.h.key(Qt::Key_Return);
        QTRY_COMPARE(l.held(), QStringList{"preparing"});
        l.process()->startNow(7001);
        QTRY_COMPARE(l.held(), QStringList{"running"});
    }

    // The long wait: the program runs (a worktree hook, say) and has not answered `initialize`.
    void escWhileClaudeIsStillPreparingEndsAsCancelled() {
        Local l;
        l.h.claudeCode.setOnStart([](FakeClaudeProcess *process) { process->setAnswerControl(false); });
        l.start();
        l.open();
        l.send("oi");
        QTRY_COMPARE(l.held(), QStringList{"preparing"});
        l.h.key(Qt::Key_Escape);
        QTRY_VERIFY(l.process()->requestSubtypes().contains("interrupt"));
        l.process()->emitLine({{"type", "result"}, {"subtype", "error_during_execution"}, {"is_error", true},
                               {"terminal_reason", "aborted_streaming"}, {"num_turns", 1}});
        QTRY_COMPARE(l.held(), QStringList{"cancelled"});
    }

    void aPermissionAskIsWaitingAndTheAnswerGoesBackToRunning() {
        Local l(CLAUDE_STREAM("c_write_allow"));
        l.start();
        l.open();
        l.send("write it");
        l.process()->playThroughResult(); // stops at the request for permission
        QTRY_COMPARE(l.held(), QStringList{"waiting"});
        const QString ask = l.process()->awaitingAnswer();
        QTRY_VERIFY(laidOut(l.h, "claudeCardAllow_" + ask));
        l.h.click(l.h.find("claudeCardAllow_" + ask));
        QTRY_COMPARE(l.held(), QStringList{"running"});
        l.process()->playThroughResult();
        QTRY_COMPARE(l.held(), QStringList{"completed"});
        const LocalTurnReport last = l.h.api.localReports().last().report.turns.last();
        QVERIFY(!last.trace.isEmpty());
        QCOMPARE(last.trace.first().tool, QString("Write"));
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    void escIsCancelled() {
        Local l(CLAUDE_STREAM("e_interrupt"));
        l.start();
        l.open();
        l.send("count slowly");
        l.process()->play(20); // working; the recording was interrupted further on
        QTRY_COMPARE(l.held(), QStringList{"running"});
        l.h.key(Qt::Key_Escape);
        QTRY_VERIFY(l.process()->requestSubtypes().contains("interrupt"));
        l.process()->playThroughResult();
        QTRY_COMPARE(l.held(), QStringList{"cancelled"});
    }

    void aClaudeThatDiesMidTurnIsInterrupted() {
        Local l;
        l.start();
        l.open();
        l.send("oi");
        l.process()->playUntilResult();
        QTRY_COMPARE(l.held(), QStringList{"running"});
        l.process()->finish(137);
        QTRY_COMPARE(l.held(), QStringList{"interrupted"});
    }

    void aTurnThatEndsInAnErrorIsFailed() {
        Local l(CLAUDE_STREAM("i1_error_invalid_model"));
        l.start();
        l.open();
        l.send("oi");
        l.process()->playThroughResult();
        QTRY_COMPARE(l.held(), QStringList{"failed"});
    }

    void theOpenTurnIsSentAgainAsASignOfLife() {
        Local l;
        l.h.localChats.setHeartbeatInterval(40);
        l.start();
        l.open();
        l.send("oi");
        l.process()->playUntilResult();
        QTRY_COMPARE(l.held(), QStringList{"running"});
        const int sent = l.h.api.callCount("reportLocalChat");
        QTRY_VERIFY(l.h.api.callCount("reportLocalChat") >= sent + 2);
        QCOMPARE(l.held(), QStringList{"running"});
        l.process()->playThroughResult();
        QTRY_COMPARE(l.held(), QStringList{"completed"});
        const int over = l.h.api.callCount("reportLocalChat");
        QTest::qWait(150);
        QCOMPARE(l.h.api.callCount("reportLocalChat"), over); // nothing open, nothing to say
    }

    void closingTheTabOfARunningTurnInterruptsIt() {
        Local l;
        l.start();
        l.open();
        l.send("oi");
        l.process()->playUntilResult();
        QTRY_COMPARE(l.held(), QStringList{"running"});
        const QString session = l.sessionId();
        l.h.chat.closeActiveTab();
        l.h.chat.confirmClose();
        QTRY_VERIFY(l.h.api.localTurnStatuses(session).value(0).endsWith(":interrupted")); // `cancelled` is only Esc
    }

    // "Try again" sends the message once more: that turn is of the same chat task.
    void aTurnTriedAgainIsReportedToo() {
        Local l;
        l.start();
        l.open();
        l.send("oi");
        l.process()->playUntilResult();
        QTRY_COMPARE(l.held(), QStringList{"running"});
        l.process()->finish(137);
        QTRY_COMPARE(l.held(), QStringList{"interrupted"});
        l.h.chat.retryClaude();
        QTRY_COMPARE(l.h.claudeCode.processes().size(), 2);
        QTRY_VERIFY(l.process()->userTexts().contains("oi"));
        QTRY_COMPARE(l.held(), (QStringList{"interrupted", "running"}));
        l.process()->playThroughResult();
        QTRY_COMPARE(l.held(), (QStringList{"interrupted", "completed"}));
    }

    // Messages the CLI takes together are one turn: the API learns all of their text.
    void messagesRunAsOneTurnAreReportedWithAllTheirText() {
        Local l;
        l.start();
        l.open();
        l.send("oi");
        l.process()->playThroughResult();
        QTRY_COMPARE(l.held(), QStringList{"completed"});
        // A turn runs, two more wait behind it, and the CLI takes both at once.
        l.send("um");
        l.send("dois");
        l.send("tres");
        const QStringList uuids = l.process()->userUuids();
        const auto lifecycle = [&](const QString &uuid, const QString &state) {
            l.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", uuid}, {"state", state}});
        };
        l.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"is_error", false}, {"num_turns", 1}});
        lifecycle(uuids.value(2), "started");
        lifecycle(uuids.value(3), "started");
        QTRY_COMPARE(l.held(), (QStringList{"completed", "completed", "running"}));
        QTRY_COMPARE(l.h.api.localTurnTexts(l.sessionId()).value(2), QString("dois\ntres"));
    }

    // A name the person gave is the only title the desktop sends: without one the API titles the task itself.
    void onlyANameThePersonGaveIsSentAsTheTitle() {
        Local l;
        l.start();
        l.open();
        l.send("por favor, arrume o portao");
        QTRY_COMPARE(l.held(), QStringList{"running"});
        QVERIFY(l.h.api.localReports().first().report.title.isEmpty());
        QVERIFY(!l.h.api.localReports().first().report.toJson().contains("title"));
    }

    // `/clear` makes the process another conversation: the one it leaves has nothing left running.
    void clearEndsTheTurnsOfTheConversationItLeaves() {
        Local l(CLAUDE_STREAM("g_slash_clear"));
        l.h.localChats.setHeartbeatInterval(40);
        l.start();
        l.open();
        const QString before = l.sessionId();
        l.send("Reply with exactly: pong");
        l.process()->playThroughResult();
        QTRY_COMPARE(l.held(), QStringList{"completed"});
        l.h.chat.setDraft("/clear"); // typed in the box, Return would take from the `/` list
        l.h.chat.send();
        QTRY_VERIFY(l.process()->userTexts().contains("/clear"));
        l.process()->playThroughResult();
        QTRY_VERIFY(l.h.chat.claudeLive(before) == nullptr);
        QTRY_COMPARE(l.held(), (QStringList{"completed", "completed"}));
        QVERIFY(!l.h.localChats.hasOpenTurn("claude", before));
        const int sent = l.h.api.callCount("reportLocalChat");
        QTest::qWait(150);
        QCOMPARE(l.h.api.callCount("reportLocalChat"), sent); // no sign of life for a turn that is over
    }

    void secretsDoNotLeaveTheComputerInWhatIsReported() {
        Local l;
        l.start();
        l.open();
        l.send("use sk-abcdefghij0123456789 here");
        QTRY_COMPARE(l.held(), QStringList{"running"});
        QCOMPARE(l.h.api.localReports().first().report.turns.first().message, QString("use *** here"));
        // What went to `claude` is untouched.
        QVERIFY(l.process()->userTexts().contains("use sk-abcdefghij0123456789 here"));
    }

    // The same rules as the API (`redactSecrets`), case by case from the list both sides read.
    void theRedactionIsTheOneOfTheApi() {
        QFile file(QFINDTESTDATA("../../../packages/contracts/src/tasks/local-chat-redaction.vectors.json"));
        QVERIFY(file.open(QIODevice::ReadOnly));
        const QJsonArray cases = QJsonDocument::fromJson(file.readAll()).array();
        QVERIFY(!cases.isEmpty());
        const auto joined = [](const QJsonValue &value) {
            QString text;
            for (const QJsonValue &part : value.toArray())
                text += part.toString();
            return text;
        };
        for (const QJsonValue &value : cases) {
            const QJsonObject item = value.toObject();
            QCOMPARE(LocalChatReporter::redacted(joined(item.value("input"))), joined(item.value("expected")));
        }
    }

    // A summary is cut for the screen and for the API: a secret is taken out before the cut, never halved by it.
    void aLongToolSummaryDoesNotLeaveHalfASecret() {
        const QString command = QString(120, 'x') + " sk-abcdefghij0123456789abcdefghij";
        const TraceEntry entry = claudeToolPreview("Bash", {{"command", command}}, {});
        QVERIFY2(!entry.summary.contains("sk-"), qPrintable(entry.summary));
    }

    // A refusal for good (400, 403) ends the conversation's reporting: no card left "preparing", nothing sent again.
    void aRefusedReportLeavesNoCardAndIsNotSentAgain_data() {
        QTest::addColumn<int>("kind");
        QTest::addColumn<int>("status");
        QTest::newRow("400") << int(ApiError::Invalid) << 400;
        QTest::newRow("403") << int(ApiError::Forbidden) << 403;
    }
    void aRefusedReportLeavesNoCardAndIsNotSentAgain() {
        QFETCH(int, kind);
        QFETCH(int, status);
        Local l;
        l.h.localChats.setHeartbeatInterval(40);
        l.start();
        l.h.workspace.setExecDrawerExpanded(true);
        l.open();
        l.h.api.failNext("reportLocalChat", {ApiError::Kind(kind), status, 0, "no"}, 1000);
        l.send("oi");
        QTRY_VERIFY(l.h.api.callCount("reportLocalChat") >= 1);
        QTRY_COMPARE(l.h.find("executionDrawer")->property("total").toInt(), 0);
        const int sent = l.h.api.callCount("reportLocalChat");
        QTest::qWait(150);
        l.process()->playThroughResult();
        QTest::qWait(150);
        QCOMPARE(l.h.api.callCount("reportLocalChat"), sent);
        QCOMPARE(l.h.localChats.unsent(), 0);
    }

    void aTimedOutRequestIsSentAgain() {
        Local l;
        l.h.localChats.setRetryInterval(30);
        l.start();
        l.open();
        l.h.api.failNext("reportLocalChat", {ApiError::Invalid, 408, 0, {}});
        l.send("oi");
        QTRY_COMPARE(l.held(), QStringList{"running"});
    }

    // What the server asked to be waited for is waited for, whatever happens in the chat meanwhile.
    void aRateLimitIsWaitedOutEvenWhenTheTurnChanges() {
        Local l;
        l.h.localChats.setRetryInterval(30);
        l.start();
        l.open();
        l.h.api.failNext("reportLocalChat", {ApiError::RateLimited, 429, 1, {}});
        l.send("oi");
        QTRY_COMPARE(l.h.api.callCount("reportLocalChat"), 1);
        QElapsedTimer waited;
        waited.start();
        l.process()->playThroughResult();
        QTest::qWait(200);
        QCOMPARE(l.h.api.callCount("reportLocalChat"), 1);
        QTRY_COMPARE(l.held(), QStringList{"completed"});
        QVERIFY(waited.elapsed() >= 700);
    }

    // ---- The card ----

    void theCardIsInTheExecutionDrawerFromTheFirstMessageAndOnlyOnce() {
        Local l;
        l.start();
        l.h.workspace.setExecDrawerExpanded(true);
        l.open();
        l.h.api.holdReplies(true);
        l.send("arrume o portao");
        QTRY_VERIFY(laidOut(l.h, "executionDrawer"));
        QCOMPARE(l.h.find("executionDrawer")->property("total").toInt(), 1);
        l.h.api.holdReplies(false);
        const QString task = l.h.api.localTaskId(l.sessionId());
        QTRY_VERIFY(laidOut(l.h, "executionRow-" + task));
        l.process()->playUntilResult();
        QTRY_COMPARE(textOf(l.h.find("executionRow-" + task), "executionStatus"), QString("Running"));
        // Claude Code lists the process as working too: it is the same chat, so it is not drawn twice.
        const QString session = l.sessionId();
        l.h.claudeFolder.addRegistry("4343", l.process()->pid(),
                                     {{"sessionId", session}, {"cwd", l.repo}, {"entrypoint", "sdk-cli"}, {"status", "busy"},
                                      {"updatedAt", QDateTime::currentMSecsSinceEpoch()}});
        l.h.claudeFolder.setLive(l.process()->pid(), l.h.claudeFolder.procStartOf(l.process()->pid()));
        l.h.claudeStore.refresh();
        QCOMPARE(l.h.claudeStore.session(session).value("status").toString(), QString("busy"));
        QCOMPARE(l.h.find("executionDrawer")->property("total").toInt(), 1);
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    // ---- The tab (ticket 289): the tab of a chat task like the others ----

    void theTabOfALocalChatIsTheTabOfAChatTask() {
        Local l;
        l.start();
        l.open();
        // No name and no message yet: a new chat task of the project, not "a Claude session".
        QTRY_VERIFY(laidOut(l.h, "chatTabTitle_0"));
        QCOMPARE(textOf(l.h.window()->contentItem(), "chatTabTitle_0"), QString("New chat task"));
        QVERIFY(!l.h.find("chatTabClaude_0"));
        QTRY_VERIFY(laidOut(l.h, "chatTabProject_0"));
        // The mark of the project.
        QCOMPARE(l.h.find("chatTabProject_0")->property("glyph").toString(), kCasa.glyph);
        QCOMPARE(l.h.find("chatTabProject_0")->property("hue").toInt(), kCasa.hue);
        // The right bar names the project, not the folder.
        QTRY_COMPARE(textOf(l.h.window()->contentItem(), "rightBarItem-project-label"), QString("Casa"));
        QCOMPARE(textOf(l.h.window()->contentItem(), "chatWelcomeTitle"), QString("New chat task"));
        // The route is fixed and says where it runs; the controls of the local engine stay.
        QTRY_VERIFY(laidOut(l.h, "composerRoute"));
        QCOMPARE(textOf(l.h.find("composerRoute"), "composerRouteLabel"), QString("Claude (local)"));
        QVERIFY(l.h.chat.routeLocked());
        QVERIFY(!l.h.shown("composerModel"));
        QTRY_VERIFY(laidOut(l.h, "composerClaudeModel"));
        QVERIFY(laidOut(l.h, "composerMode"));
        // The code title from the first message on.
        l.send("arrume o portao");
        QTRY_COMPARE(textOf(l.h.window()->contentItem(), "chatTabTitle_0"), QString("arrume o portao"));
        // Its card is the one in front, as for any chat task.
        const QString task = l.h.api.localTaskId(l.sessionId());
        QTRY_VERIFY(!task.isEmpty());
        QTRY_COMPARE(l.h.workspace.activeConversationId(), task);
        // The name the task has in the API is the tab's.
        l.process()->playThroughResult();
        l.h.api.renameThread(task, "Portao da garagem");
        l.h.workspace.notifyTasksChanged();
        QTRY_COMPARE(textOf(l.h.window()->contentItem(), "chatTabTitle_0"), QString("Portao da garagem"));
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    // Story 47: one panel with the project (and its folder link) and, below, the folder Claude runs in.
    void theProjectPanelOfALocalChatHasTheProjectAndTheFolderClaudeRunsInWithoutOverlapping() {
        Local l;
        l.start();
        l.open();
        l.h.workspace.openTool("project");
        QTRY_VERIFY(laidOut(l.h, "projectHeader"));
        QTRY_VERIFY(laidOut(l.h, "projectFolder"));
        QTRY_VERIFY(laidOut(l.h, "claudeProjectFolder"));
        QCOMPARE(textOf(l.h.window()->contentItem(), "claudeProjectFolder"), l.repo);
        QQuickItem *link = l.h.find("projectFolder");
        QQuickItem *claude = l.h.find("claudeProjectPanel");
        QTRY_VERIFY(claude->mapToScene(QPointF(0, 0)).y() >= link->mapToScene(QPointF(0, link->height())).y());
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    // Story 45 and the ticket's drawer: what runs outside Candeia is not listed anywhere.
    void aClaudeCodeSessionOfTheTerminalIsNotInTheExecutionDrawer() {
        Local l;
        l.h.claudeFolder.addRegistry("4343", 4343,
                                     {{"sessionId", kSession}, {"cwd", l.repo}, {"entrypoint", "cli"}, {"status", "waiting"},
                                      {"updatedAt", QDateTime::currentMSecsSinceEpoch()}});
        l.h.claudeFolder.setLive(4343, l.h.claudeFolder.procStartOf(4343));
        l.start();
        QTRY_VERIFY(l.h.api.callCount("listThreads") >= 1);
        QCOMPARE(l.h.find("executionDrawer")->property("total").toInt(), 0);
        QVERIFY(!l.h.find("executionRow-claude-" + kSession));
    }

    // The session of a local chat may be running in a terminal too: two processes never write one history.
    void aLocalChatOpenInATerminalIsOnlyFollowedUntilItIsContinuedHereAsANewLocalChat() {
        Local l;
        l.h.api.seedLocalChat(kSession, kCasa, {doneTurn("turn-1", "oi", "pronto")});
        l.h.claudeFolder.addTranscriptText(kSession, l.repo, savedLine(kSession, l.repo), QDateTime::currentDateTimeUtc().addSecs(-3600));
        l.h.claudeFolder.addRegistry("4343", 4343,
                                     {{"sessionId", kSession}, {"cwd", l.repo}, {"entrypoint", "cli"}, {"status", "idle"},
                                      {"updatedAt", QDateTime::currentMSecsSinceEpoch()}});
        l.h.claudeFolder.setLive(4343, l.h.claudeFolder.procStartOf(4343));
        l.start();
        const QString task = l.h.api.localTaskId(kSession);
        QTRY_VERIFY(laidOut(l.h, "threadRow-" + task));
        l.h.click(l.h.find("threadRow-" + task));
        QTRY_VERIFY(laidOut(l.h, "claudeBanner"));
        QTRY_VERIFY(laidOut(l.h, "composerContinueHere"));
        l.h.click(l.h.find("composerContinueHere"));
        QTRY_COMPARE(l.h.chat.tabs().size(), 2);
        const QVariantMap copy = l.h.chat.tabs().last().toMap();
        QVERIFY(copy.value("local").toBool());
        QCOMPARE(copy.value("projectName").toString(), QString("Casa"));
        QCOMPARE(copy.value("route").toString(), QString("local"));
        l.send("de novo");
        QVERIFY(l.process()->options().fork);
        // Another conversation, so another chat task of the same project.
        QTRY_VERIFY(!l.h.api.localReports().isEmpty());
        const FakeApiClient::LocalReport report = l.h.api.localReports().last();
        QCOMPARE(report.sessionId, l.process()->options().sessionId);
        QCOMPARE(report.report.projectId, kCasa.id);
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    // ---- Without the network ----

    void whatCouldNotBeSentIsSentAgainInOrderWithoutRepeatingATurn() {
        Local l(CLAUDE_STREAM("k_queued_messages"));
        l.h.localChats.setRetryInterval(30);
        l.start();
        l.open();
        l.h.api.failNext("reportLocalChat", {ApiError::Network, 0, 0, "offline"}, 1000);
        l.send("first");
        l.process()->playThroughResult();
        QTRY_VERIFY(l.h.api.callCount("reportLocalChat") >= 2);
        l.send("second");
        l.process()->playThroughResult();
        QVERIFY(l.held().isEmpty());
        l.h.api.failNext("reportLocalChat", {ApiError::Unavailable, 503, 0, {}}, 1); // the network is back, one 503 left
        QTRY_COMPARE(l.held(), (QStringList{"completed", "completed"}));
        const QStringList ids = l.h.api.localTurnStatuses(l.sessionId());
        QCOMPARE(ids.value(0).section(':', 0, 0), l.process()->userUuids().value(0));
        QCOMPARE(ids.value(1).section(':', 0, 0), l.process()->userUuids().value(1));
        QCOMPARE(l.h.localChats.unsent(), 0);
    }

    void aTurnLeftOpenByThePreviousRunIsReportedInterruptedWhenTheAppOpens() {
        Local l;
        const QString account = QString::fromLatin1(QUrl::toPercentEncoding(l.h.session.baseUrl() + "|01USER00000000000000000000"));
        l.h.settings.setValue("localChat/outbox/" + account,
                              QString("[{\"program\":\"claude\",\"sessionId\":\"%1\",\"projectId\":\"%2\",\"taskId\":\"\",\"turns\":[{\"dirty\":false,"
                                      "\"turn\":{\"id\":\"turn-1\",\"message\":\"oi\",\"status\":\"running\","
                                      "\"startedAt\":\"2026-12-06T10:00:00.000Z\"}}]}]")
                                  .arg(kSession, kCasa.id));
        l.start();
        QTRY_COMPARE(l.h.api.localTurnStatuses(kSession), QStringList{"turn-1:interrupted"});
        QTRY_COMPARE(l.h.localChats.unsent(), 0);
    }

    void anExpiredSessionFollowsTheSignInFlow() {
        Local l;
        l.start();
        l.open();
        l.h.api.failNext("reportLocalChat", {ApiError::Unauthorized, 401, 0, {}});
        l.send("oi");
        QTRY_COMPARE(l.h.api.callCount("reportLocalChat"), 1);
        l.h.api.simulateExpiry();
        QTRY_COMPARE(l.h.session.state(), QString("signedOut"));
        QCOMPARE(l.h.localChats.unsent(), 1); // kept for the next sign-in
        QTRY_VERIFY(!l.h.store.stored(l.h.session.baseUrl()).isValid());
        QVERIFY(l.h.signIn());
        QTRY_COMPARE(l.held(), QStringList{"running"});
    }

    // ---- Reopening ----

    void reopeningFromTheListResumesTheSameClaudeSessionInTheProjectFolder() {
        Local l;
        l.h.api.seedLocalChat(kSession, kCasa, {doneTurn("turn-1", "oi", "pronto")});
        l.h.claudeFolder.addTranscriptText(kSession, l.repo, savedLine(kSession, l.repo), QDateTime::currentDateTimeUtc().addSecs(-3600));
        l.start();
        const QString task = l.h.api.localTaskId(kSession);
        QTRY_VERIFY(laidOut(l.h, "threadRow-" + task));
        l.h.click(l.h.find("threadRow-" + task));
        QTRY_COMPARE(l.h.chat.activeKind(), QString("claude"));
        QTRY_VERIFY(!l.h.shown("composerReadOnly"));
        QVERIFY(l.h.claudeCode.processes().isEmpty()); // resumed at the next message
        l.send("de novo");
        QCOMPARE(l.process()->options().resumeId, kSession);
        QCOMPARE(l.process()->options().cwd, l.repo);
        l.process()->playThroughResult();
        QTRY_COMPARE(l.h.api.localTurnStatuses(kSession).size(), 2);
        QTRY_VERIFY(l.h.api.localTurnStatuses(kSession).value(1).endsWith(":completed"));
        QCOMPARE(l.h.api.localTaskId(kSession), task);
        QCOMPARE(l.h.api.callCount("sendRequest"), 0);
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    void withoutTheSessionOnThisComputerTheChatIsOnlyRead() {
        Local l;
        l.h.api.seedLocalChat(kSession, kCasa, {doneTurn("turn-1", "oi", "pronto")});
        l.start();
        const QString task = l.h.api.localTaskId(kSession);
        QTRY_VERIFY(laidOut(l.h, "threadRow-" + task));
        l.h.click(l.h.find("threadRow-" + task));
        QTRY_VERIFY(laidOut(l.h, "composerReadOnly"));
        QVERIFY(textOf(l.h.window()->contentItem(), "composerReadOnly").startsWith("Read only. This chat runs on"));
        QCOMPARE(l.h.chat.activeKind(), QString("task"));
        QVERIFY(!l.h.shown("composerInput"));
        QVERIFY(!l.h.shown("composerRoute")); // no server Claude in its place
        QVERIFY_NO_QML_WARNINGS(l.h);
    }

    // The session ids of two programs are two conversations: Claude does not resume another one's.
    void aChatOfAnotherProgramIsOnlyReadEvenWithAClaudeSessionOfTheSameId() {
        Local l;
        l.h.api.seedLocalChat(kSession, kCasa, {doneTurn("turn-1", "oi", "pronto")}, "codex");
        l.h.claudeFolder.addTranscriptText(kSession, l.repo, savedLine(kSession, l.repo), QDateTime::currentDateTimeUtc().addSecs(-3600));
        l.start();
        const QString task = l.h.api.localTaskId(kSession);
        QTRY_VERIFY(laidOut(l.h, "threadRow-" + task));
        l.h.click(l.h.find("threadRow-" + task));
        QTRY_VERIFY(laidOut(l.h, "composerReadOnly"));
        QCOMPARE(l.h.chat.activeKind(), QString("task"));
    }

    void withTheProjectFolderGoneTheChatIsOnlyRead() {
        Local l;
        l.h.api.seedLocalChat(kSession, kCasa, {doneTurn("turn-1", "oi", "pronto")});
        l.h.claudeFolder.addTranscriptText(kSession, l.repo, savedLine(kSession, l.repo), QDateTime::currentDateTimeUtc().addSecs(-3600));
        l.start();
        l.h.folderLinks.unlink(kCasa.id);
        const QString task = l.h.api.localTaskId(kSession);
        QTRY_VERIFY(laidOut(l.h, "threadRow-" + task));
        l.h.click(l.h.find("threadRow-" + task));
        QTRY_VERIFY(laidOut(l.h, "composerReadOnly"));
        QCOMPARE(l.h.chat.activeKind(), QString("task"));
    }
};

QTEST_MAIN(LocalChatUiTests)
#include "localchat_ui_tests.moc"
