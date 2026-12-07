#include <QQuickItem>
#include <QQuickWindow>
#include <QtTest>

#include "testsupport.h"

using testsupport::FakeClaudeFolder;
using testsupport::Harness;

namespace {

const QString kSession = "5e55a10e-0271-4271-8271-000000000271"; // tool_trace_session
const QString kOther = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";   // plain_two_turns
const QString kCwd = "/home/user/project";

QDateTime ago(int hours) {
    return QDateTime::currentDateTimeUtc().addSecs(-3600 * hours);
}

QString textOf(QQuickItem *from, const QString &name) {
    QQuickItem *found = testsupport::item(from, name);
    return found ? found->property("text").toString() : QStringLiteral("<missing %1>").arg(name);
}

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

// Every text drawn inside an item.
void collectTexts(QQuickItem *item, QStringList *texts) {
    if (!item || !item->isVisible())
        return;
    if (item->property("text").isValid())
        *texts << item->property("text").toString();
    for (QQuickItem *child : item->childItems())
        collectTexts(child, texts);
}

} // namespace

// A Claude Code Session opened from the left bar, in the real window: its turns
// with the trace entries that open, the strip that says where it is open, the
// composer that cannot write, and the tabs that switch from the keyboard.
class ClaudeChatUiTests : public QObject {
    Q_OBJECT

    struct Open {
        Harness h;
        QString path;
        // kSession saved (a terminal session when `inTerminal`), kOther saved; the Claude mode is showing.
        explicit Open(bool inTerminal = false) {
            path = h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, ago(3));
            h.claudeFolder.addTranscript("plain_two_turns", kOther, kCwd, ago(30));
            if (inTerminal) {
                h.claudeFolder.addRegistry("4343", 4343,
                                           {{"sessionId", kSession}, {"cwd", kCwd}, {"entrypoint", "cli"}, {"status", "busy"},
                                            {"name", "Fix the parser test"}, {"nameSource", "user"},
                                            {"updatedAt", QDateTime::currentMSecsSinceEpoch()}});
                h.claudeFolder.setLive(4343, h.claudeFolder.procStartOf(4343));
            }
            QVERIFY(h.load());
            QVERIFY(h.signIn());
            QVERIFY(QTest::qWaitFor([this] { return h.claudeSessions.loaded(); }, 5000));
            h.workspace.setSidebarMode("claude");
        }
        void openFromTheBar(const QString &id) {
            QTRY_VERIFY_WITH_TIMEOUT(laidOut(h, "claudeRow-" + id), 5000);
            h.click(h.find("claudeRow-" + id));
        }
        // The first turn is above the fold of a conversation that follows its end.
        void scrollToTop() {
            QQuickItem *list = h.find("turnList");
            QMetaObject::invokeMethod(list, "positionViewAtBeginning");
        }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void clickingASessionInTheLeftBarOpensItsTabWithTheClaudeMark() {
        Open o;
        o.openFromTheBar(kSession);
        QTRY_VERIFY(laidOut(o.h, "chatTab_0"));
        QCOMPARE(o.h.chat.activeKind(), QString("claude"));
        QVERIFY(o.h.shown("chatTabClaude_0"));
        QTRY_VERIFY(laidOut(o.h, "turnView"));
        QStringList texts;
        collectTexts(o.h.find("turnList"), &texts);
        QVERIFY2(texts.contains("Fix the failing test in the parser"), qPrintable(texts.join(" | ")));
        QVERIFY2(texts.contains("Fixed. The test passes now.\n\n- changed `b` to **3**\n- added a note file"),
                 qPrintable(texts.join(" | ")));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theTraceListsEveryToolAndAnEditOpensAsADiff() {
        Open o;
        o.openFromTheBar(kSession);
        QTRY_VERIFY(laidOut(o.h, "turnView"));
        o.scrollToTop();
        QTRY_VERIFY(laidOut(o.h, "claudeEntry-toolu_edit"));
        QQuickItem *edit = o.h.find("claudeEntry-toolu_edit");
        QCOMPARE(textOf(edit, "claudeEntryText"), QString("Edit · src/parser.ts"));
        QVERIFY(!testsupport::item(edit, "claudeDiffLine")); // closed until clicked
        o.h.click(testsupport::item(edit, "claudeEntryHead"));
        QTRY_VERIFY(testsupport::item(o.h.find("claudeEntry-toolu_edit"), "claudeDiffLine"));
        QStringList texts;
        collectTexts(o.h.find("claudeEntry-toolu_edit"), &texts);
        QVERIFY2(texts.contains("-  const b = 2;"), qPrintable(texts.join(" | ")));
        QVERIFY2(texts.contains("+  const b = 3;"), qPrintable(texts.join(" | ")));
        // Clicking it again closes it.
        o.h.click(testsupport::item(o.h.find("claudeEntry-toolu_edit"), "claudeEntryHead"));
        QTRY_VERIFY(!testsupport::item(o.h.find("claudeEntry-toolu_edit"), "claudeDiffLine"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aBashCallOpensToItsCommandAndOutput() {
        Open o;
        o.openFromTheBar(kSession);
        QTRY_VERIFY(laidOut(o.h, "turnView"));
        o.scrollToTop();
        QTRY_VERIFY(laidOut(o.h, "claudeEntry-toolu_bash"));
        o.h.click(testsupport::item(o.h.find("claudeEntry-toolu_bash"), "claudeEntryHead"));
        QTRY_VERIFY(testsupport::item(o.h.find("claudeEntry-toolu_bash"), "claudeSection-output"));
        QStringList texts;
        collectTexts(o.h.find("claudeEntry-toolu_bash"), &texts);
        QVERIFY2(texts.contains("pnpm test -- parser\necho done"), qPrintable(texts.join(" | ")));
        QVERIFY2(texts.contains("Tests: 2 passed, 2 total\ndone"), qPrintable(texts.join(" | ")));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void subagentsShowTheirStateTheForegroundOneDoneAndTheBackgroundOneRunning() {
        Open o;
        o.openFromTheBar(kSession);
        QTRY_VERIFY(laidOut(o.h, "turnView"));
        o.scrollToTop();
        QTRY_VERIFY(laidOut(o.h, "claudeEntry-toolu_agent"));
        QCOMPARE(textOf(o.h.find("claudeEntry-toolu_agent"), "claudeEntryState"), QString("Done"));
        QCOMPARE(textOf(o.h.find("claudeEntry-toolu_agent"), "claudeEntryText"),
                 QString("Subagent · general-purpose · Check the changelog"));
        // The background one: nothing says it ended until its file does.
        FakeClaudeFolder::addSubagentMeta(o.path, "bbbb0271cccc0271d",
                                          {{"toolUseId", "toolu_bg"}, {"requestShape", "background"}, {"finished", false}});
        QTRY_VERIFY(laidOut(o.h, "claudeEntry-toolu_bg"));
        QTRY_COMPARE(textOf(o.h.find("claudeEntry-toolu_bg"), "claudeEntryState"), QString("Running"));
        FakeClaudeFolder::addSubagentMeta(o.path, "bbbb0271cccc0271d",
                                          {{"toolUseId", "toolu_bg"}, {"requestShape", "background"}, {"finished", true}});
        QTRY_COMPARE(textOf(o.h.find("claudeEntry-toolu_bg"), "claudeEntryState"), QString("Done"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aSessionOpenInATerminalShowsTheStripAndAClosedOneDoesNot() {
        Open o(true);
        o.openFromTheBar(kSession);
        QTRY_VERIFY(laidOut(o.h, "claudeBanner"));
        QCOMPARE(textOf(o.h.find("claudeBanner"), "claudeBannerText"), QString("Open in Terminal · Working · followed live, read only"));
        o.h.workspace.openClaudeSession(kOther);
        QTRY_VERIFY(!o.h.shown("claudeBanner"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theComposerOfASessionOpenElsewhereExplainsWhyItCannotWrite() {
        Open o(true);
        o.openFromTheBar(kSession);
        QTRY_VERIFY(laidOut(o.h, "composerReadOnly"));
        QVERIFY(!o.h.shown("composerInput"));
        QVERIFY(!o.h.shown("composerSend"));
        QVERIFY(textOf(o.h.find("composer"), "composerReadOnly").startsWith("Read only."));
        // A chat task's tab brings the box back.
        o.h.workspace.requestNewTab();
        QTRY_VERIFY(laidOut(o.h, "composerInput"));
        QVERIFY(!o.h.shown("composerReadOnly"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theKeyboardIsNotInTheHiddenComposerOfAReadOnlySessionTab() {
        Open o(true);
        o.openFromTheBar(kSession);
        QTRY_VERIFY(laidOut(o.h, "composerReadOnly"));
        QQuickItem *focused = o.h.window()->activeFocusItem();
        QVERIFY(!focused || focused->objectName() != "composerInput");
        // Single keys still work (no text field has the keyboard) and nothing is typed anywhere.
        const bool folded = o.h.workspace.rightBarCollapsed();
        o.h.type("]");
        QCOMPARE(o.h.workspace.rightBarCollapsed(), !folded);
        o.h.type("hello");
        QCOMPARE(o.h.chat.draft(), QString());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void linesAppendedLaterShowInTheOpenTab() {
        Open o;
        o.openFromTheBar(kSession);
        QTRY_VERIFY(laidOut(o.h, "turnView"));
        const QByteArray line =
            "{\"type\":\"user\",\"uuid\":\"u-live\",\"message\":{\"role\":\"user\",\"content\":\"And one more\"}}\n"
            "{\"type\":\"assistant\",\"uuid\":\"a-live\",\"message\":{\"model\":\"claude-sonnet-5-5\",\"content\":[{\"type\":\"text\",\"text\":\"Here it is.\"}]}}\n";
        QVERIFY(FakeClaudeFolder::append(o.path, line));
        QTRY_VERIFY2([&] {
            QStringList texts;
            collectTexts(o.h.find("turnList"), &texts);
            return texts.contains("And one more") && texts.contains("Here it is.");
        }(), "the appended turn did not appear");
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void severalSessionTabsLiveWithChatTasksAndSwitchWithTheKeyboard() {
        Open o;
        o.h.workspace.openConversation("01CHAT", "A chat task");
        o.openFromTheBar(kSession);
        o.h.workspace.openClaudeSession(kOther);
        QTRY_VERIFY(laidOut(o.h, "chatTab_2"));
        QVERIFY(o.h.shown("chatTabClaude_1"));
        QVERIFY(o.h.shown("chatTabClaude_2"));
        QVERIFY(!o.h.shown("chatTabClaude_0")); // the chat task has none
        QCOMPARE(o.h.chat.activeIndex(), 2);
        o.h.key(Qt::Key_Tab, Qt::ControlModifier);
        QCOMPARE(o.h.chat.activeIndex(), 0);
        QCOMPARE(o.h.chat.activeKind(), QString("task"));
        o.h.key(Qt::Key_Tab, Qt::ControlModifier | Qt::ShiftModifier);
        QCOMPARE(o.h.chat.activeIndex(), 2);
        QCOMPARE(o.h.workspace.activeClaudeSessionId(), kOther);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theShortcutsOverlayListsTheTabKeys() {
        Open o;
        o.h.workspace.setShortcutsOpen(true);
        QTRY_VERIFY(o.h.shown("shortcut Ctrl + Tab"));
        QVERIFY(o.h.shown("shortcut Ctrl + Shift + Tab"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(ClaudeChatUiTests)
#include "claudechat_ui_tests.moc"
