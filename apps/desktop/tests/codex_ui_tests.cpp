#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QQuickItem>
#include <QQuickWindow>
#include <QtTest>

#include "codexclient.h"
#include "codexfake.h"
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

// The window, signed in, the folder of "Casa" linked, and the Codex of this computer replaced by the fake one that plays
// a scenario of tests/fixtures/codex. The real CodexClient and CodexSession run; only the program is the fake.
struct Cx {
    EnvGuard env;
    CodexClient client;
    Harness h;
    QString folder;
    QString log;
    QString bin;

    explicit Cx(const QString &scenario, const QMap<QString, QString> &extra = {}, bool registerClient = true) {
        folder = h.dir.filePath("work/casa-app");
        QDir().mkpath(folder);
        log = h.dir.filePath("codex.log");
        QDir().mkpath(h.dir.filePath("bin"));
        QMap<QString, QString> variables{{"FAKE_CODEX_LOG", log}};
        if (!scenario.isEmpty())
            variables.insert("FAKE_CODEX_SCRIPT", codexScenario(scenario));
        for (auto it = extra.cbegin(); it != extra.cend(); ++it)
            variables.insert(it.key(), it.value());
        bin = fakeCodexWith(h.dir.filePath("bin"), variables);
        env.set("CANDEIA_CODEX", bin);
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
    // The flow that asks before a chat starts, with Codex chosen in it, and its start button pressed.
    void open() {
        QVERIFY(h.claudeOpen.openForProject(kCasa, folder));
        QTRY_VERIFY(laidOut(h, "openFolderStart"));
        QTRY_VERIFY(laidOut(h, "openFolderProgram-codex"));
        h.click(h.find("openFolderProgram-codex"));
        QCOMPARE(h.claudeOpen.program(), QString("codex"));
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
    QList<QJsonObject> lines() const { return codexLog(log); }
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

    // The policy of tests/fixtures/codex/policy.json, the one the probe proved against the real program.
    static QJsonObject policy() {
        QFile file(QFINDTESTDATA("fixtures/codex/policy.json"));
        return file.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(file.readAll()).object() : QJsonObject();
    }
    // The decision of every approval request the program made, in order ("accept", "decline", "cancel", "error:<code>").
    QStringList decisions() const { return outcomes(); }
};

} // namespace

// A chat with the Codex of this computer (ticket #529, ADR 0092), in the real window, over a fake `codex` that speaks the
// app-server protocol with the shapes the real program gave: opening it, the answer, the tools, the permission (the app never
// approves alone and sends the policy that was proven), interrupting, resuming, and the ways the program can be unusable. The
// Claude and OpenCode chats keep their own tests, untouched.
class CodexUiTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    // ---- Opening and answering ----

    void aChatOpensWithCodexAndTheAnswerStreamsIntoTheConversation() {
        Cx c("reply");
        c.start();
        c.open();
        c.ready();
        QCOMPARE(c.h.chat.activeProgram(), QString("codex"));
        QCOMPARE(c.h.chat.activeClaude().value("programName").toString(), QString("Codex"));
        QCOMPARE(c.start0().value("argv").toArray().first().toString(), QString("app-server"));
        QCOMPARE(QFileInfo(c.start0().value("cwd").toString()).canonicalFilePath(), QFileInfo(c.folder).canonicalFilePath());
        QCOMPARE(c.written("thread/start").size(), 1);
        QVERIFY(c.written("thread/resume").isEmpty());
        QCOMPARE(c.written("thread/start").first().value("params").toObject().value("cwd").toString(), c.folder);
        // The checks came before the thread: version (initialize), account, configuration, hooks.
        QStringList order;
        for (const QJsonObject &line : c.lines())
            if (line.contains("in") && line.value("in").toObject().contains("method"))
                order << line.value("in").toObject().value("method").toString();
        QCOMPARE(order.mid(0, 6), (QStringList{"initialize", "initialized", "account/read", "config/read", "hooks/list", "thread/start"}));

        c.send("arrume o portao");
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("Ola, mundo"), 10000);
        QCOMPARE(c.lastTurn().value("userText").toString(), QString("arrume o portao"));
        QTRY_VERIFY(!c.h.chat.activeRunning());
        QCOMPARE(c.written("turn/start").size(), 1);
        // The thought of the model is in the trace, and the tokens in what is reported.
        QVERIFY(!c.lastTurn().value("trace").toMap().value("entries").toList().isEmpty());
        QCOMPARE(c.h.chat.activeClaude().value("usage").toMap().value("contextWindow").toLongLong(), qint64(200000));
        QVERIFY_NO_QML_WARNINGS(c.h);
    }

    void aMessageThatNeverCameInPiecesIsDrawnWhole() {
        Cx c("whole");
        c.start();
        c.open();
        c.ready();
        c.send("oi");
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("resposta inteira"), 10000);
    }

    void theModelsAreTheOnesTheProgramOffersWithoutTheLevelThatHandsTheTaskToOthers() {
        Cx c("reply");
        c.start();
        c.open();
        c.ready();
        const QVariantMap info = c.h.chat.claudeModelInfo();
        QVERIFY(info.value("announced").toBool());
        QStringList values;
        for (const QVariant &model : info.value("models").toList())
            values << model.toMap().value("value").toString();
        QCOMPARE(values, (QStringList{"fake-m1", "fake-m2"}));
        QCOMPARE(info.value("model").toMap().value("value").toString(), QString("fake-m1"));
        QCOMPARE(info.value("efforts").toStringList(), (QStringList{"low", "medium", "high"})); // `ultra` is not offered
        QCOMPARE(c.h.chat.activeClaude().value("hasModes").toBool(), false);

        c.h.chat.chooseClaudeModel("fake-m2");
        QTRY_COMPARE(c.h.chat.claudeModelInfo().value("model").toMap().value("value").toString(), QString("fake-m2"));
        QCOMPARE(c.h.chat.claudeModelInfo().value("efforts").toStringList(), (QStringList{"low", "high"}));
        c.h.chat.chooseClaudeEffort("high");
        QTRY_COMPARE(c.h.chat.claudeModelInfo().value("effort").toString(), QString("high"));
        c.send("oi");
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("Ola, mundo"), 10000);
        // They go in with the turn that comes next.
        const QJsonObject params = c.written("turn/start").first().value("params").toObject();
        QCOMPARE(params.value("model").toString(), QString("fake-m2"));
        QCOMPARE(params.value("effort").toString(), QString("high"));
        QVERIFY_NO_QML_WARNINGS(c.h);
    }

    void theReportCarriesTheProgramTheRealThreadIdAndTheModelAsTheProgramNamesIt() {
        Cx c("reply");
        c.start();
        c.open();
        c.ready();
        QCOMPARE(c.h.api.callCount("reportLocalChat"), 0);
        c.send("arrume o portao");
        const QString thread = "019e0000-0000-7000-8000-0000000000a1";
        QTRY_COMPARE_WITH_TIMEOUT(c.held(thread), QStringList{"completed"}, 10000);
        const FakeApiClient::LocalReport first = c.h.api.localReports().first();
        QCOMPARE(first.report.program, QString("codex"));
        QCOMPARE(first.sessionId, thread); // the program's own id, not one the app made up
        QCOMPARE(first.report.projectId, kCasa.id);
        const LocalTurnReport last = c.h.api.localReports().last().report.turns.last();
        QCOMPARE(last.model, QString("fake-m1"));
        QCOMPARE(last.answer, QString("Ola, mundo"));
        QVERIFY(!last.finishedAt.isEmpty());
    }

    void theThreadListNamesCodexForItsChatsEvenWhenNoTabHasThemOpen() {
        Cx c("reply");
        LocalTurnReport turn;
        turn.id = "turn-1";
        turn.message = "oi";
        turn.status = "completed";
        turn.answer = "pronto";
        turn.startedAt = "2026-12-06T10:00:00.000Z";
        turn.finishedAt = "2026-12-06T10:00:05.000Z";
        c.h.api.seedLocalChat("019e0000-0000-7000-8000-0000000000e1", kCasa, {turn}, "codex");
        c.h.api.seedLocalChat("ses_fakeopen0001", kCasa, {turn}, "opencode");
        c.start();
        const QString codex = c.h.api.localTaskId("019e0000-0000-7000-8000-0000000000e1");
        const QString opencode = c.h.api.localTaskId("ses_fakeopen0001");
        QTRY_VERIFY(laidOut(c.h, "threadRow-" + codex));
        QTRY_VERIFY(laidOut(c.h, "threadRow-" + opencode));
        QCOMPARE(textOf(c.h.find("threadRow-" + codex), "threadProgram"), QString("Codex (local)"));
        QCOMPARE(textOf(c.h.find("threadRow-" + opencode), "threadProgram"), QString("OpenCode (local)"));
        QVERIFY(c.h.chat.tabs().size() <= 1);
        QVERIFY_NO_QML_WARNINGS(c.h);
    }

    // ---- Permission: the app never approves alone ----

    void theThreadAndEveryTurnCarryThePolicyTheProbeProvedAndTheAppOffersNoSkipMode() {
        Cx c("reply");
        c.start();
        c.open();
        c.ready();
        const QJsonObject proven = Cx::policy();
        QVERIFY(!proven.isEmpty());
        QCOMPARE(c.written("thread/start").first().value("params").toObject().value("approvalPolicy"), proven.value("threadStart").toObject().value("approvalPolicy"));
        for (const QString &key : proven.value("threadStart").toObject().keys())
            QCOMPARE(c.written("thread/start").first().value("params").toObject().value(key), proven.value("threadStart").toObject().value(key));
        c.send("um");
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("Ola, mundo"), 10000);
        c.send("dois");
        QTRY_COMPARE_WITH_TIMEOUT(c.written("turn/start").size(), 2, 10000);
        for (const QJsonObject &turn : c.written("turn/start"))
            for (const QString &key : proven.value("turn").toObject().keys())
                QCOMPARE(turn.value("params").toObject().value(key), proven.value("turn").toObject().value(key));
        QVERIFY(!c.h.shown("composerMode"));
    }

    void aPermissionCardNamesTheToolAndOffersOnlyAllowAndDenyNeverAlways() {
        Cx c("permission");
        c.start();
        c.open();
        c.ready();
        c.send("rode o comando");
        const QString id = c.card();
        QVERIFY(!id.isEmpty());
        QVERIFY(textOf(c.h.find("claudeCard_" + id), "claudeCardTitle").startsWith("Codex wants to use"));
        QVERIFY(laidOut(c.h, "claudeCardAllow_" + id));
        QVERIFY(laidOut(c.h, "claudeCardDeny_" + id));
        QVERIFY(!c.h.shown("claudeCardAlways_" + id));
        QVERIFY(textOf(c.h.find("claudeCard_" + id), "claudeEntryText").contains("echo oi > ran.txt"));
        QVERIFY(!QFileInfo::exists(c.folder + "/ran.txt"));
        QVERIFY(c.outcomes().isEmpty()); // nobody answered for the person
        QVERIFY_NO_QML_WARNINGS(c.h);
    }

    void allowingAnswersAcceptAndTheCommandRuns() {
        Cx c("permission");
        c.start();
        c.open();
        c.ready();
        c.send("rode o comando");
        const QString id = c.card();
        c.h.click(c.h.find("claudeCardAllow_" + id));
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("rodou"), 10000);
        QCOMPARE(c.outcomes(), QStringList{"accept"});
        QVERIFY(QFileInfo::exists(c.folder + "/ran.txt"));
        QTRY_COMPARE(textOf(c.h.find("claudeCard_" + id), "claudeCardState"), QString("Allowed once"));
        QTRY_VERIFY(!c.h.chat.activeRunning());
        QVERIFY(c.h.chat.activeClaude().value("error").toMap().isEmpty()); // asked and allowed is not `ranUnasked`
        QVERIFY_NO_QML_WARNINGS(c.h);
    }

    void denyingAnswersDeclineAndTheCommandDoesNotRun() {
        Cx c("permission");
        c.start();
        c.open();
        c.ready();
        c.send("rode o comando");
        const QString id = c.card();
        c.h.click(c.h.find("claudeCardDeny_" + id));
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("nao rodou"), 10000);
        QCOMPARE(c.outcomes(), QStringList{"decline"});
        QVERIFY(!QFileInfo::exists(c.folder + "/ran.txt"));
        QTRY_COMPARE(textOf(c.h.find("claudeCard_" + id), "claudeCardState"), QString("Denied"));
        QVERIFY(c.h.chat.activeClaude().value("error").toMap().isEmpty());
        QVERIFY_NO_QML_WARNINGS(c.h);
    }

    void interruptingATurnWithAQuestionPendingAnswersCancelAndNothingRuns() {
        Cx c("permission");
        c.start();
        c.open();
        c.ready();
        c.send("rode o comando");
        c.card();
        c.h.chat.interruptActive();
        QTRY_COMPARE_WITH_TIMEOUT(c.outcomes(), QStringList{"cancel"}, 10000);
        QVERIFY(!QFileInfo::exists(c.folder + "/ran.txt"));
        QTRY_VERIFY(!c.h.chat.activeRunning());
        QVERIFY(c.h.chat.activeClaude().value("pending").toList().isEmpty());
        QVERIFY(c.h.chat.activeClaude().value("error").toMap().isEmpty());
    }

    void aSecondQuestionAfterTheProtectedFolderFailedSaysItRunsWithoutTheProtection() {
        Cx c("sandbox-retry");
        c.start();
        c.open();
        c.ready();
        c.send("rode o comando");
        QString first = c.card();
        c.h.click(c.h.find("claudeCardAllow_" + first));
        QTRY_VERIFY_WITH_TIMEOUT(c.h.chat.activeClaude().value("pending").toList().size() == 1 &&
                                     c.h.chat.activeClaude().value("pending").toList().value(0).toMap().value("id").toString() != first,
                                 10000);
        const QString second = c.card();
        QVERIFY(second != first);
        const QString description = c.h.chat.activeClaude().value("pending").toList().value(0).toMap().value("description").toString();
        QVERIFY2(description.contains("without that protection"), qPrintable(description));
        c.h.click(c.h.find("claudeCardDeny_" + second));
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("ficou de fora"), 10000);
        QCOMPARE(c.outcomes(), (QStringList{"accept", "decline"}));
        QVERIFY(!QFileInfo::exists(c.folder + "/ran.txt"));
        QVERIFY(c.h.chat.activeClaude().value("error").toMap().isEmpty());
    }

    void aFileChangeAsksWithItsDiffAndWritesOnlyWhenAllowed() {
        Cx c("filechange");
        c.start();
        c.open();
        c.ready();
        c.send("edite as notas");
        const QString id = c.card();
        QVERIFY(!id.isEmpty());
        QVERIFY(!QFileInfo::exists(c.folder + "/notas.txt"));
        c.h.click(c.h.find("claudeCardAllow_" + id));
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("editei"), 10000);
        QCOMPARE(c.outcomes(), QStringList{"accept"});
        QVERIFY(QFileInfo::exists(c.folder + "/notas.txt"));
    }

    void aToolThatEndedWithoutTheProgramAskingStopsTheConversationAndSaysSo() {
        Cx c("unasked");
        c.start();
        c.open();
        c.ready();
        c.send("rode algo");
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("ranUnasked"), 10000);
        QTRY_VERIFY(c.h.chat.activeClaude().value("live").toString() == "ended");
        QTRY_VERIFY(laidOut(c.h, "turnClaudeError"));
        QVERIFY(textOf(c.h.find("turnClaudeError"), "turnClaudeErrorText").contains("without asking you"));
        QVERIFY(!c.h.chat.activeClaude().value("error").toMap().value("retryable").toBool());
    }

    void aRequestTheAppDoesNotKnowIsRefusedAndTheTurnGoesOn() {
        Cx c("unknown-request");
        c.start();
        c.open();
        c.ready();
        c.send("faca");
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("continuou sem a ferramenta"), 10000);
        QCOMPARE(c.outcomes(), QStringList{"error:-32601"});
        QVERIFY(c.h.chat.activeClaude().value("pending").toList().isEmpty());
    }

    void aQuestionOfAnotherThreadIsRefusedWithoutAskingThePerson() {
        Cx c("foreign-thread");
        c.start();
        c.open();
        c.ready();
        c.send("faca");
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("o outro fio foi recusado"), 10000);
        QCOMPARE(c.outcomes(), QStringList{"error:-32000"});
        QVERIFY(c.h.chat.activeClaude().value("pending").toList().isEmpty());
    }

    void aProgramThatAsksAnotherModelToApproveStopsTheConversation() {
        Cx c("auto-review");
        c.start();
        c.open();
        c.ready();
        c.send("faca");
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("permission"), 10000);
        QCOMPARE(c.h.chat.activeClaude().value("error").toMap().value("detail").toString(), QString("auto-review"));
        QTRY_COMPARE(c.h.chat.activeClaude().value("live").toString(), QString("ended"));
    }

    // ---- What keeps the conversation from opening ----

    void aTrustedHookThatDecidesQuestionsKeepsTheConversationFromOpening() {
        Cx c("hooks-trusted");
        c.start();
        c.open();
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("startError").toMap().value("kind").toString(), QString("permission"), 10000);
        QCOMPARE(c.h.chat.activeClaude().value("startError").toMap().value("detail").toString(), QString("hooks"));
        QVERIFY(c.written("thread/start").isEmpty());
        QTRY_VERIFY(laidOut(c.h, "claudeStartError"));
        const QString text = c.h.find("claudeStartError")->property("text").toString();
        QVERIFY2(text.contains("Codex") && text.contains("hook") && text.contains("did not open the conversation"), qPrintable(text));
    }

    void aHookThatIsNotTrustedNeverRunsSoItDoesNotMatter() {
        Cx c("hooks-untrusted");
        c.start();
        c.open();
        c.ready();
        QCOMPARE(c.written("thread/start").size(), 1);
    }

    void anMcpServerThatApprovesItsOwnToolsKeepsTheConversationFromOpening() {
        Cx c("mcp-approve");
        c.start();
        c.open();
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("startError").toMap().value("detail").toString(), QString("mcp"), 10000);
        QVERIFY(c.written("thread/start").isEmpty());
    }

    void aProgramThatDoesNotSayThePolicyIsInForceKeepsTheConversationFromOpening() {
        for (const QString scenario : {"echo-never", "echo-danger"}) {
            Cx c(scenario);
            c.start();
            c.open();
            QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("startError").toMap().value("kind").toString(), QString("permission"), 10000);
            QCOMPARE(c.h.chat.activeClaude().value("startError").toMap().value("detail").toString(), QString("policy"));
            QCOMPARE(c.written("thread/start").size(), 1); // it was asked, and what it answered was not accepted
            QVERIFY(c.written("turn/start").isEmpty());
            QVERIFY(c.h.chat.activeClaude().value("live").toString() != "idle");
        }
    }

    void aRuleThatAllowsCommandsKeepsTheConversationFromOpening() {
        Cx c("reply");
        QTemporaryDir codexHome;
        QVERIFY(codexHome.isValid());
        QDir().mkpath(codexHome.filePath("rules"));
        QFile rules(codexHome.filePath("rules/default.rules"));
        QVERIFY(rules.open(QIODevice::WriteOnly));
        rules.write("prefix_rule(pattern=[\"ls\"], decision=\"allow\")\n");
        rules.close();
        c.env.set("CODEX_HOME", codexHome.path());
        c.start();
        c.open();
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("startError").toMap().value("detail").toString(), QString("rules"), 10000);
        QVERIFY(c.written("thread/start").isEmpty());
        QTRY_VERIFY(laidOut(c.h, "claudeStartError"));
        QVERIFY(c.h.find("claudeStartError")->property("text").toString().contains("rule file"));
    }

    void aRulesFileThatOnlyAsksOrForbidsDoesNotMatter() {
        Cx c("reply");
        QTemporaryDir codexHome;
        QVERIFY(codexHome.isValid());
        QDir().mkpath(codexHome.filePath("rules"));
        QFile rules(codexHome.filePath("rules/default.rules"));
        QVERIFY(rules.open(QIODevice::WriteOnly));
        rules.write("prefix_rule(pattern=[\"rm\"], decision=\"forbidden\")\n");
        rules.close();
        c.env.set("CODEX_HOME", codexHome.path());
        c.start();
        c.open();
        c.ready();
    }

    // ---- The environment ----

    void theProgramGetsOnlyTheEnvironmentItNeedsAndNeverAKeyOrToken() {
        Cx c("reply");
        c.env.set("PROVIDER_KEY_ONE", "not-a-real-key");
        c.env.set("CODEX_API_KEY", "not-a-real-key");
        c.env.set("CODEX_ACCESS_TOKEN", "not-a-real-token");
        c.env.set("GITHUB_TOKEN", "not-a-real-token");
        c.env.set("CANDEIA_SECRET_THING", "x");
        QTemporaryDir codexHome;
        c.env.set("CODEX_HOME", codexHome.path());
        c.start();
        c.open();
        c.ready();
        QList<QPair<QString, QStringList>> processes;
        const auto namesOf = [](const QJsonValue &list) {
            QStringList names;
            for (const QJsonValue &name : list.toArray())
                names << name.toString();
            return names;
        };
        processes << qMakePair(QString("app-server"), namesOf(c.start0().value("env")));
        QStringList shortCommands;
        for (const QJsonObject &line : c.lines())
            if (line.contains("short")) {
                const QString command = line.value("short").toArray().first().toString();
                shortCommands << command;
                processes << qMakePair(command, namesOf(line.value("env")));
            }
        shortCommands.sort();
        QCOMPARE(shortCommands, (QStringList{"--version", "login"}));
        for (const auto &process : std::as_const(processes)) {
            const QStringList &names = process.second;
            QVERIFY2(names.contains("PATH"), qPrintable(process.first));
            QVERIFY2(names.contains("HOME"), qPrintable(process.first));
            QVERIFY2(names.contains("CODEX_HOME"), qPrintable(process.first)); // where the person's own login is: set by them
            for (const QString forbidden : {"PROVIDER_KEY_ONE", "CODEX_API_KEY", "CODEX_ACCESS_TOKEN", "GITHUB_TOKEN", "CANDEIA_SECRET_THING", "CANDEIA_CODEX"})
                QVERIFY2(!names.contains(forbidden), qPrintable(process.first + ": " + forbidden));
        }
    }

    // ---- Interrupting ----

    void interruptingATurnSendsTheInterruptAndTheTurnEndsAsInterrupted() {
        Cx c("cancel");
        c.start();
        c.open();
        c.ready();
        c.send("comece");
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("comecando"), 10000);
        QVERIFY(c.h.chat.activeRunning());
        c.h.chat.interruptActive();
        QTRY_VERIFY_WITH_TIMEOUT(!c.h.chat.activeRunning(), 10000);
        QCOMPARE(c.written("turn/interrupt").size(), 1);
        QVERIFY(c.written("turn/interrupt").first().value("params").toObject().contains("turnId"));
        QTRY_COMPARE_WITH_TIMEOUT(c.held("019e0000-0000-7000-8000-0000000000a7"), QStringList{"cancelled"}, 10000);
        c.send("de novo");
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("de novo"), 10000);
        QCOMPARE(c.written("thread/start").size(), 1); // the same process, the same thread
        QVERIFY_NO_QML_WARNINGS(c.h);
    }

    // ---- Resuming ----

    void aChatOfCodexTakenUpFromTheListIsResumedByTheProgramAndTheHistoryShows() {
        Cx c("resume");
        LocalTurnReport turn;
        turn.id = "turn-1";
        turn.message = "pergunta antiga";
        turn.status = "completed";
        turn.answer = "resposta antiga";
        turn.startedAt = "2026-12-06T10:00:00.000Z";
        turn.finishedAt = "2026-12-06T10:00:05.000Z";
        const QString thread = "019e0000-0000-7000-8000-0000000000a9";
        c.h.api.seedLocalChat(thread, kCasa, {turn}, "codex");
        c.start();
        const QString task = c.h.api.localTaskId(thread);
        QTRY_VERIFY(laidOut(c.h, "threadRow-" + task));
        c.h.click(c.h.find("threadRow-" + task));
        QTRY_COMPARE_WITH_TIMEOUT(c.written("thread/resume").size(), 1, 10000);
        const QJsonObject params = c.written("thread/resume").first().value("params").toObject();
        QCOMPARE(params.value("threadId").toString(), thread);
        for (const QString &key : Cx::policy().value("threadResume").toObject().keys()) // the policy goes in again
            QCOMPARE(params.value(key), Cx::policy().value("threadResume").toObject().value(key));
        QVERIFY(c.written("thread/start").isEmpty());
        QTRY_VERIFY_WITH_TIMEOUT(!c.h.chat.activeTurns().isEmpty(), 10000);
        QCOMPARE(c.h.chat.activeTurns().first().toMap().value("userText").toString(), QString("pergunta antiga"));
        QCOMPARE(c.h.chat.activeTurns().first().toMap().value("message").toString(), QString("resposta antiga"));
        QCOMPARE(c.h.chat.activeProgram(), QString("codex"));

        c.ready();
        c.send("de novo");
        QTRY_COMPARE_WITH_TIMEOUT(c.lastTurn().value("message").toString(), QString("resposta nova"), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(!c.h.api.localReports().isEmpty(), 10000);
        for (const FakeApiClient::LocalReport &report : c.h.api.localReports()) {
            QCOMPARE(report.report.program, QString("codex"));
            QCOMPARE(report.sessionId, thread);
        }
    }

    void aThreadTheProgramDoesNotHaveAnyMoreIsToldAsSuch() {
        Cx c("thread-missing");
        LocalTurnReport turn;
        turn.id = "turn-1";
        turn.message = "oi";
        turn.status = "completed";
        turn.answer = "pronto";
        turn.startedAt = "2026-12-06T10:00:00.000Z";
        turn.finishedAt = "2026-12-06T10:00:05.000Z";
        c.h.api.seedLocalChat("019e0000-0000-7000-8000-0000000000c8", kCasa, {turn}, "codex");
        c.start();
        const QString task = c.h.api.localTaskId("019e0000-0000-7000-8000-0000000000c8");
        QTRY_VERIFY(laidOut(c.h, "threadRow-" + task));
        c.h.click(c.h.find("threadRow-" + task));
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("notFound"), 10000);
    }

    // ---- When the program is not usable ----

    void aProcessThatDiesInTheMiddleOfATurnFailsTheTurnAndOffersToTryAgain() {
        Cx c("dying");
        c.start();
        c.open();
        c.ready();
        c.send("comece");
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("process"), 10000);
        QTRY_COMPARE(c.h.chat.activeClaude().value("live").toString(), QString("ended"));
        QVERIFY(!c.h.chat.activeRunning());
        QVERIFY(c.h.chat.activeClaude().value("error").toMap().value("retryable").toBool());
        QTRY_VERIFY(laidOut(c.h, "turnClaudeError"));
        QVERIFY(textOf(c.h.find("turnClaudeError"), "turnClaudeErrorText").contains("The Codex process ended"));
        QTRY_VERIFY(laidOut(c.h, "turnRetry"));
    }

    void aTurnThatFailsIsToldInTheKindOfItsError() {
        {
            Cx c("failed-usage");
            c.start();
            c.open();
            c.ready();
            c.send("oi");
            QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("usage"), 10000);
            QVERIFY(c.h.chat.activeClaude().value("error").toMap().value("retryable").toBool());
        }
        {
            Cx c("failed-auth");
            c.start();
            c.open();
            c.ready();
            c.send("oi");
            QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("auth"), 10000);
            QCOMPARE(c.h.chat.activeClaude().value("error").toMap().value("command").toString(), QString("codex login"));
        }
    }

    void aProgramThatIsNotInstalledSaysSoAndShowsTheCommandToRun() {
        Cx c("reply");
        c.env.set("CANDEIA_CODEX", c.h.dir.filePath("bin/does-not-exist"));
        c.start();
        c.open();
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("setup").toString(), QString("missing"), 10000);
        QTRY_VERIFY(laidOut(c.h, "composerClaudeSetup"));
        const QString text = c.h.find("composerClaudeSetup")->property("text").toString();
        QVERIFY2(text.contains("Codex is not installed"), qPrintable(text));
        QVERIFY2(text.contains("`codex login`"), qPrintable(text));
        QVERIFY(c.written("initialize").isEmpty());
    }

    void aProgramWithoutAnAccountShowsTheLoginCommandAndOpensNoThread() {
        Cx c("reply", {{"FAKE_CODEX_ACCOUNT", "none"}});
        c.start();
        c.open();
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("setup").toString(), QString("notLoggedIn"), 10000);
        QTRY_VERIFY(laidOut(c.h, "composerClaudeSetup"));
        const QString text = c.h.find("composerClaudeSetup")->property("text").toString();
        QVERIFY2(text.contains("Codex is not signed in"), qPrintable(text));
        QVERIFY2(text.contains("`codex login`"), qPrintable(text));
        QVERIFY(c.written("initialize").isEmpty()); // not even started
    }

    void aProgramThatSaysItHasNoAccountWhenAskedIsToldTheSameWay() {
        // `login status` says there is one, but the account of the program says there is not: the program decides.
        Cx c("signed-out");
        c.start();
        c.open();
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("startError").toMap().value("kind").toString(), QString("auth"), 10000);
        QVERIFY(c.written("thread/start").isEmpty());
        QTRY_VERIFY(laidOut(c.h, "claudeStartError"));
        QVERIFY(c.h.find("claudeStartError")->property("text").toString().contains("`codex login`"));
    }

    void anOldVersionIsNotUsedAndTheTextSaysHowToUpdate() {
        Cx c("reply", {{"FAKE_CODEX_VERSION", "0.179.2"}});
        c.start();
        c.open();
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("setup").toString(), QString("outdated"), 10000);
        QTRY_VERIFY(laidOut(c.h, "composerClaudeSetup"));
        const QString text = c.h.find("composerClaudeSetup")->property("text").toString();
        QVERIFY2(text.contains("0.179.2") && text.contains("npm install -g @openai/codex@0.180") && text.contains("older"), qPrintable(text));
        QVERIFY(c.written("initialize").isEmpty());
    }

    void aVersionTheAppWasNotProvenOnIsNotUsed() {
        Cx c("reply", {{"FAKE_CODEX_VERSION", "0.181.0"}});
        c.start();
        c.open();
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("setup").toString(), QString("unsupported"), 10000);
        QTRY_VERIFY(laidOut(c.h, "composerClaudeSetup"));
        QVERIFY(c.h.find("composerClaudeSetup")->property("text").toString().contains("0.181.0"));
        QVERIFY(c.written("initialize").isEmpty());
    }

    void aVersionThatOnlyTheInitializeAnswerRevealsAsUnprovenIsAlsoNotUsed() {
        Cx c("version-new"); // `--version` says 0.180.0, the program that answers says 0.181.0
        c.start();
        c.open();
        QTRY_COMPARE_WITH_TIMEOUT(c.h.chat.activeClaude().value("startError").toMap().value("kind").toString(), QString("version"), 10000);
        QVERIFY(c.written("account/read").isEmpty());
        QVERIFY(c.written("thread/start").isEmpty());
    }

    // ---- The program of the chat ----

    void codexIsAProgramToChooseWhenOpeningAndTheProjectRemembersIt() {
        Cx c("reply");
        c.start();
        QVERIFY(c.h.claudeOpen.openForProject(kCasa, c.folder));
        QTRY_VERIFY(laidOut(c.h, "openFolderPrograms"));
        QCOMPARE(c.h.claudeOpen.programs().size(), 2); // Claude Code and the one registered here
        QVERIFY(laidOut(c.h, "openFolderProgram-codex"));
        c.h.click(c.h.find("openFolderProgram-codex"));
        QCOMPARE(c.h.claudeOpen.program(), QString("codex"));
        QVERIFY(!c.h.shown("openFolderName"));
        QVERIFY(!c.h.shown("openFolderWorktree"));
        c.h.click(c.h.find("openFolderStart"));
        c.ready();
        // The same project offers the last one chosen.
        QVERIFY(c.h.claudeOpen.openForProject(kCasa, c.folder));
        QCOMPARE(c.h.claudeOpen.program(), QString("codex"));
        c.h.claudeOpen.cancel();
        QVERIFY_NO_QML_WARNINGS(c.h);
    }
};

QTEST_MAIN(CodexUiTests)
#include "codex_ui_tests.moc"
