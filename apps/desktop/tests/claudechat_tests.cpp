#include <QSignalSpy>
#include <QtTest>

#include "testsupport.h"

using testsupport::FakeClaudeFolder;
using testsupport::Harness;

namespace {

const QString kSession = "5e55a10e-0271-4271-8271-000000000271"; // tests/fixtures/claude/transcripts/tool_trace_session
const QString kOther = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";   // plain_two_turns
const QString kCwd = "/home/user/project";

QDateTime ago(int hours) {
    return QDateTime::currentDateTimeUtc().addSecs(-3600 * hours);
}

QStringList kinds(const QVariantList &tabs) {
    QStringList out;
    for (const QVariant &tab : tabs)
        out << tab.toMap().value("kind").toString();
    return out;
}

// The Chat with a Claude data folder: one saved session, one open in a terminal.
struct Fixture {
    Harness h;
    QString path;
    Fixture() {
        path = h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, ago(3));
        h.claudeFolder.addTranscript("plain_two_turns", kOther, kCwd, ago(30));
        QVERIFY(QTest::qWaitFor([this] { return h.claudeSessions.loaded(); }, 5000));
    }
    void openInTerminal(const QString &status = "idle") {
        h.claudeFolder.addRegistry("4343", 4343,
                                   {{"sessionId", kSession}, {"cwd", kCwd}, {"entrypoint", "cli"}, {"status", status},
                                    {"name", "Fix the parser test"}, {"nameSource", "user"},
                                    {"updatedAt", QDateTime::currentMSecsSinceEpoch()}});
        h.claudeFolder.setLive(4343, h.claudeFolder.procStartOf(4343));
        h.claudeSessions.refresh();
    }
};

} // namespace

// The chat's tabs of Claude Code Sessions: opened from the catalog, read from the
// transcript, alongside the tabs of chat tasks, which do not change.
class ClaudeChatTests : public QObject {
    Q_OBJECT

private slots:
    void openingASessionMakesAClaudeTabWithItsConversation() {
        Fixture f;
        f.h.workspace.openClaudeSession(kSession);
        QCOMPARE(f.h.chat.activeKind(), QString("claude"));
        QCOMPARE(f.h.chat.tabs().size(), 1); // the empty tab it found was reused
        const QVariantMap tab = f.h.chat.tabs().first().toMap();
        QCOMPARE(tab.value("kind").toString(), QString("claude"));
        QCOMPARE(tab.value("title").toString(), QString("Fix the parser test"));
        QTRY_COMPARE(f.h.chat.activeTurns().size(), 2);
        const QVariantMap first = f.h.chat.activeTurns().first().toMap();
        QCOMPARE(first.value("userText").toString(), QString("Fix the failing test in the parser"));
        QCOMPARE(first.value("route").toString(), QString("claude"));
        QVERIFY(first.value("traceCount").toInt() > 5);
        QVERIFY(first.value("traceOpen").toBool()); // a Claude turn shows its trace unless closed
        QVERIFY(!f.h.chat.activeLoading());
    }

    void aClaudeTabIsNotAChatTask() {
        Fixture f;
        f.h.workspace.openClaudeSession(kSession);
        // Nothing asks the API about it and the task panels see no conversation.
        QCOMPARE(f.h.chat.activeConversationId(), QString());
        QCOMPARE(f.h.workspace.activeConversationId(), QString());
        QCOMPARE(f.h.workspace.activeClaudeSessionId(), kSession);
        QCOMPARE(f.h.workspace.activeClaudeCwd(), kCwd);
        QCOMPARE(f.h.workspace.activeClaudeTitle(), QString("Fix the parser test"));
        QVERIFY(!f.h.chat.canSend());
        f.h.chat.setDraft("hello");
        QVERIFY(f.h.chat.canSend()); // a closed session is written to (ticket 272)
        f.openInTerminal();
        QTRY_VERIFY(!f.h.chat.canSend()); // open elsewhere: read only until "Continuar aqui"
    }

    void tabsOfChatTasksAndOfSessionsLiveSideBySideAndSwitchBack() {
        Fixture f;
        f.h.workspace.openConversation("01CHAT", "A chat task");
        f.h.workspace.openClaudeSession(kSession);
        f.h.workspace.openClaudeSession(kOther);
        QCOMPARE(kinds(f.h.chat.tabs()), QStringList({"task", "claude", "claude"}));
        QCOMPARE(f.h.workspace.activeClaudeSessionId(), kOther);
        f.h.chat.activate(f.h.chat.tabs().first().toMap().value("key").toString());
        QCOMPARE(f.h.chat.activeKind(), QString("task"));
        QCOMPARE(f.h.chat.activeConversationId(), QString("01CHAT"));
        QCOMPARE(f.h.workspace.activeConversationId(), QString("01CHAT"));
        QCOMPARE(f.h.workspace.activeClaudeSessionId(), QString()); // cleared for a task
        QCOMPARE(f.h.chat.activeClaude(), QVariantMap());
    }

    void openingTheSameSessionAgainBringsItsTabToTheFront() {
        Fixture f;
        f.h.workspace.openClaudeSession(kSession);
        f.h.workspace.openClaudeSession(kOther);
        f.h.workspace.openClaudeSession(kSession);
        QCOMPARE(f.h.chat.tabs().size(), 2);
        QCOMPARE(f.h.workspace.activeClaudeSessionId(), kSession);
    }

    void aSessionIsNeverOpenedOverATaskTab() {
        Fixture f;
        f.h.workspace.openConversation("01CHAT", "A chat task");
        f.h.workspace.openClaudeSession(kSession);
        QCOMPARE(kinds(f.h.chat.tabs()), QStringList({"task", "claude"}));
        QCOMPARE(f.h.chat.tabs().first().toMap().value("id").toString(), QString("01CHAT"));
        // And a Claude tab is not a blank tab to reuse for the next task.
        f.h.workspace.openConversation("01OTHER", "Another");
        QCOMPARE(kinds(f.h.chat.tabs()), QStringList({"task", "claude", "task"}));
    }

    void anUnknownSessionOpensNothing() {
        Fixture f;
        f.h.workspace.openClaudeSession("00000000-0000-4000-8000-00000000dead");
        QCOMPARE(f.h.chat.tabs().size(), 1);
        QCOMPARE(f.h.chat.activeKind(), QString("task"));
    }

    void linesAppendedToTheTranscriptShowInTheTabWithoutReloading() {
        Fixture f;
        f.h.workspace.openClaudeSession(kSession);
        QTRY_COMPARE(f.h.chat.activeTurns().size(), 2);
        QSignalSpy active(&f.h.chat, &Chat::activeChanged);
        const QByteArray line =
            "{\"type\":\"user\",\"uuid\":\"u-live\",\"message\":{\"role\":\"user\",\"content\":\"One more thing\"}}\n";
        QVERIFY(FakeClaudeFolder::append(f.path, line));
        QTRY_COMPARE(f.h.chat.activeTurns().size(), 3);
        QCOMPARE(f.h.chat.activeTurns().last().toMap().value("userText").toString(), QString("One more thing"));
        QVERIFY(active.count() >= 1);
    }

    void aSessionOpenInATerminalSaysWhereItIsAndAClosedOneSaysNothing() {
        Fixture f;
        f.h.workspace.openClaudeSession(kSession);
        QCOMPARE(f.h.chat.activeClaude().value("open").toBool(), false);
        QCOMPARE(f.h.chat.activeClaude().value("banner").toBool(), false);
        f.openInTerminal();
        QTRY_VERIFY(f.h.chat.activeClaude().value("open").toBool());
        QCOMPARE(f.h.chat.activeClaude().value("origin").toString(), QString("terminal"));
        QCOMPARE(f.h.chat.activeClaude().value("banner").toBool(), true);
        QCOMPARE(f.h.chat.activeClaude().value("folderLabel").toString(), QString("project"));
        QCOMPARE(f.h.chat.activeClaude().value("branch").toString(), QString("fix/parser"));
        // It closes: the strip goes away.
        f.h.claudeFolder.removeRegistry(4343);
        f.h.claudeFolder.kill(4343);
        f.h.claudeSessions.refresh();
        QTRY_VERIFY(!f.h.chat.activeClaude().value("banner").toBool());
    }

    void aSessionAnotherProcessOfTheAppHoldsStillHasTheStripBecauseThisTabDoesNotWriteToIt() {
        Fixture f;
        f.openInTerminal();
        f.h.claudeSessions.addOwnedPid(4343);
        f.h.claudeSessions.refresh();
        f.h.workspace.openClaudeSession(kSession);
        QTRY_COMPARE(f.h.chat.activeClaude().value("origin").toString(), QString("candeia"));
        QCOMPARE(f.h.chat.activeClaude().value("banner").toBool(), true);
        QCOMPARE(f.h.chat.activeClaude().value("readOnly").toBool(), true);
    }

    void aWorkingSessionHasItsLastTurnOpenUntilItIsIdleAgain() {
        Fixture f;
        f.openInTerminal("busy");
        f.h.workspace.openClaudeSession(kSession);
        QTRY_COMPARE(f.h.chat.activeTurns().size(), 2);
        QTRY_VERIFY(f.h.chat.activeRunning());
        QVERIFY(f.h.chat.activeTurns().last().toMap().value("open").toBool());
        QVERIFY(f.h.chat.tabs().first().toMap().value("running").toBool());
        QVERIFY(!f.h.chat.activeTurns().first().toMap().value("open").toBool());
        f.h.claudeFolder.addRegistry("4343", 4343, {{"status", "idle"}});
        f.h.claudeSessions.refresh();
        QTRY_VERIFY(!f.h.chat.activeRunning());
        QVERIFY(!f.h.chat.activeTurns().last().toMap().value("open").toBool());
    }

    void anEntryOfTheTraceOpensAndClosesFromTheChat() {
        Fixture f;
        f.h.workspace.openClaudeSession(kSession);
        QTRY_COMPARE(f.h.chat.activeTurns().size(), 2);
        const QString turnId = f.h.chat.activeTurns().first().toMap().value("id").toString();
        QVERIFY(f.h.chat.activeTurns().first().toMap().value("openEntries").toStringList().isEmpty());
        f.h.chat.toggleEntry(turnId, "toolu_edit");
        QCOMPARE(f.h.chat.activeTurns().first().toMap().value("openEntries").toStringList(), QStringList({"toolu_edit"}));
        f.h.chat.toggleEntry(turnId, "toolu_edit");
        QVERIFY(f.h.chat.activeTurns().first().toMap().value("openEntries").toStringList().isEmpty());
        // The whole trace can be folded too.
        f.h.chat.toggleTrace(turnId);
        QVERIFY(!f.h.chat.activeTurns().first().toMap().value("traceOpen").toBool());
    }

    void tabsCycleThroughTasksAndSessionsInOrderAndWrapRound() {
        Fixture f;
        f.h.workspace.openConversation("01CHAT", "A chat task");
        f.h.workspace.openClaudeSession(kSession);
        f.h.workspace.openClaudeSession(kOther);
        const auto front = [&] { return f.h.chat.activeIndex(); };
        QCOMPARE(front(), 2);
        f.h.workspace.requestNextTab();
        QCOMPARE(front(), 0); // wraps
        f.h.workspace.requestNextTab();
        QCOMPARE(front(), 1);
        f.h.workspace.requestPreviousTab();
        f.h.workspace.requestPreviousTab();
        QCOMPARE(front(), 2); // wraps backwards
        QCOMPARE(f.h.workspace.activeClaudeSessionId(), kOther);
    }

    void closingASessionTabKeepsTheSessionAndStopsFollowing() {
        Fixture f;
        f.h.workspace.openClaudeSession(kSession);
        QTRY_COMPARE(f.h.chat.activeTurns().size(), 2);
        f.h.chat.closeActiveTab();
        QCOMPARE(f.h.chat.activeKind(), QString("task"));
        QCOMPARE(f.h.workspace.activeClaudeSessionId(), QString());
        QVERIFY(QFileInfo::exists(f.path)); // the transcript is the session: closing the tab never touches it
        QVERIFY(f.h.chat.claudeConversation(kSession) == nullptr);
        // It opens again, from the start.
        f.h.workspace.openClaudeSession(kSession);
        QTRY_COMPARE(f.h.chat.activeTurns().size(), 2);
    }
};

QTEST_MAIN(ClaudeChatTests)
#include "claudechat_tests.moc"
