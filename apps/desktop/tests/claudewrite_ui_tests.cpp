#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "claudestream.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kSession = "5e55a10e-0271-4271-8271-000000000271"; // tool_trace_session
const QString kCwd = "/home/user/project";

QString textOf(QQuickItem *from, const QString &name) {
    QQuickItem *found = testsupport::item(from, name);
    return found ? found->property("text").toString() : QStringLiteral("<missing %1>").arg(name);
}

// The text of every item with this name under `from`, in tree order (every turn of the list has its own).
void textsOf(QQuickItem *from, const QString &name, QStringList *out) {
    if (!from)
        return;
    if (from->objectName() == name && from->isVisible())
        *out << from->property("text").toString();
    for (QQuickItem *child : from->childItems())
        textsOf(child, name, out);
}

// The last item of that name in the list that is on screen (every turn has its own copy).
QQuickItem *lastShown(QQuickItem *from, const QString &name, QQuickItem *best = nullptr) {
    if (!from)
        return best;
    bool visible = true;
    for (QQuickItem *up = from; up; up = up->parentItem())
        visible = visible && up->isVisible();
    if (from->objectName() == name && visible)
        best = from;
    for (QQuickItem *child : from->childItems())
        best = lastShown(child, name, best);
    return best;
}

QStringList allTexts(const Harness &h, const QString &name) {
    QStringList out;
    textsOf(h.find("turnList"), name, &out);
    return out;
}

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

} // namespace

// Writing to a Claude Code Session in the window (ticket 272): the composer, the live
// answer, the queue, Esc, the errors, "Continue here" and the confirmations.
class ClaudeWriteUiTests : public QObject {
    Q_OBJECT

    struct Open {
        Harness h;
        explicit Open(bool inTerminal = false, const QString &stream = {}) {
            if (!stream.isEmpty())
                h.claudeCode.setAnswer(stream);
            h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, QDateTime::currentDateTimeUtc().addSecs(-3 * 3600));
            if (inTerminal) {
                h.claudeFolder.addRegistry("4343", 4343,
                                           {{"sessionId", kSession}, {"cwd", kCwd}, {"entrypoint", "cli"}, {"status", "idle"},
                                            {"name", "Fix the parser test"}, {"nameSource", "user"},
                                            {"updatedAt", QDateTime::currentMSecsSinceEpoch()}});
                h.claudeFolder.setLive(4343, h.claudeFolder.procStartOf(4343));
            }
            QVERIFY(h.load());
            QVERIFY(h.signIn());
            QVERIFY(QTest::qWaitFor([this] { return h.claudeSessions.loaded(); }, 5000));
            h.workspace.setSidebarMode("claude");
            QTRY_VERIFY_WITH_TIMEOUT(laidOut(h, "claudeRow-" + kSession), 5000);
            h.click(h.find("claudeRow-" + kSession));
            QTRY_VERIFY(!h.chat.activeLoading());
        }
        void type(const QString &text) {
            QTRY_VERIFY(laidOut(h, "composerInput"));
            h.click(h.find("composerInput"));
            h.type(text);
            h.key(Qt::Key_Return);
        }
        FakeClaudeProcess *process() { return h.claudeCode.last(); }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void aClosedSessionHasTheFieldWithoutTheRouteModelAndAttachOfAChatTask() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "composerInput"));
        QVERIFY(laidOut(o.h, "composerSend"));
        QVERIFY(!o.h.shown("composerReadOnly"));
        QVERIFY(!o.h.shown("composerRoute"));
        QVERIFY(!o.h.shown("composerAttach"));
        QVERIFY(!o.h.shown("composerContinueHere"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void typingAndEnterSendsTheMessageAndTheAnswerAppearsWithItsCost() {
        Open o(false, CLAUDE_STREAM("a_plain_text"));
        o.type("Reply with exactly: pong");
        QTRY_VERIFY(o.process() && o.process()->userTexts() == QStringList({"Reply with exactly: pong"}));
        QCOMPARE(o.h.chat.draft(), QString());
        QTRY_VERIFY(!allTexts(o.h, "turnUsage").isEmpty());
        QVERIFY(allTexts(o.h, "turnUsage").last().contains("$0.0"));
        QVERIFY(!o.h.shown("composerCancel"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void textStreamsIntoTheTurnWhileItIsBeingWritten() {
        Open o;
        o.type("hi");
        QTRY_VERIFY(o.process());
        o.process()->emitLine({{"type", "stream_event"},
                               {"event", QJsonObject{{"type", "content_block_delta"},
                                                     {"delta", QJsonObject{{"type", "text_delta"}, {"text", "Partial answ"}}}}}});
        QTRY_VERIFY(!allTexts(o.h, "turnMessage").isEmpty() && allTexts(o.h, "turnMessage").last() == "Partial answ");
        QVERIFY(laidOut(o.h, "composerCancel")); // a turn is running
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void messagesSentDuringATurnShowInTheQueueAndCanBeWithdrawn() {
        Open o;
        o.type("first");
        QTRY_VERIFY(o.process());
        o.type("second");
        QTRY_VERIFY(laidOut(o.h, "composerQueue"));
        QCOMPARE(textOf(o.h.find("composerQueue"), "composerQueuedText"), QString("second"));
        const QString uuid = o.h.chat.activeClaude().value("queue").toList().first().toMap().value("uuid").toString();
        o.h.click(o.h.find("composerQueuedRemove_" + uuid));
        QTRY_VERIFY(!o.h.shown("composerQueue"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void escInterruptsTheTurnAndTheCancelButtonDoesToo() {
        Open o;
        o.type("a long task");
        QTRY_VERIFY(o.process());
        o.h.key(Qt::Key_Escape);
        QCOMPARE(o.process()->requests("interrupt").size(), 1);
        QTRY_VERIFY(laidOut(o.h, "composerCancel"));
        o.h.click(o.h.find("composerCancel"));
        QCOMPARE(o.process()->requests("interrupt").size(), 2);
    }

    void aFailedTurnSaysWhatHappenedAndTryAgainSendsTheMessageAgain() {
        Open o(false, CLAUDE_STREAM("i1_error_invalid_model"));
        o.type("hello");
        QTRY_VERIFY(!allTexts(o.h, "turnClaudeErrorText").isEmpty());
        QCOMPARE(allTexts(o.h, "turnClaudeErrorText").last(), QString("The model chosen for this session is not available."));
        // The CLI's own words are the answer already drawn: not said twice.
        QVERIFY(allTexts(o.h, "turnClaudeErrorDetail").isEmpty());
        QVERIFY(allTexts(o.h, "turnMessage").last().contains("selected model"));
        QMetaObject::invokeMethod(o.h.find("turnList"), "positionViewAtEnd");
        QTest::qWait(50);
        QQuickItem *retry = lastShown(o.h.find("turnList"), "turnRetry");
        QVERIFY(retry);
        o.h.click(retry);
        QCOMPARE(o.process()->userTexts(), QStringList({"hello", "hello"}));
        QVERIFY(o.h.chat.activeClaude().value("error").toMap().isEmpty());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aSessionOpenInATerminalOffersToContinueOnACopy() {
        Open o(true);
        QTRY_VERIFY(laidOut(o.h, "composerContinueHere"));
        QVERIFY(!o.h.shown("composerInput"));
        QVERIFY(textOf(o.h.find("composer"), "composerReadOnly").startsWith("Read only."));
        o.h.click(o.h.find("composerContinueHere"));
        QCOMPARE(o.h.chat.tabs().size(), 2);
        QTRY_VERIFY(laidOut(o.h, "composerInput"));
        QVERIFY(!o.h.shown("composerContinueHere"));
        QVERIFY(!o.h.shown("claudeBanner")); // the copy is nobody else's
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aMissingClaudeShowsWhatToRunAndKeepsWhatWasTyped() {
        Open o;
        o.h.claudeCode.setSetup(ClaudeSetup::Missing);
        o.type("hello");
        QTRY_VERIFY(laidOut(o.h, "composerClaudeSetup"));
        QVERIFY(textOf(o.h.find("composer"), "composerClaudeSetup").contains("claude auth login"));
        QCOMPARE(o.h.chat.draft(), QString("hello"));
        o.h.claudeCode.setSetup(ClaudeSetup::NotLoggedIn);
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(textOf(o.h.find("composer"), "composerClaudeSetup").contains("not signed in"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void closingATabWithATurnRunningAsksAndKeepWorkingKeepsIt() {
        Open o;
        o.type("a long task");
        QTRY_VERIFY(o.process());
        o.h.key(Qt::Key_W, Qt::ControlModifier);
        QTRY_VERIFY(laidOut(o.h, "closeConfirm"));
        QVERIFY(textOf(o.h.find("closeConfirm"), "closeConfirmBody").startsWith("Fix the parser test is still working"));
        o.h.click(o.h.find("closeConfirmKeep"));
        QTRY_VERIFY(!o.h.shown("closeConfirm"));
        QCOMPARE(o.h.chat.activeKind(), QString("claude"));
        o.h.key(Qt::Key_W, Qt::ControlModifier);
        QTRY_VERIFY(laidOut(o.h, "closeConfirm"));
        o.h.key(Qt::Key_Escape); // dismisses it, and does not interrupt
        QTRY_VERIFY(!o.h.shown("closeConfirm"));
        QCOMPARE(o.process()->requests("interrupt").size(), 0);
        o.h.key(Qt::Key_W, Qt::ControlModifier);
        QTRY_VERIFY(laidOut(o.h, "closeConfirmStop"));
        o.h.click(o.h.find("closeConfirmStop"));
        QCOMPARE(o.h.chat.activeKind(), QString("task"));
        QVERIFY(o.process()->inputClosed());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void quittingWithATurnRunningAsksFirst() {
        Open o;
        QSignalSpy quit(&o.h.chat, &Chat::quitApproved);
        o.type("a long task");
        QTRY_VERIFY(o.process());
        o.h.key(Qt::Key_Q, Qt::ControlModifier);
        QTRY_VERIFY(laidOut(o.h, "closeConfirm"));
        QCOMPARE(quit.count(), 0);
        QCOMPARE(textOf(o.h.find("closeConfirm"), "closeConfirmTitle"), QString("Quit Candeia?"));
        o.h.click(o.h.find("closeConfirmStop"));
        QCOMPARE(quit.count(), 1);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(ClaudeWriteUiTests)
#include "claudewrite_ui_tests.moc"
