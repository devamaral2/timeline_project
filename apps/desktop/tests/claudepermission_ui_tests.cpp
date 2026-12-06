#include <QJsonArray>
#include <QQuickItem>
#include <QQuickWindow>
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

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

// The keyboard is on this item (Tab would have brought it there).
bool focusOn(QQuickItem *item) {
    if (!item)
        return false;
    item->forceActiveFocus(Qt::TabFocusReason);
    return QTest::qWaitFor([item] { return item->hasActiveFocus(); }, 2000);
}

// The ring the item draws while the keyboard is on it.
bool ringShown(QQuickItem *item) {
    QQuickItem *ring = testsupport::item(item, "focusRing");
    return ring && ring->isVisible();
}

} // namespace

// Permission, question and plan cards and the mode chip in the window (ticket 274).
class ClaudePermissionUiTests : public QObject {
    Q_OBJECT

    struct Open {
        Harness h;
        explicit Open(const QString &stream = {}) {
            if (!stream.isEmpty())
                h.claudeCode.setAnswer(stream);
            h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, QDateTime::currentDateTimeUtc().addSecs(-3 * 3600));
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
        // Waits for the card the CLI asked, scrolls to it, and returns its id.
        QString card() {
            const bool asked = QTest::qWaitFor([this] { return !h.chat.activeClaude().value("pending").toList().isEmpty(); }, 5000);
            Q_UNUSED(asked); // the test fails on the empty id
            const QString id = h.chat.activeClaude().value("pending").toList().first().toMap().value("id").toString();
            QMetaObject::invokeMethod(h.find("turnList"), "positionViewAtEnd");
            const bool shown = QTest::qWaitFor([this, id] { return laidOut(h, "claudeCard_" + id); }, 5000);
            Q_UNUSED(shown);
            // A press on a list that is still scrolling to the end only stops it: wait until it rests.
            const bool still = QTest::qWaitFor([this] {
                QQuickItem *list = h.find("turnList");
                return !list->property("moving").toBool() && !list->property("flicking").toBool();
            }, 5000);
            Q_UNUSED(still);
            return id;
        }
        FakeClaudeProcess *process() { return h.claudeCode.last(); }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void aPermissionCardNamesTheToolShowsWhatItWillDoAndHasTheThreeAnswers() {
        Open o(CLAUDE_STREAM("c_write_allow"));
        o.type("Write c1.txt");
        const QString id = o.card();
        QCOMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardTitle"), QString("Claude wants to use Write"));
        QVERIFY(laidOut(o.h, "claudeCardAllow_" + id));
        QVERIFY(laidOut(o.h, "claudeCardAlways_" + id));
        // A write only suggests a mode, so "always" is every write of the session: the button says so.
        QCOMPARE(o.h.find("claudeCardAlways_" + id)->property("label").toString(), QString("Allow every Write call in this session"));
        QVERIFY(laidOut(o.h, "claudeCardDeny_" + id));
        QVERIFY(!o.h.shown("claudeCardApprove_" + id));
        // What it will do: the file and the lines it writes.
        QVERIFY(textOf(o.h.find("claudeCard_" + id), "claudeEntryText").contains("c1.txt"));
        QVERIFY(testsupport::item(o.h.find("claudeCard_" + id), "claudeDiffLine"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void clickingAllowOnceAnswersAndTheTurnGoesOn() {
        Open o(CLAUDE_STREAM("c_write_allow"));
        o.type("Write c1.txt");
        const QString id = o.card();
        o.h.click(o.h.find("claudeCardAllow_" + id));
        QCOMPARE(o.process()->responseTo(id).value("response").toObject().value("behavior").toString(), QString("allow"));
        QTRY_VERIFY(!o.h.shown("claudeCardAllow_" + id));
        QTRY_COMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardState"), QString("Allowed once"));
        QTRY_VERIFY(!o.h.chat.activeRunning());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void clickingDenyAnswersNoAndTheCardStaysAsDenied() {
        Open o(CLAUDE_STREAM("d_write_deny"));
        o.type("Write d1.txt");
        const QString id = o.card();
        o.h.click(o.h.find("claudeCardDeny_" + id));
        QCOMPARE(o.process()->responseTo(id).value("response").toObject().value("behavior").toString(), QString("deny"));
        QTRY_COMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardState"), QString("Denied"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void clickingAllowAlwaysSendsTheSessionRule() {
        Open o(CLAUDE_STREAM("c2_bash_rule_suggestion"));
        o.type("run it");
        const QString id = o.card();
        o.h.click(o.h.find("claudeCardAlways_" + id));
        const QJsonObject body = o.process()->responseTo(id).value("response").toObject();
        QCOMPARE(body.value("updatedPermissions").toArray().first().toObject().value("destination").toString(), QString("session"));
        QTRY_COMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardState"), QString("Allowed for this session"));
    }

    void aQuestionIsButtonsAndOneClickAnswers() {
        Open o(CLAUDE_STREAM("j_ask_user_question"));
        o.type("ask me");
        const QString id = o.card();
        QVERIFY(laidOut(o.h, "claudeCardOption_" + id + "_0_Red"));
        QVERIFY(laidOut(o.h, "claudeCardOption_" + id + "_0_Blue"));
        QVERIFY(!o.h.shown("claudeCardAllow_" + id));
        QVERIFY(!o.h.shown("claudeCardSubmit_" + id)); // one single choice question: no send button
        QCOMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardQuestion"), QString("Which color do you prefer?"));
        // The list may still be settling under the first press (it only stops a scroll): press again until answered.
        QTRY_VERIFY([&] {
            if (o.process()->responseTo(id).isEmpty())
                o.h.click(o.h.find("claudeCardOption_" + id + "_0_Blue"));
            return !o.process()->responseTo(id).isEmpty();
        }());
        QCOMPARE(o.process()->responseTo(id).value("response").toObject().value("updatedInput").toObject()
                     .value("answers").toObject().value("Which color do you prefer?").toString(), QString("Blue"));
        QTRY_COMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardState"), QString("Answered"));
        QTRY_VERIFY(textOf(o.h.find("claudeCard_" + id), "claudeCardAnswers").contains("Blue"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aQuestionTakesTheUsersOwnWordsAsTheAnswer() {
        Open o(CLAUDE_STREAM("j_ask_user_question"));
        o.type("ask me");
        const QString id = o.card();
        QTRY_VERIFY(laidOut(o.h, "claudeCardOtherField_" + id + "_0"));
        o.h.click(o.h.find("claudeCardOtherField_" + id + "_0"));
        o.h.type("Teal");
        QTRY_VERIFY(laidOut(o.h, "claudeCardOtherUse_" + id + "_0"));
        QTRY_COMPARE(o.h.find("claudeCardOtherUse_" + id + "_0")->property("enabled").toBool(), true);
        o.h.click(o.h.find("claudeCardOtherUse_" + id + "_0"));
        QTRY_VERIFY(!o.process()->responseTo(id).isEmpty());
        QCOMPARE(o.process()->responseTo(id).value("response").toObject().value("updatedInput").toObject()
                     .value("answers").toObject().value("Which color do you prefer?").toString(), QString("Teal"));
        QTRY_VERIFY(textOf(o.h.find("claudeCard_" + id), "claudeCardAnswers").contains("Teal"));
        QVERIFY(!o.h.shown("claudeCardOtherField_" + id + "_0")); // answered: no field any more
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aSessionTheCliRunsInBypassShowsAWarningWithAWayBackToDefault() {
        Open o;
        o.type("hello");
        QTRY_VERIFY(o.process());
        QVERIFY(!o.h.shown("claudeBypassWarning"));
        o.process()->emitLine({{"type", "system"}, {"subtype", "status"}, {"status", QJsonValue::Null}, {"permissionMode", "bypassPermissions"}});
        QTRY_VERIFY(laidOut(o.h, "claudeBypassWarning"));
        QVERIFY(textOf(o.h.find("claudeBypassWarning"), "claudeBypassText").contains("bypass"));
        QTRY_VERIFY(laidOut(o.h, "claudeBypassSwitch"));
        o.h.click(o.h.find("claudeBypassSwitch"));
        QCOMPARE(o.process()->requests("set_permission_mode").last().value("mode").toString(), QString("default"));
        QTRY_VERIFY(!o.h.shown("claudeBypassWarning"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aPlanCardApprovesOrKeepsPlanning() {
        Open o(CLAUDE_STREAM("r_plan_mode"));
        o.type("make a plan");
        const QString id = o.card();
        QVERIFY(laidOut(o.h, "claudeCardApprove_" + id));
        QVERIFY(laidOut(o.h, "claudeCardKeep_" + id));
        QVERIFY(!o.h.shown("claudeCardAlways_" + id));
        QCOMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardTitle"), QString("Claude has a plan"));
        QTRY_VERIFY([&] { // the list may still be settling under the first press: press again until answered
            if (o.process()->responseTo(id).isEmpty())
                o.h.click(o.h.find("claudeCardApprove_" + id));
            return !o.process()->responseTo(id).isEmpty();
        }());
        QCOMPARE(o.process()->responseTo(id).value("response").toObject().value("behavior").toString(), QString("allow"));
        QTRY_COMPARE(textOf(o.h.find("claudeCard_" + id), "claudeCardState"), QString("Plan approved"));
        // The write that follows the plan asks next, and the mode chip left plan mode.
        QTRY_COMPARE(o.h.chat.activeClaude().value("pending").toList().size(), 1);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aFoldedTraceDoesNotHideACardThatWaitsForAnAnswer() {
        Open o(CLAUDE_STREAM("c_write_allow"));
        o.type("Write c1.txt");
        const QString id = o.card();
        const QString turnId = o.h.chat.activeTurns().last().toMap().value("id").toString();
        o.h.chat.toggleTrace(turnId);
        QTest::qWait(50);
        QVERIFY(laidOut(o.h, "claudeCardAllow_" + id));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theModeChipListsThreeModesAndPicksOneForTheSession() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "composerMode"));
        QCOMPARE(textOf(o.h.find("composerMode"), "composerModeLabel"), QString("Default"));
        QVERIFY(!o.h.shown("composerModePopover"));
        o.h.click(o.h.find("composerMode"));
        QTRY_VERIFY(laidOut(o.h, "composerModePopover"));
        QVERIFY(laidOut(o.h, "composerModeOption_default"));
        QVERIFY(laidOut(o.h, "composerModeOption_acceptEdits"));
        QVERIFY(laidOut(o.h, "composerModeOption_plan"));
        QVERIFY(!o.h.find("composerModeOption_bypassPermissions"));
        QTest::qWait(100); // a list opened a moment ago is drawn once before a click reaches its buttons
        o.h.click(o.h.find("composerModeOption_plan"));
        QTRY_COMPARE(textOf(o.h.find("composerMode"), "composerModeLabel"), QString("Plan"));
        QVERIFY(!o.h.shown("composerModePopover"));
        // The session is already running (it started when it was opened): the process is told.
        QTRY_VERIFY(o.process());
        QTRY_COMPARE(o.process()->requests("set_permission_mode").size(), 1);
        QCOMPARE(o.process()->requests("set_permission_mode").first().value("mode").toString(), QString("plan"));
        QCOMPARE(o.h.chat.activeClaude().value("permissionMode").toString(), QString("plan"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theModeListStaysOpenWhileATurnStreamsAndAClickAppliesTheMode() {
        Open o;
        o.type("hello");
        QTRY_VERIFY(o.process());
        QTRY_VERIFY(laidOut(o.h, "composerMode"));
        o.h.click(o.h.find("composerMode"));
        QTRY_VERIFY(laidOut(o.h, "composerModePopover"));
        // The turn writes while the list is open: every commit redraws the turns.
        o.process()->emitLine({{"type", "stream_event"},
                               {"event", QJsonObject{{"type", "content_block_delta"},
                                                     {"delta", QJsonObject{{"type", "text_delta"}, {"text", "Working on it"}}}}}});
        QTRY_VERIFY(!o.h.chat.activeTurns().isEmpty() && o.h.chat.activeTurns().last().toMap().value("message").toString() == "Working on it");
        QTest::qWait(100);
        QVERIFY(laidOut(o.h, "composerModePopover"));
        o.h.click(o.h.find("composerModeOption_acceptEdits"));
        QTRY_COMPARE(o.process()->requests("set_permission_mode").size(), 1);
        QCOMPARE(o.process()->requests("set_permission_mode").first().value("mode").toString(), QString("acceptEdits"));
        QTRY_COMPARE(textOf(o.h.find("composerMode"), "composerModeLabel"), QString("Accept edits"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theChipIsNotInAChatTask() {
        Open o;
        o.h.chat.newTab();
        QTRY_VERIFY(o.h.chat.activeKind() == "task");
        QTest::qWait(50);
        QVERIFY(!o.h.shown("composerMode"));
    }
    void aPermissionCardAnswersFromTheKeyboard() {
        Open o(CLAUDE_STREAM("c_write_allow"));
        o.type("Write c1.txt");
        const QString id = o.card();
        QQuickItem *allow = o.h.find("claudeCardAllow_" + id);
        QVERIFY(focusOn(allow));
        QVERIFY(ringShown(allow));
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.process()->responseTo(id).value("response").toObject().value("behavior").toString(), QString("allow"));
    }

    void aQuestionOptionAnswersFromTheKeyboard() {
        Open q(CLAUDE_STREAM("j_ask_user_question"));
        q.type("ask me");
        const QString question = q.card();
        QQuickItem *blue = q.h.find("claudeCardOption_" + question + "_0_Blue");
        QVERIFY(focusOn(blue));
        QVERIFY(ringShown(blue));
        q.h.key(Qt::Key_Space);
        QTRY_COMPARE(q.process()->responseTo(question).value("response").toObject().value("updatedInput").toObject()
                         .value("answers").toObject().value("Which color do you prefer?").toString(), QString("Blue"));
    }

    void theModeChipAndItsListWorkFromTheKeyboard() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "composerMode"));
        QVERIFY(focusOn(o.h.find("composerMode")));
        QVERIFY(ringShown(o.h.find("composerMode")));
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(laidOut(o.h, "composerModePopover"));
        QQuickItem *plan = o.h.find("composerModeOption_plan");
        QVERIFY(focusOn(plan));
        o.h.key(Qt::Key_Space);
        QTRY_COMPARE(textOf(o.h.find("composerMode"), "composerModeLabel"), QString("Plan"));
        QVERIFY(!o.h.shown("composerModePopover"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(ClaudePermissionUiTests)
#include "claudepermission_ui_tests.moc"
