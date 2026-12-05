#include <QJsonObject>
#include <QSignalSpy>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kSession = "5e55a10e-0271-4271-8271-000000000271"; // tool_trace_session: Read, Edit, Bash, two Agent calls
const QString kPlain = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";   // plain_two_turns: a haiku, 43754 tokens in its last request
const QString kCwd = "/home/user/project";

QDateTime ago(int hours) {
    return QDateTime::currentDateTimeUtc().addSecs(-3600 * hours);
}

// The right bar's data with a catalog that holds two saved sessions.
struct Fixture {
    Harness h;
    Fixture() {
        h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, ago(3));
        h.claudeFolder.addTranscript("plain_two_turns", kPlain, "/home/user/other-repo", ago(30));
        QVERIFY(QTest::qWaitFor([this] { return h.claudeSessions.loaded(); }, 5000));
    }
    void open(const QString &id, int turns) {
        h.workspace.openClaudeSession(id);
        QTRY_COMPARE(h.chat.activeTurns().size(), turns);
    }
};

} // namespace

// The Inspector with a Claude Code Session in front: the folder is the project,
// the subagents are the ones the trace shows, and the context is what Claude
// Code reported (no estimate). A chat task brings its old behaviour back.
class ClaudeInspectorTests : public QObject {
    Q_OBJECT

private slots:
    void aSessionInFrontIsKnownByItsFolderNotByAProject() {
        Fixture f;
        QVERIFY(!f.h.inspector.claudeActive());
        f.open(kSession, 2);
        QVERIFY(f.h.inspector.claudeActive());
        QVERIFY(!f.h.inspector.hasConversation());
        const QVariantMap claude = f.h.inspector.claude();
        QCOMPARE(claude.value("id").toString(), kSession);
        QCOMPARE(claude.value("folder").toString(), kCwd);
        QCOMPARE(claude.value("folderLabel").toString(), QString("project"));
        QCOMPARE(claude.value("title").toString(), QString("Fix the parser test"));
        // Not a Candeia project: nothing to read from the API, nothing to move to.
        QCOMPARE(f.h.inspector.projectName(), QString());
        QCOMPARE(f.h.inspector.projectState(), QString("idle"));
    }

    void theSubagentsAreTheOnesTheTraceShows() {
        Fixture f;
        f.open(kSession, 2);
        const QVariantList agents = f.h.inspector.subagents();
        QCOMPARE(f.h.inspector.subagentsCount(), 2);
        QCOMPARE(agents.at(0).toMap().value("name").toString(), QString("Check the changelog"));
        QCOMPARE(agents.at(0).toMap().value("role").toString(), QString("general-purpose"));
        QCOMPARE(agents.at(1).toMap().value("name").toString(), QString("Lint every package"));
    }

    void theContextIsTheRealUseOfTheLastRequestWithoutAnApproximation() {
        Fixture f;
        f.open(kPlain, 5);
        const QVariantMap context = f.h.inspector.context();
        QVERIFY(context.value("known").toBool());
        QVERIFY(context.value("real").toBool());
        QCOMPARE(context.value("used").toLongLong(), qint64(2 + 18552 + 25200));
        QCOMPARE(context.value("cacheRead").toLongLong(), qint64(18552));
        QCOMPARE(context.value("cacheCreation").toLongLong(), qint64(25200));
        QCOMPARE(context.value("output").toLongLong(), qint64(92));
        QCOMPARE(context.value("model").toString(), QString("claude-haiku-5-5"));
        // No window was reported: the usual 200 000 tokens.
        QCOMPARE(context.value("window").toLongLong(), qint64(200000));
        QVERIFY(!context.value("windowReported").toBool());
        QCOMPARE(f.h.inspector.contextPercent(), 22);
    }

    void theWindowTheLiveProcessReportsReplacesTheUsualOne() {
        Fixture f;
        f.open(kPlain, 5);
        ClaudeConversation *conversation = f.h.chat.claudeConversation(kPlain);
        QVERIFY(conversation);
        QSignalSpy changed(&f.h.inspector, &Inspector::contextChanged);
        conversation->setContextWindow(1000000);
        conversation->commit();
        QCOMPARE(changed.count(), 1);
        QCOMPARE(f.h.inspector.context().value("window").toLongLong(), qint64(1000000));
        QVERIFY(f.h.inspector.context().value("windowReported").toBool());
        QCOMPARE(f.h.inspector.contextPercent(), 4);
    }

    void aRequestBiggerThanTheUsualWindowMeansTheLongOne() {
        Fixture f;
        f.open(kPlain, 5);
        ClaudeConversation *conversation = f.h.chat.claudeConversation(kPlain);
        conversation->applyLine(QJsonObject{{"type", "assistant"},
                                            {"message", QJsonObject{{"model", "claude-opus-5-5"},
                                                                    {"usage", QJsonObject{{"input_tokens", 1}, {"cache_read_input_tokens", 250000}}}}}});
        conversation->commit();
        QCOMPARE(f.h.inspector.context().value("window").toLongLong(), qint64(1000000));
        QCOMPARE(f.h.inspector.contextPercent(), 25);
    }

    void theCostOfTheLastTurnComesFromTheLiveResult() {
        Fixture f;
        f.open(kPlain, 5);
        QVERIFY(f.h.inspector.context().value("turnCostUsd").toDouble() < 0); // the transcript has no per-turn cost
        QCOMPARE(f.h.inspector.context().value("totalCostUsd").toDouble(), 0.009896);
        ClaudeConversation *conversation = f.h.chat.claudeConversation(kPlain);
        QSignalSpy changed(&f.h.inspector, &Inspector::contextChanged);
        conversation->newProcess();
        conversation->applyResult(QJsonObject{{"type", "result"}, {"num_turns", 1}, {"total_cost_usd", 0.0123}});
        conversation->commit();
        QCOMPARE(changed.count(), 1);
        QCOMPARE(f.h.inspector.context().value("turnCostUsd").toDouble(), 0.0123);
    }

    void aSessionThatHasReportedNothingHasAnUnknownContext() {
        Fixture f;
        f.h.claudeFolder.addTranscriptText("11111111-1111-4111-8111-111111111111", kCwd,
                                           "{\"type\":\"user\",\"uuid\":\"u1\",\"message\":{\"role\":\"user\",\"content\":\"hello\"}}\n",
                                           ago(1));
        f.h.claudeSessions.refresh();
        QTest::qWait(150);
        f.h.workspace.openClaudeSession("11111111-1111-4111-8111-111111111111");
        QTRY_COMPARE(f.h.chat.activeTurns().size(), 1);
        QVERIFY(!f.h.inspector.context().value("known").toBool());
        QCOMPARE(f.h.inspector.contextPercent(), -1);
    }

    void eachTabHasItsOwnContextAndGoingBackToAChatTaskRestoresTheOldWay() {
        Fixture f;
        f.h.workspace.openConversation("01CHAT", "A chat task");
        f.open(kPlain, 5);
        QCOMPARE(f.h.inspector.contextPercent(), 22);
        f.h.workspace.openClaudeSession(kSession);
        QTRY_COMPARE(f.h.chat.activeTurns().size(), 2);
        QTRY_COMPARE(f.h.inspector.contextPercent(), 0); // 3 tokens of 200 000
        f.h.workspace.openClaudeSession(kPlain);
        QTRY_COMPARE(f.h.inspector.contextPercent(), 22);

        QSignalSpy claude(&f.h.inspector, &Inspector::claudeChanged);
        f.h.chat.activate(f.h.chat.tabs().first().toMap().value("key").toString());
        QVERIFY(!f.h.inspector.claudeActive());
        QCOMPARE(claude.count(), 1);
        QCOMPARE(f.h.inspector.claude(), QVariantMap());
        QVERIFY(f.h.inspector.hasConversation());
        QVERIFY(!f.h.inspector.context().value("real").toBool());
    }

    void renamingTheSessionKeepsTheContextObjectsQuiet() {
        Fixture f;
        f.open(kPlain, 5);
        QSignalSpy context(&f.h.inspector, &Inspector::contextChanged);
        QSignalSpy subagents(&f.h.inspector, &Inspector::subagentsChanged);
        f.h.workspace.setActiveClaudeSession(kPlain, "/home/user/other-repo", "A new name");
        QCOMPARE(context.count(), 0);
        QCOMPARE(subagents.count(), 0);
        QCOMPARE(f.h.inspector.claude().value("title").toString(), QString("A new name"));
    }
};

QTEST_MAIN(ClaudeInspectorTests)
#include "claudeinspector_tests.moc"
