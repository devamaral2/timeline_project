#include <QBuffer>
#include <QImage>
#include <QSignalSpy>
#include <QtTest>

#include "claudestream.h"
#include "testsupport.h"

using testsupport::FakeClaudeFolder;
using testsupport::Harness;

namespace {

const QString kSession = "5e55a10e-0271-4271-8271-000000000271"; // tests/fixtures/claude/transcripts/tool_trace_session
const QString kCwd = "/home/user/project";

QDateTime ago(int hours) {
    return QDateTime::currentDateTimeUtc().addSecs(-3600 * hours);
}

// The Chat on a Claude data folder with one saved session and a fake `claude`.
struct Fixture {
    Harness h;
    Fixture() {
        h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, ago(3));
        QVERIFY(QTest::qWaitFor([this] { return h.claudeSessions.loaded(); }, 5000));
    }
    // The session is open in a terminal (somebody else's process).
    void openInTerminal() {
        h.claudeFolder.addRegistry("4343", 4343,
                                   {{"sessionId", kSession}, {"cwd", kCwd}, {"entrypoint", "cli"}, {"status", "idle"},
                                    {"name", "Fix the parser test"}, {"nameSource", "user"},
                                    {"updatedAt", QDateTime::currentMSecsSinceEpoch()}});
        h.claudeFolder.setLive(4343, h.claudeFolder.procStartOf(4343));
        h.claudeSessions.refresh();
    }
    void open() {
        h.workspace.openClaudeSession(kSession);
        QTRY_VERIFY(!h.chat.activeLoading());
    }
    // Types a message and sends it, through the setup check.
    void say(const QString &text) {
        h.chat.setDraft(text);
        h.chat.send();
    }
    FakeClaudeProcess *process() { return h.claudeCode.last(); }
};

QByteArray pngOf(const QColor &color) {
    QImage image(8, 8, QImage::Format_RGB32);
    image.fill(color);
    QByteArray bytes;
    QBuffer buffer(&bytes);
    buffer.open(QIODevice::WriteOnly);
    image.save(&buffer, "PNG");
    return bytes;
}

} // namespace

// Writing to a Claude Code Session from a tab (ticket 272), through the Chat on the fake client.
class ClaudeWriteTests : public QObject {
    Q_OBJECT

private slots:
    void sendingToAClosedSessionResumesItWithTheSameIdAndAnswersLive() {
        Fixture f;
        f.h.claudeCode.setAnswer(CLAUDE_STREAM("a_plain_text"));
        f.open();
        const int before = f.h.chat.activeTurns().size();
        f.say("Reply with exactly: pong");
        QCOMPARE(f.h.chat.draft(), QString("Reply with exactly: pong")); // kept while `claude` is checked
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        QCOMPARE(f.process()->options().resumeId, kSession);
        QCOMPARE(f.process()->options().cwd, kCwd);
        QVERIFY(!f.process()->options().fork);
        QCOMPARE(f.h.chat.draft(), QString());
        QTRY_COMPARE(f.process()->userTexts(), QStringList({"Reply with exactly: pong"}));
        QCOMPARE(f.h.chat.activeTurns().size(), before + 1);
        QTRY_VERIFY(!f.h.chat.activeRunning());
        QCOMPARE(f.h.chat.activeTurns().last().toMap().value("message").toString(), QString("pong"));
        const QVariantMap usage = f.h.chat.activeClaude().value("usage").toMap();
        QVERIFY(usage.value("costUsd").toDouble() > 0);
        QCOMPARE(f.h.chat.activeClaude().value("live").toString(), QString("idle"));
        QCOMPARE(f.h.chat.activeTurns().last().toMap().value("usage").toMap().value("costUsd"), usage.value("costUsd"));
    }

    void theHistoryIsNotDrawnTwiceOnceTheProcessWritesToTheSameFile() {
        Fixture f;
        f.h.claudeCode.setAnswer(CLAUDE_STREAM("a_plain_text"));
        f.h.workspace.openClaudeSession(kSession); // not waited for: the history is still being read
        const int saved = 2;
        f.say("one more");
        QTRY_VERIFY(!f.h.chat.activeRunning() && f.process() && !f.process()->userTexts().isEmpty());
        QTRY_COMPARE(f.h.chat.activeTurns().size(), saved + 1);
        // What the process would append to the transcript is not read back: the follower is gone.
        const QByteArray line =
            "{\"type\":\"user\",\"uuid\":\"u-from-file\",\"message\":{\"role\":\"user\",\"content\":\"one more\"}}\n";
        QVERIFY(FakeClaudeFolder::append(f.h.claudeSessions.transcriptPath(kSession), line));
        QTest::qWait(300);
        QCOMPARE(f.h.chat.activeTurns().size(), saved + 1);
    }

    void theProcessIsAnnouncedToTheCatalogAsOwnedSoTheSessionReadsAsOpenInCandeia() {
        Fixture f;
        f.open();
        f.say("hi");
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        const qint64 pid = f.process()->pid();
        // The registry file the real process would write (the catalog reads it, not the app).
        f.h.claudeFolder.addRegistry("4343", pid,
                                     {{"sessionId", kSession}, {"cwd", kCwd}, {"entrypoint", "sdk-cli"}, {"status", "busy"},
                                      {"name", "Fix the parser test"}, {"nameSource", "user"},
                                      {"updatedAt", QDateTime::currentMSecsSinceEpoch()}});
        f.h.claudeFolder.setLive(pid, f.h.claudeFolder.procStartOf(pid));
        f.h.claudeSessions.refresh();
        QTRY_COMPARE(f.h.claudeSessions.session(kSession).value("origin").toString(), QString("candeia"));
        QVERIFY(f.h.claudeSessions.session(kSession).value("open").toBool());
        // Open here: no strip, and still writable.
        QCOMPARE(f.h.chat.activeClaude().value("banner").toBool(), false);
        QVERIFY(!f.h.chat.activeClaude().value("readOnly").toBool());
        // Closing the tab lets go of it.
        f.h.chat.closeActiveTab(); // a turn is running: it asks
        f.h.chat.confirmClose();
        QVERIFY(f.process()->inputClosed());
        f.h.claudeFolder.removeRegistry(pid);
        f.h.claudeFolder.kill(pid);
        f.h.claudeSessions.refresh();
        QTRY_VERIFY(!f.h.claudeSessions.session(kSession).value("open").toBool());
    }

    void aSessionOpenInATerminalCannotBeWrittenToUntilItIsContinuedHere() {
        Fixture f;
        f.openInTerminal();
        f.open();
        QTRY_VERIFY(f.h.chat.activeClaude().value("readOnly").toBool());
        QVERIFY(f.h.chat.activeClaude().value("canContinueHere").toBool());
        f.h.chat.setDraft("hello");
        QVERIFY(!f.h.chat.canSend());
        f.h.chat.send();
        QVERIFY(f.h.claudeCode.processes().isEmpty());
    }

    void continuingHereMakesACopyWithANewIdAndLeavesTheOriginalAlone() {
        Fixture f;
        f.h.claudeCode.setAnswer(CLAUDE_STREAM("a_plain_text"));
        f.openInTerminal();
        f.open();
        const QString originalKey = f.h.chat.activeKey();
        const int history = f.h.chat.activeTurns().size();
        const QString copyKey = f.h.chat.continueHere();
        QVERIFY(!copyKey.isEmpty());
        QCOMPARE(f.h.chat.tabs().size(), 2);
        QCOMPARE(f.h.chat.activeKey(), copyKey);
        const QString copyId = f.h.chat.activeClaude().value("id").toString();
        QVERIFY(copyId != kSession);
        QVERIFY(f.h.chat.activeClaude().value("forked").toBool());
        QVERIFY(!f.h.chat.activeClaude().value("readOnly").toBool());
        QTRY_COMPARE(f.h.chat.activeTurns().size(), history); // the history it starts from
        f.say("and now from here");
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        const ClaudeStartOptions o = f.process()->options();
        QCOMPARE(o.resumeId, kSession);
        QVERIFY(o.fork);
        QCOMPARE(o.sessionId, copyId);
        QTRY_VERIFY(!f.h.chat.activeRunning() && f.h.chat.activeTurns().size() == history + 1);
        QVERIFY(!f.h.chat.activeClaude().value("forked").toBool()); // the copy exists now
        // The original is where it was: still read only, with its own turns.
        f.h.chat.activate(originalKey);
        QCOMPARE(f.h.chat.activeClaude().value("id").toString(), kSession);
        QVERIFY(f.h.chat.activeClaude().value("readOnly").toBool());
        QCOMPARE(f.h.chat.activeTurns().size(), history);
        // Nothing to continue when it is not open elsewhere.
        QCOMPARE(f.h.chat.continueHere().isEmpty(), false);
    }

    void nothingIsCopiedFromASessionNobodyHasOpen() {
        Fixture f;
        f.open();
        QCOMPARE(f.h.chat.continueHere(), QString());
        QCOMPARE(f.h.chat.tabs().size(), 1);
    }

    void aMissingClaudeSaysSoAndKeepsTheDraftAndTheNextTryChecksAgain() {
        Fixture f;
        f.h.claudeCode.setSetup(ClaudeSetup::Missing);
        f.open();
        f.say("hello");
        QTRY_COMPARE(f.h.chat.activeClaude().value("setup").toString(), QString("missing"));
        QCOMPARE(f.h.chat.draft(), QString("hello"));
        QVERIFY(f.h.claudeCode.processes().isEmpty());
        f.h.claudeCode.setSetup(ClaudeSetup::NotLoggedIn);
        f.h.chat.send();
        QTRY_COMPARE(f.h.chat.activeClaude().value("setup").toString(), QString("notLoggedIn"));
        f.h.claudeCode.setSetup(ClaudeSetup::Ready);
        f.h.chat.send();
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        QCOMPARE(f.h.chat.activeClaude().value("setup").toString(), QString());
        QCOMPARE(f.h.claudeCode.setupChecks(), 3);
        // Checked once while it works.
        f.say("again");
        QCOMPARE(f.h.claudeCode.setupChecks(), 3);
    }

    void aFailingTurnOffersToTryAgain() {
        Fixture f;
        f.h.claudeCode.setAnswer(CLAUDE_STREAM("i1_error_invalid_model"));
        f.open();
        f.say("hello");
        QTRY_COMPARE(f.h.chat.activeClaude().value("error").toMap().value("kind").toString(), QString("model"));
        QCOMPARE(f.h.chat.activeTurns().last().toMap().value("status").toString(), QString("failed"));
        f.h.chat.retryClaude();
        QCOMPARE(f.process()->userTexts(), QStringList({"hello", "hello"}));
        QCOMPARE(f.h.chat.activeTurns().size(), 4); // the two of the history, the failed one and the new one
    }

    void aMessageSentDuringATurnIsInTheQueueAndCanBeWithdrawn() {
        Fixture f;
        f.open();
        f.say("first");
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        f.say("second");
        f.say("third");
        QTRY_COMPARE(f.h.chat.activeClaude().value("queue").toList().size(), 2);
        QCOMPARE(f.h.chat.activeClaude().value("queue").toList().first().toMap().value("text").toString(), QString("second"));
        const QString uuid = f.h.chat.activeClaude().value("queue").toList().first().toMap().value("uuid").toString();
        f.h.chat.removeQueuedMessage(uuid);
        QCOMPARE(f.h.chat.activeClaude().value("queue").toList().size(), 1);
    }

    void theComposerReadsTheQueueAndTheFolderFromTheChatNotFromTheInfoMap() {
        Fixture f;
        f.open();
        QVERIFY(!f.h.chat.claudeHasQueue());
        QCOMPARE(f.h.chat.claudeCwd(), f.h.chat.activeClaude().value("cwd").toString());
        QVERIFY(!f.h.chat.claudeCwd().isEmpty());
        f.say("first");
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        f.say("second");
        QTRY_VERIFY(f.h.chat.claudeHasQueue());
        QCOMPARE(f.h.chat.claudeQueue().size(), 1);
        const QString uuid = f.h.chat.claudeQueue().first().toMap().value("uuid").toString();
        f.h.chat.removeQueuedMessage(uuid);
        QVERIFY(!f.h.chat.claudeHasQueue());
    }

    void escInterruptsTheRunningTurnOnlyWhenNothingElseIsOpenToClose() {
        Fixture f;
        f.open();
        f.say("a long task");
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        f.h.workspace.setShortcutsOpen(true);
        f.h.workspace.escape(); // closes the overlay
        QCOMPARE(f.process()->requests("interrupt").size(), 0);
        f.h.workspace.escape();
        QCOMPARE(f.process()->requests("interrupt").size(), 1);
    }

    void theCancelButtonInterruptsToo() {
        Fixture f;
        f.open();
        f.say("a long task");
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        f.h.chat.cancel();
        QCOMPARE(f.process()->requests("interrupt").size(), 1);
    }

    void closingATabWithAnIdleSessionClosesItsProcessAtOnce() {
        Fixture f;
        f.h.claudeCode.setAnswer(CLAUDE_STREAM("a_plain_text"));
        f.open();
        f.say("ping");
        QTRY_VERIFY(!f.h.chat.activeRunning() && f.process() && f.process()->played() == false);
        f.h.chat.closeActiveTab();
        QVERIFY(f.h.chat.closeConfirm().isEmpty());
        QTRY_VERIFY(f.process()->inputClosed());
        QCOMPARE(f.h.chat.activeKind(), QString("task")); // the empty tab left behind
    }

    void closingATabWithATurnRunningAsksFirstAndKeepsTheSessionSaved() {
        Fixture f;
        f.open();
        f.say("a long task");
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        QSignalSpy asked(&f.h.chat, &Chat::closeConfirmChanged);
        f.h.chat.closeActiveTab();
        QCOMPARE(f.h.chat.closeConfirm().value("kind").toString(), QString("tab"));
        QCOMPARE(f.h.chat.closeConfirm().value("title").toString(), QString("Fix the parser test"));
        QCOMPARE(f.h.chat.tabs().first().toMap().value("kind").toString(), QString("claude"));
        f.h.chat.dismissClose();
        QVERIFY(f.h.chat.closeConfirm().isEmpty());
        QVERIFY(!f.process()->inputClosed());
        f.h.chat.closeActiveTab();
        f.h.chat.confirmClose();
        QVERIFY(f.process()->inputClosed());
        QCOMPARE(f.process()->requests("interrupt").size(), 1);
        QCOMPARE(f.h.chat.tabs().first().toMap().value("kind").toString(), QString("task"));
        // The session is still there, saved.
        QVERIFY(!f.h.claudeSessions.session(kSession).isEmpty());
    }

    void escDismissesTheConfirmationBeforeAnythingElse() {
        Fixture f;
        f.open();
        f.say("a long task");
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        f.h.chat.closeActiveTab();
        f.h.workspace.escape();
        QVERIFY(f.h.chat.closeConfirm().isEmpty());
        QCOMPARE(f.process()->requests("interrupt").size(), 0);
    }

    void quittingAsksOnlyWhenATurnIsRunning() {
        Fixture f;
        QSignalSpy quit(&f.h.chat, &Chat::quitApproved);
        f.h.chat.requestQuit();
        QCOMPARE(quit.count(), 1); // nothing running
        f.open();
        f.say("a long task");
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        QCOMPARE(f.h.chat.claudeRunningCount(), 1);
        f.h.chat.requestQuit();
        QCOMPARE(quit.count(), 1);
        QCOMPARE(f.h.chat.closeConfirm().value("kind").toString(), QString("app"));
        QCOMPARE(f.h.chat.closeConfirm().value("count").toInt(), 1);
        f.h.chat.dismissClose();
        f.h.chat.requestQuit();
        f.h.chat.confirmClose();
        QCOMPARE(quit.count(), 2);
        QVERIFY(f.process()->inputClosed());
    }
    void aSessionOpenedElsewhereWhileTheSetupIsCheckedIsNotWrittenToAndTheDraftStays() {
        Fixture f;
        f.open();
        f.h.claudeCode.holdSetup(true);
        f.say("hello");
        QCOMPARE(f.h.claudeCode.setupChecks(), 1);
        f.openInTerminal(); // somebody else opens the session while `claude` is being checked
        f.h.claudeCode.holdSetup(false);
        QTest::qWait(100);
        QCOMPARE(f.h.claudeCode.processes().size(), 0);
        QCOMPARE(f.h.chat.draft(), QString("hello"));
        QVERIFY(!f.h.chat.activeClaude().value("setup").toString().contains("checking"));
        QVERIFY(!f.h.chat.sending());
    }

    void whatIsTypedOrAttachedWhileTheSetupIsCheckedStaysInTheComposer() {
        Fixture f;
        f.h.claudeCode.setAnswer(CLAUDE_STREAM("a_plain_text"));
        f.open();
        QVERIFY(f.h.chat.attachImageBytes(pngOf(Qt::red), "sent.png"));
        f.h.claudeCode.holdSetup(true);
        f.say("first message");
        f.h.chat.setDraft("second draft"); // typed while the check runs
        QVERIFY(f.h.chat.attachImageBytes(pngOf(Qt::blue), "later.png"));
        f.h.claudeCode.holdSetup(false);
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        QTRY_COMPARE(f.process()->userTexts().size(), 1);
        QVERIFY(f.process()->userTexts().first().contains("first message"));
        QCOMPARE(f.process()->userImages().first().size(), 1); // only the picture of that message
        QCOMPARE(f.h.chat.draft(), QString("second draft"));
        QCOMPARE(f.h.chat.images().size(), 1);
        QCOMPARE(f.h.chat.images().first().toMap().value("name").toString(), QString("later.png"));
    }
    void whitespaceTypedAfterTheSentDraftWhileTheSetupIsCheckedIsNotLostEither() {
        Fixture f;
        f.h.claudeCode.setAnswer(CLAUDE_STREAM("a_plain_text"));
        f.open();
        f.h.claudeCode.holdSetup(true);
        f.say("first message");
        f.h.chat.setDraft("first message\n"); // the same words and a newline, typed meanwhile
        f.h.claudeCode.holdSetup(false);
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 1);
        QCOMPARE(f.h.chat.draft(), QString("first message\n"));
    }
};

QTEST_MAIN(ClaudeWriteTests)
#include "claudewrite_tests.moc"
