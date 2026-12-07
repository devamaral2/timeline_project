#include <QAccessible>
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

// The `/` list and the model and effort chips of the Claude composer (ticket 275), in the window.
class ClaudeCommandsUiTests : public QObject {
    Q_OBJECT

    struct Open {
        Harness h;
        Open() {
            h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, QDateTime::currentDateTimeUtc().addSecs(-3 * 3600));
            h.claudeCode.setOnStart([](FakeClaudeProcess *p) { p->setControlReply("initialize", claudeInitializeReply()); });
            QVERIFY(h.load());
            QVERIFY(h.signIn());
            QVERIFY(QTest::qWaitFor([this] { return h.claudeSessions.loaded(); }, 5000));
            h.workspace.setSidebarMode("claude");
            QTRY_VERIFY_WITH_TIMEOUT(laidOut(h, "claudeRow-" + kSession), 5000);
            h.click(h.find("claudeRow-" + kSession));
            QTRY_VERIFY(!h.chat.activeLoading());
            QTRY_VERIFY(laidOut(h, "composerInput"));
            h.click(h.find("composerInput"));
        }
        FakeClaudeProcess *process() { return h.claudeCode.last(); }
        // Types into the box and waits for the session to announce its commands.
        void typeSlash(const QString &text = "/") {
            h.type(text);
            QTRY_VERIFY(laidOut(h, "slashPopover") || (process() && h.chat.claudeSlash().value("loading").toBool() == false));
        }
        bool has(const QString &label) { return laidOut(h, "slashOption_" + label); }
        // The labels of everything the list holds (the window draws only the rows in view).
        QStringList labels() {
            QStringList out;
            for (const QVariant &item : h.chat.claudeSlash().value("items").toList())
                out << item.toMap().value("label").toString();
            return out;
        }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void typingASlashStartsTheSessionAndListsWhatItAnnouncedWithDescriptionsAndHints() {
        Open o;
        QVERIFY(!o.h.shown("slashPopover"));
        o.h.type("/");
        QTRY_VERIFY(laidOut(o.h, "slashPopover"));
        QVERIFY(o.process());
        QVERIFY(o.process()->userTexts().isEmpty()); // nothing was sent
        QTRY_VERIFY(o.has("/greet"));
        QVERIFY(o.has("/tdd"));
        QVERIFY(o.labels().contains("/compact"));
        QVERIFY(o.labels().contains("@agent-Explore"));
        QVERIFY(!o.labels().contains("/doctor")); // terminal only
        QQuickItem *greet = o.h.find("slashOption_/greet");
        QCOMPARE(textOf(greet, "slashHint"), QString("<name>"));
        QCOMPARE(textOf(greet, "slashDescription"), QString("Greet someone by name (test command)"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void commandsThatOnlyWorkInTheTerminalAreNotListedAndNeverSent() {
        Open o;
        o.h.type("/doctor");
        QTRY_VERIFY(o.process() && o.h.chat.claudeModelInfo().value("announced").toBool());
        QTRY_VERIFY(!o.h.shown("slashPopover"));
        QVERIFY(o.labels().isEmpty());
        o.h.key(Qt::Key_Return);
        QVERIFY(o.h.shown("composerError"));
        QCOMPARE(textOf(o.h.find("composer"), "composerError"), QString("This command only works in the Claude Code terminal"));
        QVERIFY(o.process()->userTexts().isEmpty());
        QCOMPARE(o.h.chat.draft(), QString("/doctor"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theListFiltersWhileTyping() {
        Open o;
        o.h.type("/");
        QTRY_VERIFY(o.has("/greet"));
        o.h.type("gree"); // the name that starts with it comes first, then the descriptions that say it
        QTRY_VERIFY(o.labels().size() < 10 && !o.labels().contains("/context"));
        QCOMPARE(o.labels().first(), QString("/greet"));
        QTRY_VERIFY(o.has("/greet"));
        QVERIFY(!o.has("/context"));
        for (int i = 0; i < 4; ++i)
            o.h.key(Qt::Key_Backspace);
        QTRY_VERIFY(o.labels().contains("/tdd"));
        QTRY_VERIFY(o.has("/tdd"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void arrowsMoveTheHighlightAndEnterChoosesACommandThatTakesAnArgumentWhichThenGoesAsText() {
        Open o;
        o.h.type("/");
        QTRY_VERIFY(o.has("/greet"));
        QCOMPARE(o.h.chat.claudeSlash().value("index").toInt(), 0);
        o.h.key(Qt::Key_Down);
        QCOMPARE(o.h.chat.claudeSlash().value("index").toInt(), 1);
        o.h.key(Qt::Key_Up);
        o.h.key(Qt::Key_Up); // wraps to the last
        QCOMPARE(o.h.chat.claudeSlash().value("index").toInt(), o.h.chat.claudeSlash().value("items").toList().size() - 1);
        o.h.key(Qt::Key_Escape);
        QTRY_VERIFY(!o.h.shown("slashPopover"));
        QCOMPARE(o.h.chat.draft(), QString("/")); // Esc only closes the list
        o.h.key(Qt::Key_Backspace);
        o.h.type("/gre");
        QTRY_VERIFY(o.has("/greet"));
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.h.chat.draft(), QString("/greet "));
        QVERIFY(o.process()->userTexts().isEmpty()); // it waits for the argument
        QTRY_VERIFY(!o.h.shown("slashPopover"));
        o.h.type("Ana");
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.process()->userTexts(), QStringList({"/greet Ana"}));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aCommandWithoutArgumentsIsSentAtOnceAndTabOnlyCompletes() {
        Open o;
        o.h.type("/cont");
        QTRY_VERIFY(o.has("/context"));
        o.h.key(Qt::Key_Tab);
        QTRY_COMPARE(o.h.chat.draft(), QString("/context "));
        QVERIFY(o.process()->userTexts().isEmpty());
        o.h.key(Qt::Key_Backspace);
        QTRY_VERIFY(o.has("/context"));
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.process()->userTexts(), QStringList({"/context"}));
        QCOMPARE(o.h.chat.draft(), QString());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void clickingACommandChoosesIt() {
        Open o;
        o.h.type("/");
        QTRY_VERIFY(o.has("/greet"));
        o.h.click(o.h.find("slashOption_/greet"));
        QTRY_COMPARE(o.h.chat.draft(), QString("/greet "));
        QVERIFY(!o.h.shown("slashPopover"));
    }

    void anAgentIsMentionedByName() {
        Open o;
        o.h.type("/Expl");
        QTRY_VERIFY(o.has("@agent-Explore"));
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.h.chat.draft(), QString("@agent-Explore "));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void escWhileATurnRunsClosesTheListAndDoesNotStopTheTurn() {
        Open o;
        o.h.type("first");
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process() && o.process()->userTexts() == QStringList({"first"}));
        o.h.type("/gr");
        QTRY_VERIFY(laidOut(o.h, "slashPopover"));
        o.h.key(Qt::Key_Escape);
        QTRY_VERIFY(!o.h.shown("slashPopover"));
        QCOMPARE(o.process()->requests("interrupt").size(), 0);
        o.h.key(Qt::Key_Escape); // now it is the turn's
        QCOMPARE(o.process()->requests("interrupt").size(), 1);
    }

    void aSlashInsideTheTextOpensNothing() {
        Open o;
        o.h.type("see src/app and /tmp");
        QTest::qWait(50);
        QVERIFY(!o.h.shown("slashPopover"));
        QVERIFY(!o.process()); // and no session was started for it
    }

    void theModelChipListsTheSessionsModelsAndPickingOneChangesTheSession() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "composerClaudeModel"));
        QCOMPARE(textOf(o.h.find("composerClaudeModel"), "composerClaudeModelText"), QString("Model"));
        o.h.click(o.h.find("composerClaudeModel"));
        QTRY_VERIFY(laidOut(o.h, "claudeModelMenu"));
        QTRY_VERIFY(laidOut(o.h, "claudeModelOption_haiku"));
        QVERIFY(laidOut(o.h, "claudeModelOption_sonnet"));
        QVERIFY(!o.h.shown("claudeModelLoading"));
        o.h.click(o.h.find("claudeModelOption_haiku"));
        QTRY_VERIFY(!o.h.shown("claudeModelMenu"));
        QTRY_COMPARE(o.process()->requests("set_model").size(), 1);
        QTRY_COMPARE(textOf(o.h.find("composerClaudeModel"), "composerClaudeModelText"), QString("Haiku 5.5"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theEffortChipOpensTheLevelsTheModelSupportsAndPickingOneChangesTheSession() {
        Open o;
        QVERIFY(!o.h.shown("composerClaudeEffort")); // the models are not known yet
        o.h.click(o.h.find("composerClaudeModel"));
        QTRY_VERIFY(laidOut(o.h, "composerClaudeEffort"));
        QCOMPARE(textOf(o.h.find("composerClaudeEffort"), "composerClaudeEffortText"), QString("Effort"));
        QTRY_VERIFY(laidOut(o.h, "claudeModelMenu"));
        QTest::qWait(100); // a list opened a moment ago is drawn once before a click reaches its buttons
        o.h.click(o.h.find("composerClaudeEffort"));
        // A list, not a cycle: the effort menu replaces the model menu and nothing was changed yet.
        QTRY_VERIFY(laidOut(o.h, "claudeEffortMenu"));
        QVERIFY(!o.h.shown("claudeModelMenu"));
        QTRY_VERIFY(laidOut(o.h, "claudeEffortOption_low"));
        QVERIFY(laidOut(o.h, "claudeEffortOption_medium"));
        QVERIFY(laidOut(o.h, "claudeEffortOption_high"));
        QCOMPARE(o.process()->requests("apply_flag_settings").size(), 0);
        QCOMPARE(textOf(o.h.find("composerClaudeEffort"), "composerClaudeEffortText"), QString("Effort"));
        QTest::qWait(100); // a list opened a moment ago is drawn once before a click reaches its buttons
        o.h.click(o.h.find("claudeEffortOption_medium"));
        QTRY_VERIFY(!o.h.shown("claudeEffortMenu"));
        QTRY_COMPARE(textOf(o.h.find("composerClaudeEffort"), "composerClaudeEffortText"), QString("Effort: medium"));
        QTRY_COMPARE(o.process()->requests("apply_flag_settings").size(), 1);
        // Opened again, it marks the level in use and a click on the chip closes it.
        o.h.click(o.h.find("composerClaudeEffort"));
        QTRY_VERIFY(laidOut(o.h, "claudeEffortMenu"));
        o.h.click(o.h.find("composerClaudeEffort"));
        QTRY_VERIFY(!o.h.shown("claudeEffortMenu"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void chooseingModelFromTheListOpensTheModelMenu() {
        Open o;
        o.h.type("/mod");
        QTRY_VERIFY(o.has("/model"));
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(laidOut(o.h, "claudeModelMenu"));
        QCOMPARE(o.h.chat.draft(), QString());
        QVERIFY(o.process()->userTexts().isEmpty());
    }

    void aModelTheSessionRefusesToApplyRestartsItAndTheTabKeepsItsTurns() {
        Open o;
        o.h.type("first");
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process() && o.process()->userTexts() == QStringList({"first"}));
        const int turns = o.h.chat.activeTurns().size();
        FakeClaudeProcess *old = o.process();
        old->setControlError("set_model", "unsupported_request", "no");
        old->emitLine({{"type", "result"}, {"subtype", "success"}, {"is_error", false}, {"session_id", kSession}, {"total_cost_usd", 0}});
        QTRY_VERIFY(!o.h.chat.activeClaude().value("running").toBool());
        o.h.click(o.h.find("composerClaudeModel"));
        QTRY_VERIFY(laidOut(o.h, "claudeModelOption_haiku"));
        o.h.click(o.h.find("claudeModelOption_haiku"));
        QTRY_VERIFY(old->inputClosed());
        old->finish(0);
        QTRY_COMPARE(o.h.claudeCode.processes().size(), 2);
        QCOMPARE(o.process()->options().model, QString("haiku"));
        QCOMPARE(o.process()->options().resumeId, kSession);
        QCOMPARE(o.h.chat.activeTurns().size(), turns);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
    void theModelAndEffortListsAreChosenFromTheKeyboard() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "composerClaudeModel"));
        QVERIFY(focusOn(o.h.find("composerClaudeModel")));
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(laidOut(o.h, "claudeModelOption_haiku"));
        // The list takes the keyboard when it opens, on the model in use or the first row.
        QTRY_VERIFY(o.h.find("claudeModelOption_haiku")->hasActiveFocus() || o.h.find("claudeModelOption_sonnet")->hasActiveFocus()
                    || o.h.find("claudeModelOption_default")->hasActiveFocus());
        QQuickItem *sonnet = o.h.find("claudeModelOption_sonnet");
        QQuickItem *haiku = o.h.find("claudeModelOption_haiku");
        QVERIFY(focusOn(sonnet));
        QVERIFY(ringShown(sonnet));
        o.h.key(Qt::Key_Down);
        QTRY_VERIFY(haiku->hasActiveFocus());
        o.h.key(Qt::Key_Up);
        QTRY_VERIFY(sonnet->hasActiveFocus());
        o.h.key(Qt::Key_Down);
        QTRY_VERIFY(haiku->hasActiveFocus());
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.process()->requests("set_model").size(), 1);
        QCOMPARE(o.process()->requests("set_model").first().value("model").toString(), QString("haiku"));
        QTRY_VERIFY(!o.h.shown("claudeModelMenu"));
        // The effort list the same way, with Space.
        QTRY_VERIFY(laidOut(o.h, "composerClaudeEffort"));
        QVERIFY(focusOn(o.h.find("composerClaudeEffort")));
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(laidOut(o.h, "claudeEffortOption_medium"));
        QVERIFY(focusOn(o.h.find("claudeEffortOption_medium")));
        o.h.key(Qt::Key_Space);
        QTRY_COMPARE(o.process()->requests("apply_flag_settings").size(), 1);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    // Twenty models: far more rows than the menu shows at once.
    static void announceManyModels(FakeClaudeProcess *p) {
        QJsonObject reply = claudeInitializeReply();
        QJsonArray models;
        for (int i = 0; i < 20; ++i)
            models << QJsonObject{{"value", QString("model-%1").arg(i)}, {"displayName", QString("Model %1").arg(i)},
                                  {"description", "d"}, {"supportsEffort", false}};
        reply.insert("models", models);
        p->setControlReply("initialize", reply);
    }

    void aLongModelListCanBeWalkedToItsLastRowFromTheKeyboard() {
        Open o;
        o.h.claudeCode.setOnStart(&announceManyModels);
        QTRY_VERIFY(laidOut(o.h, "composerClaudeModel"));
        QVERIFY(focusOn(o.h.find("composerClaudeModel")));
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(laidOut(o.h, "claudeModelOption_model-0"));
        QTRY_VERIFY(o.h.find("claudeModelOption_model-0")->hasActiveFocus());
        for (int i = 0; i < 19; ++i) {
            o.h.key(Qt::Key_Down);
            QTest::qWait(5);
        }
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.process()->requests("set_model").size(), 1);
        QCOMPARE(o.process()->requests("set_model").first().value("model").toString(), QString("model-19"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void typingInTheComposerWhileAMenuIsOpenKeepsTheKeyboardThere() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "composerClaudeModel"));
        o.h.click(o.h.find("composerClaudeModel"));
        QTRY_VERIFY(laidOut(o.h, "claudeModelMenu"));
        QTRY_VERIFY(laidOut(o.h, "claudeModelOption_sonnet"));
        QTest::qWait(100);
        QVERIFY(focusOn(o.h.find("composerInput"))); // the user goes back to the box while the menu stays open
        o.h.type("hello there");
        QTest::qWait(100);
        QVERIFY(o.h.find("composerInput")->hasActiveFocus());
        QCOMPARE(o.h.chat.draft(), QString("hello there"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aRefreshOfTheEffortListKeepsTheKeyboardOnTheRowItWasOn() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "composerClaudeModel"));
        o.h.click(o.h.find("composerClaudeModel"));
        QTRY_VERIFY(laidOut(o.h, "composerClaudeEffort"));
        QVERIFY(focusOn(o.h.find("composerClaudeEffort")));
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(laidOut(o.h, "claudeEffortOption_medium"));
        QTRY_VERIFY(o.h.find("claudeEffortOption_low")->hasActiveFocus());
        o.h.key(Qt::Key_Down);
        QTRY_VERIFY(o.h.find("claudeEffortOption_medium")->hasActiveFocus());
        // The session reports a change while the keyboard is in the list: the rows are made again.
        QSignalSpy refreshed(o.h.find("claudeEffortMenu"), SIGNAL(choicesChanged()));
        o.h.chat.chooseClaudeEffort("high");
        QTRY_VERIFY(refreshed.count() >= 1);
        QTest::qWait(100);
        QVERIFY(o.h.find("claudeEffortOption_medium")->hasActiveFocus()); // not the first row, not nowhere
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.process()->requests("apply_flag_settings").size(), 2);
        QCOMPARE(o.process()->requests("apply_flag_settings").last().value("settings").toObject().value("effortLevel").toString(),
                 QString("medium"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aScreenReaderCanPressARowOfTheModelList() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "composerClaudeModel"));
        o.h.click(o.h.find("composerClaudeModel"));
        QTRY_VERIFY(laidOut(o.h, "claudeModelOption_haiku"));
        QAccessibleInterface *row = QAccessible::queryAccessibleInterface(o.h.find("claudeModelOption_haiku"));
        QVERIFY(row);
        QCOMPARE(row->role(), QAccessible::Button);
        QAccessibleActionInterface *actions = row->actionInterface();
        QVERIFY(actions);
        QVERIFY(actions->actionNames().contains(QAccessibleActionInterface::pressAction()));
        actions->doAction(QAccessibleActionInterface::pressAction());
        QTRY_COMPARE(o.process()->requests("set_model").size(), 1);
        QCOMPARE(o.process()->requests("set_model").first().value("model").toString(), QString("haiku"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(ClaudeCommandsUiTests)
#include "claudecommands_ui_tests.moc"
