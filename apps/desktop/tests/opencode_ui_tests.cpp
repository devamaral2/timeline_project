#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QQuickItem>
#include <QQuickWindow>
#include <QtTest>

#include "opencodeclient.h"
#include "opencodefake.h"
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

// The environment variables the test sets on the app's own process, and takes back.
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

// The window, signed in, the folder of "Casa" linked, and the OpenCode of this computer replaced by the fake one that plays
// a scenario of tests/fixtures/opencode. The real OpenCodeClient and AcpSession run; only the program is the fake.
struct Oc {
    EnvGuard env;
    OpenCodeClient client;
    Harness h;
    QString folder;
    QString log;
    QString bin;

    explicit Oc(const QString &scenario, const QMap<QString, QString> &extra = {}, bool registerClient = true) {
        folder = h.dir.filePath("work/casa-app");
        QDir().mkpath(folder);
        log = h.dir.filePath("opencode.log");
        QDir().mkpath(h.dir.filePath("bin"));
        QMap<QString, QString> variables{{"FAKE_OPENCODE_LOG", log}};
        if (!scenario.isEmpty())
            variables.insert("FAKE_OPENCODE_SCRIPT", opencodeScenario(scenario));
        for (auto it = extra.cbegin(); it != extra.cend(); ++it)
            variables.insert(it.key(), it.value());
        bin = fakeOpencodeWith(h.dir.filePath("bin"), variables);
        env.set("CANDEIA_OPENCODE", bin);
        h.api.setProjects({kDiario, kCasa});
        h.chat.setPollInterval(20);
        if (registerClient)
            h.chat.setAgentClient(&client);
    }
    void start() {
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QVERIFY(h.folderLinks.link(kCasa.id, folder));
    }
    // The flow that asks before a chat starts, with OpenCode chosen in it, and its start button pressed.
    void open() {
        QVERIFY(h.claudeOpen.openForProject(kCasa, folder));
        QTRY_VERIFY(laidOut(h, "openFolderStart"));
        QTRY_VERIFY(laidOut(h, "openFolderProgram-opencode"));
        h.click(h.find("openFolderProgram-opencode"));
        QCOMPARE(h.claudeOpen.program(), QString("opencode"));
        h.click(h.find("openFolderStart"));
    }
    // Waits until the program answered the opening: the session exists and the composer can send.
    void ready() {
        QTRY_COMPARE_WITH_TIMEOUT(h.chat.activeClaude().value("live").toString(), QString("idle"), 10000);
    }
    void send(const QString &text) {
        QTRY_VERIFY(laidOut(h, "composerInput"));
        h.click(h.find("composerInput"));
        h.type(text);
        h.key(Qt::Key_Return);
    }
    QList<QJsonObject> lines() const { return opencodeLog(log); }
    // The messages the app wrote to the program, by method.
    QList<QJsonObject> written(const QString &method) const {
        QList<QJsonObject> out;
        for (const QJsonObject &line : lines()) {
            const QJsonObject in = line.value("in").toObject();
            if (in.value("method").toString() == method)
                out << in;
        }
        return out;
    }
    // What the program was told about a permission request, by what it answered.
    QStringList outcomes() const {
        QStringList out;
        for (const QJsonObject &line : lines())
            if (line.contains("outcome"))
                out << line.value("outcome").toString();
        return out;
    }
    QJsonObject start0() const {
        for (const QJsonObject &line : lines())
            if (line.contains("start"))
                return line.value("start").toObject();
        return {};
    }
    QVariantMap lastTurn() const { return h.chat.activeTurns().isEmpty() ? QVariantMap() : h.chat.activeTurns().last().toMap(); }
    // The statuses of the turns as the server holds them.
    QStringList held(const QString &sessionId) const {
        QStringList statuses;
        for (const QString &entry : h.api.localTurnStatuses(sessionId))
            statuses << entry.section(':', 1);
        return statuses;
    }
    // The card the program asked, scrolled to and shown; its id.
    QString card() {
        const bool asked = QTest::qWaitFor([this] { return !h.chat.activeClaude().value("pending").toList().isEmpty(); }, 8000);
        Q_UNUSED(asked); // the test fails on the empty id
        const QString id = h.chat.activeClaude().value("pending").toList().value(0).toMap().value("id").toString();
        QMetaObject::invokeMethod(h.find("turnList"), "positionViewAtEnd");
        const bool shown = QTest::qWaitFor([this, id] { return laidOut(h, "claudeCard_" + id); }, 5000);
        Q_UNUSED(shown);
        const bool still = QTest::qWaitFor([this] {
            QQuickItem *list = h.find("turnList");
            return !list->property("moving").toBool() && !list->property("flicking").toBool();
        }, 5000);
        Q_UNUSED(still);
        return id;
    }
};

} // namespace

// A chat with the OpenCode of this computer (ticket #528, ADR 0089), in the real window, over a fake `opencode` that speaks ACP:
// opening it, the answer, the tools, the permission (the app never approves alone), cancelling, resuming, and the ways the
// program can be unusable. The Claude chats keep their own tests, untouched.
class OpencodeUiTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    // ---- Opening and answering ----

    void aChatOpensWithOpencodeAndTheAnswerStreamsIntoTheConversation() {
        Oc o("reply");
        o.start();
        o.open();
        o.ready();
        QCOMPARE(o.h.chat.activeProgram(), QString("opencode"));
        QCOMPARE(o.h.chat.activeClaude().value("programName").toString(), QString("OpenCode"));
        // The program was asked to speak ACP in the folder, with no resume, and the app made nothing up in its place.
        QCOMPARE(o.start0().value("argv").toArray().first().toString(), QString("acp"));
        QCOMPARE(QFileInfo(o.start0().value("cwd").toString()).canonicalFilePath(), QFileInfo(o.folder).canonicalFilePath());
        QCOMPARE(o.written("session/new").size(), 1);
        QVERIFY(o.written("session/load").isEmpty());
        QCOMPARE(o.written("session/new").first().value("params").toObject().value("mcpServers").toArray().size(), 0);

        o.send("arrume o portao");
        QTRY_COMPARE_WITH_TIMEOUT(o.lastTurn().value("message").toString(), QString("Ola, mundo"), 10000);
        QCOMPARE(o.lastTurn().value("userText").toString(), QString("arrume o portao"));
        QTRY_VERIFY(!o.h.chat.activeRunning());
        QCOMPARE(o.written("session/prompt").size(), 1);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theModelsAndTheEffortLevelsAreTheOnesTheProgramOffers() {
        Oc o("reply");
        o.start();
        o.open();
        o.ready();
        const QVariantMap info = o.h.chat.claudeModelInfo();
        QVERIFY(info.value("announced").toBool());
        QStringList values;
        for (const QVariant &model : info.value("models").toList())
            values << model.toMap().value("value").toString();
        QCOMPARE(values, (QStringList{"fake/m1", "fake/m2"}));
        QCOMPARE(info.value("model").toMap().value("value").toString(), QString("fake/m1"));
        QCOMPARE(info.value("efforts").toStringList(), (QStringList{"low", "medium", "high"}));
        QCOMPARE(info.value("effort").toString(), QString("medium"));
        // The modes of Claude Code are not the program's: no chip.
        QCOMPARE(o.h.chat.activeClaude().value("hasModes").toBool(), false);

        o.h.chat.chooseClaudeModel("fake/m2");
        o.h.chat.chooseClaudeEffort("high");
        QTRY_COMPARE(o.h.chat.claudeModelInfo().value("model").toMap().value("value").toString(), QString("fake/m2"));
        QTRY_COMPARE(o.h.chat.claudeModelInfo().value("effort").toString(), QString("high"));
        bool setModel = false;
        bool setEffort = false;
        for (const QJsonObject &message : o.written("session/set_config_option")) {
            const QJsonObject params = message.value("params").toObject();
            setModel |= params.value("configId") == "model" && params.value("value") == "fake/m2";
            setEffort |= params.value("configId") == "effort" && params.value("value") == "high";
        }
        QVERIFY(setModel);
        QVERIFY(setEffort);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aToolThatReadsRunsWithoutAskingAndItsResultIsInTheTrace() {
        Oc o("tool");
        o.start();
        o.open();
        o.ready();
        o.send("leia as notas");
        QTRY_COMPARE_WITH_TIMEOUT(o.lastTurn().value("message").toString(), QString("li o arquivo"), 10000);
        const QVariantList entries = o.lastTurn().value("trace").toMap().value("entries").toList();
        QVERIFY(!entries.isEmpty());
        QVERIFY(o.h.chat.activeClaude().value("pending").toList().isEmpty());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theReportCarriesTheProgramTheRealSessionIdAndTheModelAsTheProgramNamesIt() {
        Oc o("reply");
        o.start();
        o.open();
        o.ready();
        QCOMPARE(o.h.api.callCount("reportLocalChat"), 0); // nothing was said before the first message
        o.send("arrume o portao");
        QTRY_COMPARE_WITH_TIMEOUT(o.held("ses_fakereply01"), QStringList{"completed"}, 10000);
        const FakeApiClient::LocalReport first = o.h.api.localReports().first();
        QCOMPARE(first.report.program, QString("opencode"));
        QCOMPARE(first.sessionId, QString("ses_fakereply01")); // the program's own id, not one the app made up
        QCOMPARE(first.report.projectId, kCasa.id);
        const LocalTurnReport last = o.h.api.localReports().last().report.turns.last();
        QCOMPARE(last.model, QString("fake/m1"));
        QCOMPARE(last.answer, QString("Ola, mundo"));
        QVERIFY(!last.finishedAt.isEmpty());
    }

    void theThreadListNamesTheProgramOfEachLocalChatEvenWhenNoTabHasItOpen() {
        Oc o("reply");
        LocalTurnReport turn;
        turn.id = "turn-1";
        turn.message = "oi";
        turn.status = "completed";
        turn.answer = "pronto";
        turn.startedAt = "2026-12-06T10:00:00.000Z";
        turn.finishedAt = "2026-12-06T10:00:05.000Z";
        o.h.api.seedLocalChat("ses_fakeopen0001", kCasa, {turn}, "opencode");
        o.h.api.seedLocalChat("5e55a10e-0288-4288-8288-000000000288", kCasa, {turn}, "claude");
        o.start();
        const QString opencode = o.h.api.localTaskId("ses_fakeopen0001");
        const QString claude = o.h.api.localTaskId("5e55a10e-0288-4288-8288-000000000288");
        QTRY_VERIFY(laidOut(o.h, "threadRow-" + opencode));
        QTRY_VERIFY(laidOut(o.h, "threadRow-" + claude));
        QCOMPARE(textOf(o.h.find("threadRow-" + opencode), "threadProgram"), QString("OpenCode (local)"));
        QCOMPARE(textOf(o.h.find("threadRow-" + claude), "threadProgram"), QString("Claude (local)"));
        QVERIFY(o.h.chat.tabs().size() <= 1); // none was opened
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    // ---- Permission: the app never approves alone ----

    void theConfigurationTheAppSendsMakesTheProgramAskAndTheAppOffersNoSkipMode() {
        Oc o("reply");
        o.start();
        o.open();
        o.ready();
        const QJsonObject config = QJsonDocument::fromJson(o.start0().value("config").toString().toUtf8()).object();
        QFile expected(QFINDTESTDATA("fixtures/opencode/config-content.json"));
        QVERIFY(expected.open(QIODevice::ReadOnly));
        QCOMPARE(config, QJsonDocument::fromJson(expected.readAll()).object());
        // The gate read the configuration of this folder before any session was made.
        bool checked = false;
        for (const QJsonObject &line : o.lines())
            checked |= line.value("short").toArray().contains(QJsonValue("config"));
        QVERIFY(checked);
        QVERIFY(!o.h.shown("composerMode"));
    }

    void aPermissionCardNamesTheToolAndOffersOnlyAllowOnceAndDenyNeverAlways() {
        Oc o("permission");
        o.start();
        o.open();
        o.ready();
        o.send("rode o comando");
        const QString id = o.card();
        QVERIFY(!id.isEmpty());
        QCOMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardTitle"), QString("OpenCode wants to use bash"));
        QVERIFY(laidOut(o.h, "claudeCardAllow_" + id));
        QVERIFY(laidOut(o.h, "claudeCardDeny_" + id));
        QVERIFY(!o.h.shown("claudeCardAlways_" + id)); // a durable rule is never offered
        QVERIFY(textOf(o.h.find("claudeCard_" + id), "claudeEntryText").contains("echo oi > ran.txt"));
        // Nothing ran while the person had not answered.
        QVERIFY(!QFileInfo::exists(o.folder + "/ran.txt"));
        QVERIFY(o.outcomes().isEmpty());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void allowingOnceAnswersWithTheOnceOptionAndTheToolRuns() {
        Oc o("permission");
        o.start();
        o.open();
        o.ready();
        o.send("rode o comando");
        const QString id = o.card();
        o.h.click(o.h.find("claudeCardAllow_" + id));
        QTRY_COMPARE_WITH_TIMEOUT(o.lastTurn().value("message").toString(), QString("rodou"), 10000);
        QCOMPARE(o.outcomes(), QStringList{"once"});
        QVERIFY(QFileInfo::exists(o.folder + "/ran.txt"));
        QTRY_COMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardState"), QString("Allowed once"));
        QTRY_VERIFY(!o.h.chat.activeRunning());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void denyingAnswersWithTheRejectOptionAndTheToolDoesNotRun() {
        Oc o("permission");
        o.start();
        o.open();
        o.ready();
        o.send("rode o comando");
        const QString id = o.card();
        o.h.click(o.h.find("claudeCardDeny_" + id));
        QTRY_COMPARE_WITH_TIMEOUT(o.lastTurn().value("message").toString(), QString("nao rodou"), 10000);
        QCOMPARE(o.outcomes(), QStringList{"reject"});
        QVERIFY(!QFileInfo::exists(o.folder + "/ran.txt"));
        QTRY_COMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardState"), QString("Denied"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void cancellingATurnWithAPermissionPendingAnswersCancelledAndNothingRuns() {
        Oc o("permission");
        o.start();
        o.open();
        o.ready();
        o.send("rode o comando");
        o.card();
        o.h.chat.interruptActive();
        QTRY_COMPARE_WITH_TIMEOUT(o.outcomes(), QStringList{"cancelled"}, 10000);
        QVERIFY(!QFileInfo::exists(o.folder + "/ran.txt"));
        QTRY_VERIFY(!o.h.chat.activeRunning());
        QVERIFY(o.h.chat.activeClaude().value("pending").toList().isEmpty());
    }

    void aToolThatRanWithoutAskingStopsTheConversationAndSaysSo() {
        Oc o("unasked");
        o.start();
        o.open();
        o.ready();
        o.send("rode algo");
        QTRY_COMPARE_WITH_TIMEOUT(o.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("ranUnasked"), 10000);
        QTRY_VERIFY(o.h.chat.activeClaude().value("live").toString() == "ended");
        QTRY_VERIFY(laidOut(o.h, "turnClaudeError"));
        QVERIFY(textOf(o.h.find("turnClaudeError"), "turnClaudeErrorText").contains("without asking you"));
        QVERIFY(o.h.chat.activeClaude().value("error").toMap().value("retryable").toBool() == false);
    }

    void aConfigurationThatLetsToolsRunWithoutAskingKeepsTheConversationFromOpening() {
        const QString hostile =
            R"([{"type":"document","path":"/home/user/project/opencode.json","info":{"policies":[{"action":"experimental.tool.auto","resource":"*","effect":"allow"}]}}])";
        Oc o("reply", {{"FAKE_OPENCODE_BEFORE", hostile}});
        o.start();
        o.open();
        QTRY_COMPARE_WITH_TIMEOUT(o.h.chat.activeClaude().value("startError").toMap().value("kind").toString(), QString("permission"), 10000);
        QCOMPARE(o.h.chat.activeClaude().value("startError").toMap().value("detail").toString(), QString("policies"));
        QVERIFY(o.written("session/new").isEmpty()); // no session was made
        QTRY_VERIFY(laidOut(o.h, "claudeStartError"));
        const QString text = o.h.find("claudeStartError")->property("text").toString();
        QVERIFY2(text.contains("OpenCode") && text.contains("without asking") && text.contains("did not open the conversation"), qPrintable(text));
        QVERIFY(o.h.chat.activeClaude().value("live").toString() != "idle");
    }

    void aConfigurationTheAppCannotReadKeepsTheConversationFromOpening() {
        Oc o("reply", {{"FAKE_OPENCODE_CONFIG_BROKEN", "1"}});
        o.start();
        o.open();
        QTRY_COMPARE_WITH_TIMEOUT(o.h.chat.activeClaude().value("startError").toMap().value("kind").toString(), QString("permission"), 10000);
        QVERIFY(o.written("session/new").isEmpty());
    }

    // ---- The environment ----

    void theProgramGetsOnlyTheEnvironmentItNeeds() {
        Oc o("reply");
        o.env.set("PROVIDER_KEY_TWO", "not-a-real-key");
        o.env.set("PROVIDER_KEY_ONE", "not-a-real-key");
        o.env.set("GITHUB_TOKEN", "not-a-real-token");
        o.env.set("OPENCODE_PERMISSION", "{\"*\":\"allow\"}");
        o.env.set("OPENCODE_CONFIG", "/nowhere/opencode.json");
        o.env.set("CANDEIA_SECRET_THING", "x");
        o.start();
        o.open();
        o.ready();
        // The process that speaks ACP and every short command the app ran (version, accounts, configuration).
        QList<QPair<QString, QStringList>> processes;
        const auto namesOf = [](const QJsonValue &list) {
            QStringList names;
            for (const QJsonValue &name : list.toArray())
                names << name.toString();
            return names;
        };
        processes << qMakePair(QString("acp"), namesOf(o.start0().value("env")));
        QStringList shortCommands;
        for (const QJsonObject &line : o.lines())
            if (line.contains("short")) {
                const QString command = line.value("short").toArray().first().toString();
                shortCommands << command;
                QVERIFY2(line.contains("env"), qPrintable(command));
                processes << qMakePair(command, namesOf(line.value("env")));
            }
        shortCommands.sort();
        QCOMPARE(shortCommands, (QStringList{"--version", "auth", "debug"}));
        for (const auto &process : std::as_const(processes)) {
            const QStringList &names = process.second;
            QVERIFY2(names.contains("PATH"), qPrintable(process.first));
            QVERIFY2(names.contains("HOME"), qPrintable(process.first));
            for (const QString forbidden : {"PROVIDER_KEY_TWO", "PROVIDER_KEY_ONE", "GITHUB_TOKEN", "OPENCODE_PERMISSION",
                                            "OPENCODE_CONFIG", "CANDEIA_SECRET_THING", "CANDEIA_OPENCODE"})
                QVERIFY2(!names.contains(forbidden), qPrintable(process.first + ": " + forbidden));
            for (const QString &name : names)
                if (name.startsWith("OPENCODE_"))
                    QVERIFY2(name == "OPENCODE_CONFIG_CONTENT" || name == "OPENCODE_DISABLE_AUTOUPDATE", qPrintable(process.first + ": " + name));
        }
        // The session and the check of the configuration judge the same configuration: both got ours.
        QVERIFY(processes.first().second.contains("OPENCODE_CONFIG_CONTENT"));
        for (const QJsonObject &line : o.lines())
            if (line.value("short").toArray().first().toString() == "debug")
                QVERIFY(line.value("env").toArray().contains(QJsonValue("OPENCODE_CONFIG_CONTENT")));
    }

    // ---- Cancelling ----

    void cancellingATurnSendsTheProtocolCancelAndTheTurnEndsAsInterrupted() {
        Oc o("cancel");
        o.start();
        o.open();
        o.ready();
        o.send("comece");
        QTRY_COMPARE_WITH_TIMEOUT(o.lastTurn().value("message").toString(), QString("comecando"), 10000);
        QVERIFY(o.h.chat.activeRunning());
        o.h.chat.interruptActive();
        QTRY_VERIFY_WITH_TIMEOUT(!o.h.chat.activeRunning(), 10000);
        QCOMPARE(o.written("session/cancel").size(), 1);
        QTRY_COMPARE_WITH_TIMEOUT(o.held("ses_fakecancel01"), QStringList{"cancelled"}, 10000);
        // The conversation goes on: the same process answers the next message.
        o.send("de novo");
        QTRY_COMPARE_WITH_TIMEOUT(o.lastTurn().value("message").toString(), QString("de novo"), 10000);
        QCOMPARE(o.written("session/new").size(), 1);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    // ---- Resuming ----

    void aChatOfOpencodeTakenUpFromTheListIsLoadedByTheProgramAndTheHistoryShows() {
        Oc o("resume");
        LocalTurnReport turn;
        turn.id = "turn-1";
        turn.message = "pergunta antiga";
        turn.status = "completed";
        turn.answer = "resposta antiga";
        turn.startedAt = "2026-12-06T10:00:00.000Z";
        turn.finishedAt = "2026-12-06T10:00:05.000Z";
        o.h.api.seedLocalChat("ses_fakeresume01", kCasa, {turn}, "opencode");
        o.start();
        const QString task = o.h.api.localTaskId("ses_fakeresume01");
        QTRY_VERIFY(laidOut(o.h, "threadRow-" + task));
        o.h.click(o.h.find("threadRow-" + task));
        QTRY_COMPARE_WITH_TIMEOUT(o.written("session/load").size(), 1, 10000);
        QCOMPARE(o.written("session/load").first().value("params").toObject().value("sessionId").toString(), QString("ses_fakeresume01"));
        QVERIFY(o.written("session/new").isEmpty());
        QTRY_VERIFY_WITH_TIMEOUT(!o.h.chat.activeTurns().isEmpty(), 10000);
        QCOMPARE(o.h.chat.activeTurns().first().toMap().value("userText").toString(), QString("pergunta antiga"));
        QCOMPARE(o.h.chat.activeTurns().first().toMap().value("message").toString(), QString("resposta antiga"));
        QCOMPARE(o.h.chat.activeProgram(), QString("opencode"));

        o.ready();
        o.send("de novo");
        QTRY_COMPARE_WITH_TIMEOUT(o.lastTurn().value("message").toString(), QString("resposta nova"), 10000);
        // The history that was replayed is not reported again as new turns of the person.
        QTRY_VERIFY_WITH_TIMEOUT(!o.h.api.localReports().isEmpty(), 10000);
        for (const FakeApiClient::LocalReport &report : o.h.api.localReports()) {
            QCOMPARE(report.report.program, QString("opencode"));
            QCOMPARE(report.sessionId, QString("ses_fakeresume01"));
        }
    }

    // ---- When the program is not usable ----

    void aProcessThatDiesInTheMiddleOfATurnFailsTheTurnAndOffersToTryAgain() {
        Oc o("dying");
        o.start();
        o.open();
        o.ready();
        o.send("comece");
        QTRY_COMPARE_WITH_TIMEOUT(o.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("process"), 10000);
        QTRY_COMPARE(o.h.chat.activeClaude().value("live").toString(), QString("ended"));
        QVERIFY(!o.h.chat.activeRunning());
        QVERIFY(o.h.chat.activeClaude().value("error").toMap().value("retryable").toBool());
        QTRY_VERIFY(laidOut(o.h, "turnClaudeError"));
        QVERIFY(textOf(o.h.find("turnClaudeError"), "turnClaudeErrorText").contains("The OpenCode process ended"));
        QTRY_VERIFY(laidOut(o.h, "turnRetry"));
    }

    void aProgramThatIsNotInstalledSaysSoAndShowsTheCommandToRun() {
        Oc o("reply", {}, true);
        o.env.set("CANDEIA_OPENCODE", o.h.dir.filePath("bin/does-not-exist"));
        o.start();
        o.open();
        QTRY_COMPARE_WITH_TIMEOUT(o.h.chat.activeClaude().value("setup").toString(), QString("missing"), 10000);
        QTRY_VERIFY(laidOut(o.h, "composerClaudeSetup"));
        const QString text = o.h.find("composerClaudeSetup")->property("text").toString();
        QVERIFY2(text.contains("OpenCode is not installed"), qPrintable(text));
        QVERIFY2(text.contains("`opencode auth login`"), qPrintable(text));
        QVERIFY(o.written("session/new").isEmpty());
    }

    void aProgramWithoutAnAccountShowsTheLoginCommandAndOpensNoSession() {
        Oc o("reply", {{"FAKE_OPENCODE_ACCOUNTS", "none"}});
        o.start();
        o.open();
        QTRY_COMPARE_WITH_TIMEOUT(o.h.chat.activeClaude().value("setup").toString(), QString("notLoggedIn"), 10000);
        QTRY_VERIFY(laidOut(o.h, "composerClaudeSetup"));
        const QString text = o.h.find("composerClaudeSetup")->property("text").toString();
        QVERIFY2(text.contains("OpenCode is not signed in"), qPrintable(text));
        QVERIFY2(text.contains("`opencode auth login`"), qPrintable(text));
        QVERIFY(o.written("session/new").isEmpty());
        QVERIFY(o.written("initialize").isEmpty()); // not even started
    }

    void aVersionTheAppWasNotProvenOnIsNotUsed() {
        Oc o("reply", {{"FAKE_OPENCODE_VERSION", "2.7.0"}});
        o.start();
        o.open();
        QTRY_COMPARE_WITH_TIMEOUT(o.h.chat.activeClaude().value("setup").toString(), QString("unsupported"), 10000);
        QTRY_VERIFY(laidOut(o.h, "composerClaudeSetup"));
        const QString text = o.h.find("composerClaudeSetup")->property("text").toString();
        QVERIFY2(text.contains("2.7.0"), qPrintable(text));
        QVERIFY(o.written("session/new").isEmpty());
    }

    void aVersionThatOnlyTheInitializeAnswerRevealsAsUnprovenIsAlsoNotUsed() {
        // `--version` says what was proven, but the program that answers `initialize` is another one.
        Oc o("version27");
        o.start();
        o.open();
        QTRY_COMPARE_WITH_TIMEOUT(o.h.chat.activeClaude().value("startError").toMap().value("kind").toString(), QString("version"), 10000);
        QVERIFY(o.written("session/new").isEmpty());
    }

    // ---- The program of the chat ----

    void theProgramIsChosenWhenOpeningAndEachProjectRemembersTheLastOne() {
        Oc o("reply");
        o.start();
        QVERIFY(o.h.claudeOpen.openForProject(kCasa, o.folder));
        QTRY_VERIFY(laidOut(o.h, "openFolderPrograms"));
        QCOMPARE(o.h.claudeOpen.programs().size(), 2);
        QCOMPARE(o.h.claudeOpen.program(), QString("claude")); // no choice yet: the first program of the list
        o.h.click(o.h.find("openFolderProgram-opencode"));
        QCOMPARE(o.h.claudeOpen.program(), QString("opencode"));
        // OpenCode has no name or worktree to give: the options of Claude Code are not asked.
        QVERIFY(!o.h.shown("openFolderName"));
        QVERIFY(!o.h.shown("openFolderWorktree"));
        o.h.click(o.h.find("openFolderStart"));
        o.ready();

        // The same project offers the last one chosen, another project does not.
        QVERIFY(o.h.claudeOpen.openForProject(kCasa, o.folder));
        QCOMPARE(o.h.claudeOpen.program(), QString("opencode"));
        o.h.claudeOpen.cancel();
        QVERIFY(o.h.claudeOpen.openForProject(kDiario, o.folder));
        QCOMPARE(o.h.claudeOpen.program(), QString("claude"));
        o.h.claudeOpen.cancel();
    }

    void withOnlyClaudeThereIsNoChoiceToMake() {
        Oc o("reply", {}, false);
        o.start();
        QVERIFY(o.h.claudeOpen.openForProject(kCasa, o.folder));
        QTRY_VERIFY(laidOut(o.h, "openFolderStart"));
        QCOMPARE(o.h.claudeOpen.programs().size(), 1);
        QVERIFY(!o.h.shown("openFolderPrograms"));
        QVERIFY(!o.h.shown("openFolderProgram-opencode"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(OpencodeUiTests)
#include "opencode_ui_tests.moc"
