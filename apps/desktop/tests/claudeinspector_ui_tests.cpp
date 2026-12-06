#include <QAccessible>
#include <QJsonDocument>
#include <QJsonObject>
#include <QQuickItem>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kSession = "5e55a10e-0271-4271-8271-000000000271"; // tool_trace_session: two Agent calls
const QString kOther = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";   // plain_two_turns: 43 754 tokens in its last request
const QString kCwd = "/home/user/project";

QDateTime ago(int hours) {
    return QDateTime::currentDateTimeUtc().addSecs(-3600 * hours);
}

// A git that knows one repository, the session's folder, on feat/claude-panel with two commits.
ProcessResult gitOf(const QString &, const QStringList &args, const QString &) {
    ProcessResult result;
    if (args.size() < 3 || args[0] != "-C")
        return result;
    result.exitCode = 0;
    if (args[2] == "worktree")
        result.out = "worktree " + kCwd + "\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/feat/claude-panel\n\n";
    else if (args[2] == "rev-list")
        result.out = "2\n";
    return result;
}

const QByteArray kChatTask = "{\"id\": \"01OTHER\", \"kind\": \"chat\", \"route\": \"steps\", \"status\": \"completed\", \"title\": \"Outra\","
                             " \"project\": {\"id\": \"01PROJ2\", \"name\": \"casa\", \"personal\": false}, \"turnId\": \"t9\","
                             " \"turns\": [{\"id\": \"t9\", \"route\": \"steps\", \"status\": \"completed\", \"text\": \"oi\","
                             " \"trace\": {\"status\": \"done\", \"fields\": [], \"entries\": []}}]}";

QString accessibleName(QQuickItem *item) {
    QAccessibleInterface *interface = QAccessible::queryAccessibleInterface(item);
    return interface ? interface->text(QAccessible::Name) : QString();
}

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

QString textOf(Harness &h, const QString &name) {
    QQuickItem *found = h.find(name);
    return found ? found->property("text").toString() : QStringLiteral("<missing %1>").arg(name);
}

} // namespace

// The right bar in the real window with a Claude Code Session in front: the
// folder as the project, the worktree and its panels on that folder, the
// session's own subagents and its real context; and the old bar for a chat task.
class ClaudeInspectorUiTests : public QObject {
    Q_OBJECT

    struct Open {
        Harness h;
        Open() {
            h.runner.setDir("/repos/casa", {});
            h.runner.setHandler(gitOf);
            h.api.setRequests({RequestDto::fromJson(QJsonDocument::fromJson(kChatTask).object())});
            h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, ago(3));
            h.claudeFolder.addTranscript("plain_two_turns", kOther, kCwd, ago(30));
            QVERIFY(h.load());
            QVERIFY(h.signIn());
            QVERIFY(QTest::qWaitFor([this] { return h.claudeSessions.loaded(); }, 5000));
        }
        // Opens the session and waits for its turns and for the repository.
        void session(const QString &id, int turns) {
            h.workspace.openClaudeSession(id);
            QTRY_VERIFY_WITH_TIMEOUT(h.chat.activeTurns().size() == turns, 5000);
            QTRY_VERIFY_WITH_TIMEOUT(h.worktree.available() && !h.worktree.loading(), 5000);
            QTRY_VERIFY(laidOut(h, "rightBarItem-project"));
            QTest::qWait(80);
        }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void theProjectRowNamesTheFolderAndTheRowsFollowTheSession() {
        Open o;
        o.session(kSession, 2);
        QCOMPARE(textOf(o.h, "rightBarItem-project-label"), QString("project"));
        QCOMPARE(accessibleName(o.h.find("rightBarItem-project")), QString("Folder: /home/user/project"));
        QCOMPARE(textOf(o.h, "rightBarItem-worktree-label"), QString("feat/claude-panel"));
        QCOMPARE(textOf(o.h, "rightBarItem-subagents-label"), QString("2 subagents"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theContextRowIsApproximateOnlyWhileTheWindowIsAnAssumptionNotWhatClaudeCodeReported() {
        Open o;
        o.session(kOther, 5); // a saved session: no live result, so the window is the app's guess
        QTRY_COMPARE(textOf(o.h, "rightBarItem-context-label"), QString("≈22% of context"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theProjectPanelShowsTheFolderAndTheRepositoryAndOffersNoSwitch() {
        Open o;
        o.session(kSession, 2);
        o.h.click(o.h.find("rightBarItem-project"));
        QTRY_VERIFY(laidOut(o.h, "claudeProjectPanel"));
        QCOMPARE(textOf(o.h, "claudeProjectTitle"), QString("Fix the parser test"));
        QCOMPARE(textOf(o.h, "claudeProjectFolder"), kCwd);
        QCOMPARE(textOf(o.h, "claudeProjectRepository"), QString("project"));
        QCOMPARE(textOf(o.h, "claudeProjectBranch"), QString("feat/claude-panel"));
        QCOMPARE(textOf(o.h, "claudeProjectWorktree"), QString("The main checkout"));
        QVERIFY(!o.h.shown("projectChange"));
        QVERIFY(!o.h.shown("projectPicker"));
        QVERIFY(!o.h.shown("projectEmpty"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aFolderOutsideAnyRepositoryIsSaidSoInTheProjectPanel() {
        Open o;
        o.h.runner.setHandler([](const QString &, const QStringList &, const QString &) {
            ProcessResult result;
            result.exitCode = 128;
            return result;
        });
        o.h.workspace.openClaudeSession(kSession);
        QTRY_VERIFY_WITH_TIMEOUT(o.h.worktree.errorCode() == "notGitRepo", 5000);
        o.h.workspace.openTool("project");
        QTRY_VERIFY(laidOut(o.h, "claudeProjectNoRepository"));
        QVERIFY(textOf(o.h, "claudeProjectNoRepository").contains(kCwd));
        QVERIFY(!o.h.shown("claudeProjectBranch"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theWorktreeCommitsFilesAndTerminalWorkInTheSessionsFolder() {
        Open o;
        o.session(kSession, 2);
        QCOMPARE(o.h.worktree.path(), kCwd);
        QCOMPARE(o.h.files.root(), kCwd);
        QCOMPARE(o.h.terminal.cwd(), kCwd);
        o.h.workspace.openTool("worktree");
        QTRY_VERIFY(laidOut(o.h, "worktreeBranch"));
        QCOMPARE(textOf(o.h, "worktreeBranch"), QString("feat/claude-panel"));
        o.h.workspace.openTool("commits");
        QTRY_VERIFY(laidOut(o.h, "commitsBranch"));
        QCOMPARE(textOf(o.h, "commitsBranch"), QString("feat/claude-panel"));
        o.h.workspace.openTool("files");
        QTRY_VERIFY(laidOut(o.h, "filesPanel"));
        o.h.workspace.openTool("terminal");
        QTRY_VERIFY(laidOut(o.h, "terminalPanel"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theSubagentsPanelListsTheOnesTheSessionStarted() {
        Open o;
        o.session(kSession, 2);
        o.h.workspace.openTool("subagents");
        QTRY_VERIFY(laidOut(o.h, "subagentsPanel"));
        QTRY_COMPARE(textOf(o.h, "subagentsTotal"), QString("2 total"));
        QVERIFY(!o.h.shown("subagentsEmpty"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theContextPanelShowsTheRealUseAndTheCostOfTheTurn() {
        Open o;
        o.session(kOther, 5);
        o.h.workspace.openTool("context");
        QTRY_VERIFY(laidOut(o.h, "contextPanel"));
        QCOMPARE(textOf(o.h, "contextPercentLabel"), QString("22%"));
        QCOMPARE(textOf(o.h, "contextCacheWrite").remove(QRegularExpression("\\D")), QString("25200"));
        QVERIFY(!o.h.shown("contextTurnCost")); // the transcript has no per-turn cost
        QVERIFY(o.h.shown("contextTotalCost"));
        QVERIFY(!textOf(o.h, "contextNote").contains("estimate", Qt::CaseInsensitive));

        // A live `result`: the cost of the turn appears, and so does the window it reported.
        ClaudeConversation *conversation = o.h.chat.claudeConversation(kOther);
        QVERIFY(conversation);
        conversation->applyResult(QJsonObject{{"type", "result"},
                                              {"num_turns", 1},
                                              {"total_cost_usd", 0.0123},
                                              {"modelUsage", QJsonObject{{"claude-haiku-5-5", QJsonObject{{"contextWindow", 1000000}}}}}});
        conversation->commit();
        QTRY_VERIFY(laidOut(o.h, "contextTurnCost"));
        QVERIFY2(textOf(o.h, "contextTurnCost").contains("0.0123"), qPrintable(textOf(o.h, "contextTurnCost")));
        QTRY_COMPARE(textOf(o.h, "contextPercentLabel"), QString("4%"));
        QCOMPARE(textOf(o.h, "rightBarItem-context-label"), QString("4% of context")); // the window was reported
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void goingBackToAChatTaskBringsTheOldBarBack() {
        Open o;
        o.h.workspace.openConversation("01OTHER", "Outra");
        QTRY_VERIFY_WITH_TIMEOUT(o.h.inspector.hasConversation(), 5000);
        o.session(kOther, 5);
        QCOMPARE(textOf(o.h, "rightBarItem-project-label"), QString("project"));
        o.h.chat.activate(o.h.chat.tabs().first().toMap().value("key").toString());
        QTRY_COMPARE(textOf(o.h, "rightBarItem-project-label"), QString("casa"));
        QCOMPARE(textOf(o.h, "rightBarItem-context-label"), QString("context"));
        o.h.workspace.openTool("project");
        QTRY_VERIFY(laidOut(o.h, "projectChange"));
        QVERIFY(!o.h.shown("claudeProjectPanel"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aSessionOfAnotherFolderMovesTheWorktreeAlong() {
        Open o;
        o.session(kSession, 2);
        QCOMPARE(o.h.worktree.path(), kCwd);
        o.h.runner.setHandler([](const QString &, const QStringList &args, const QString &) {
            ProcessResult result;
            result.exitCode = 0;
            if (args.size() > 2 && args[2] == "worktree")
                result.out = "worktree /home/user/other-repo\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/main\n\n";
            return result;
        });
        o.h.claudeFolder.addTranscriptText("aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa", "/home/user/other-repo",
                                           "{\"type\":\"user\",\"uuid\":\"u1\",\"cwd\":\"/home/user/other-repo\",\"message\":{\"role\":\"user\",\"content\":\"hello\"}}\n",
                                           ago(2));
        o.h.claudeSessions.refresh();
        QTest::qWait(150);
        o.h.workspace.openClaudeSession("aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa");
        QTRY_COMPARE_WITH_TIMEOUT(o.h.worktree.path(), QString("/home/user/other-repo"), 5000);
        QCOMPARE(o.h.files.root(), QString("/home/user/other-repo"));
        QTRY_COMPARE(textOf(o.h, "rightBarItem-project-label"), QString("other-repo"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(ClaudeInspectorUiTests)
#include "claudeinspector_ui_tests.moc"
