#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "drawers.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

TaskItem task(const QString &id, const QString &name, const QString &status, const QString &situation = {},
              const QString &project = "timeline_project", const QString &kind = "chat") {
    TaskItem item;
    item.id = id;
    item.actor = "agent";
    item.kind = kind;
    item.status = status;
    item.name = name;
    item.situation = situation;
    item.projectId = "P-" + project;
    item.projectName = project;
    item.personal = project == "diario";
    return item;
}

QList<TaskItem> sample() {
    TaskItem hermes = task("H", "Ask Hermes about the router", "completed", "to_review", "omarchy-notes");
    hermes.hermes = true;
    TaskItem model = task("M", "Compare Qt styles", "completed", "bookmarked", "omarchy-notes");
    model.modelProvider = "anthropic";
    return {task("A", "Plan the database move", "completed", "to_review"),
            hermes,
            model,
            task("C", "Morning summary", "completed", "reviewed", "diario"),
            task("D", "Old release notes", "completed", "reviewed"),
            task("R1", "Draft the spec", "running"),
            task("R2", "Deploy the preview", "queued", {}, "timeline_project", "deploy"),
            task("R3", "Review the diff", "preparing", {}, "diario")};
}

// Each status of the agent with the word its card shows.
QList<std::pair<QString, QString>> statusWords() {
    return {{"preparing", "Preparing"},
            {"queued", "Queued"},
            {"starting", "Starting"},
            {"running", "Running"},
            {"waiting", "Waiting for you"},
            {"awaiting_transcription", "Awaiting transcription"},
            {"completed", "Completed"},
            {"interrupted", "Interrupted"},
            {"failed", "Failed"},
            {"cancelled", "Cancelled"},
            {"rolled_back", "Rolled back"}};
}

// On screen and given its place by the layout (which happens a frame after an
// item appears: clicking before that hits the corner of the window).
bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

// Every text drawn inside an item.
void collectTexts(QQuickItem *item, QStringList *texts) {
    if (!item)
        return;
    if (!item->isVisible())
        return;
    if (qstrcmp(item->metaObject()->className(), "QQuickText") == 0)
        *texts << item->property("text").toString();
    for (QQuickItem *child : item->childItems())
        collectTexts(child, texts);
}

} // namespace

// The left bar's Tasks mode and the execution drawer, in the real window on the
// fake server.
class TaskListUiTests : public QObject {
    Q_OBJECT

    // A window signed in on `tasks`, the list loaded.
    struct Open {
        Harness h;
        explicit Open(const QList<TaskItem> &tasks) {
            h.api.setTasks(tasks);
            QVERIFY(h.load());
            QVERIFY(h.signIn());
            QTRY_VERIFY(h.tasks.loaded());
        }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void activeTasksSitOnTopWithNoFilterPillsAndNoTimes() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "taskRow-A"));
        QVERIFY(o.h.shown("taskRow-H"));
        QVERIFY(!o.h.find("taskRow-M") || !o.h.shown("taskRow-M")); // Later is closed
        // The whole list says nothing about time and has no filter strip.
        QStringList texts;
        collectTexts(o.h.find("tasksView"), &texts);
        const QString all = texts.join('|');
        QVERIFY2(!all.contains(QRegularExpression("\\b(ago|now|agora|há)\\b", QRegularExpression::CaseInsensitiveOption)),
                 qPrintable(all));
        for (const char *pill : {"All", "In progress", "To review", "Todas", "Em curso", "Revisar"})
            QVERIFY2(!texts.contains(pill), pill);
        QVERIFY(!all.contains(QRegularExpression("\\b\\d+\\s?(s|m|min|h)\\b")));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aCardShowsTheGlyphTheTitleTheRouteAndTheProject() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "taskRow-A"));
        QStringList plain, hermes;
        collectTexts(o.h.find("taskRow-A"), &plain);
        collectTexts(o.h.find("taskRow-H"), &hermes);
        // Exactly the title, the status, the route and the project: nothing else, in particular no time.
        plain.sort();
        hermes.sort();
        QCOMPARE(plain, QStringList({"Assistant", "Completed", "Plan the database move", "timeline_project"}));
        QCOMPARE(hermes, QStringList({"Ask Hermes about the router", "Completed", "Hermes", "omarchy-notes"}));
        QVERIFY(testsupport::item(o.h.find("taskRow-A"), "taskGlyph"));
        QVERIFY(testsupport::item(o.h.find("taskRow-A"), "taskProject"));
    }

    void aProviderChatNamesItsProvider() {
        Open o(sample());
        o.h.workspace.setDrawerLaterOpen(true);
        QTRY_VERIFY(laidOut(o.h, "taskRow-M"));
        QStringList texts;
        collectTexts(o.h.find("taskRow-M"), &texts);
        QVERIFY(texts.contains("Claude"));
    }

    void theLaterAndFinishedDrawersOpenAndCloseByClickAndShowTheirCount() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "drawerLaterHeader"));
        QCOMPARE(o.h.find("drawerLaterCount")->property("text").toString(), QString("1"));
        QCOMPARE(o.h.find("drawerDoneCount")->property("text").toString(), QString("2"));
        QVERIFY(!o.h.find("taskRow-C"));
        o.h.click(o.h.find("drawerDoneHeader"));
        QTRY_VERIFY(laidOut(o.h, "taskRow-C"));
        QVERIFY(o.h.shown("taskRow-D"));
        QVERIFY(o.h.workspace.drawerDoneOpen());
        QVERIFY(!o.h.find("taskRow-M")); // the other drawer is untouched
        o.h.click(o.h.find("drawerDoneHeader"));
        QTRY_VERIFY(!o.h.find("taskRow-C"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aSearchFiltersTheListAndOpensTheDrawersThatMatch() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "taskRow-A"));
        o.h.click(o.h.find("sidebarSearchButton"));
        QTRY_VERIFY(laidOut(o.h, "sidebarSearch"));
        o.h.click(o.h.find("sidebarSearch"));
        o.h.type("qt");
        QTRY_COMPARE(o.h.workspace.sidebarSearch(), QString("qt"));
        QTRY_VERIFY(laidOut(o.h, "taskRow-M")); // inside Later, which opened itself
        QVERIFY(!o.h.find("taskRow-A"));
        QVERIFY(!o.h.find("taskRow-H"));
        QVERIFY(!o.h.shown("drawerDoneHeader"));
        QVERIFY(!o.h.workspace.drawerLaterOpen()); // the user's own choice is untouched
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aSearchByProjectNameOpensFinished() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "taskRow-A"));
        o.h.workspace.setSidebarSearchOpen(true);
        o.h.workspace.setSidebarSearch("diario");
        QTRY_VERIFY(laidOut(o.h, "taskRow-C"));
        QVERIFY(!o.h.find("taskRow-D"));
        QVERIFY(!o.h.find("taskRow-A"));
    }

    void closingTheSearchBringsBackTheListAndTheUsersDrawerChoice() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "taskRow-A"));
        o.h.workspace.setSidebarSearchOpen(true);
        o.h.workspace.setSidebarSearch("summary");
        QTRY_VERIFY(laidOut(o.h, "taskRow-C"));
        o.h.key(Qt::Key_Escape); // closes the search and clears the filter
        QTRY_VERIFY(laidOut(o.h, "taskRow-A"));
        QTRY_VERIFY(!o.h.find("taskRow-C"));
        QVERIFY(!o.h.workspace.drawerDoneOpen());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aSearchWithNoMatchSaysSo() {
        Open o(sample());
        o.h.workspace.setSidebarSearchOpen(true);
        o.h.workspace.setSidebarSearch("zzzz");
        QTRY_VERIFY(laidOut(o.h, "tasksStatus"));
        QCOMPARE(o.h.find("tasksStatus")->property("text").toString(), QString("No tasks found"));
        QVERIFY(o.h.shown("executionDrawer")); // the running work is not part of the search
    }

    void noTasksSaysSo() {
        Open o({});
        QTRY_VERIFY(laidOut(o.h, "tasksStatus"));
        QCOMPARE(o.h.find("tasksStatus")->property("text").toString(), QString("No chat tasks yet"));
        QVERIFY(!o.h.shown("executionDrawer"));
    }

    void theExecutionDrawerIsOneLineWithPlusNAndExpandsToEveryRun() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "executionDrawer"));
        QCOMPARE(o.h.find("executionCount")->property("text").toString(), QString("3"));
        // The newest start first; none of them started here, so the id decides.
        QVERIFY(o.h.shown("executionRow-R3"));
        QVERIFY(!o.h.find("executionRow-R2"));
        QCOMPARE(o.h.find("executionMore")->property("text").toString(), QString("+2"));
        QVERIFY(!o.h.find("taskRow-R1")); // never in the list
        o.h.click(o.h.find("executionToggle"));
        QTRY_VERIFY(laidOut(o.h, "executionRow-R1"));
        QVERIFY(o.h.shown("executionRow-R2"));
        QVERIFY(o.h.shown("executionRow-R3"));
        QVERIFY(o.h.workspace.execDrawerExpanded());
        QVERIFY(!o.h.shown("executionMore"));
        o.h.click(o.h.find("executionToggle"));
        QTRY_VERIFY(!o.h.find("executionRow-R1"));
        QVERIFY(o.h.shown("executionMore"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theExecutionDrawerIsPinnedInEveryModeAndGoneWhenNothingRuns() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "executionDrawer"));
        for (const char *mode : {"agenda", "artifacts", "tasks"}) {
            o.h.workspace.setSidebarMode(mode);
            QVERIFY2(o.h.shown("executionDrawer"), mode);
        }
        o.h.api.setTasks({task("A", "Plan the database move", "completed", "to_review")});
        o.h.workspace.notifyTasksChanged();
        QTRY_VERIFY(!o.h.shown("executionDrawer"));
        QVERIFY(o.h.shown("taskRow-A"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theExecutionDrawerSitsAtTheBottomOfTheBarAboveTheFooter() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "executionDrawer"));
        QQuickItem *drawer = o.h.find("executionDrawer");
        QQuickItem *footer = o.h.find("sidebarFooter");
        QQuickItem *list = o.h.find("sidebarList");
        const qreal drawerTop = drawer->mapToScene(QPointF(0, 0)).y();
        QVERIFY(drawerTop >= list->mapToScene(QPointF(0, list->height())).y() - 1);
        QVERIFY(drawerTop + drawer->height() <= footer->mapToScene(QPointF(0, 0)).y() + 1);
    }

    void clickingAChatCardOrAChatRunOpensItsConversation() {
        Open o(sample());
        QSignalSpy spy(&o.h.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(laidOut(o.h, "taskRow-A"));
        o.h.click(o.h.find("taskRow-A"));
        QTRY_COMPARE(spy.count(), 1);
        QCOMPARE(spy.last().at(0).toString(), QString("A"));
        QCOMPARE(spy.last().at(1).toString(), QString("Plan the database move"));
        o.h.click(o.h.find("executionRow-R3"));
        QTRY_COMPARE(spy.count(), 2);
        QCOMPARE(spy.last().at(0).toString(), QString("R3"));
    }

    void aRunThatIsNotAChatOnlyShowsItsTitle() {
        Open o({task("R2", "Deploy the preview", "queued", {}, "timeline_project", "deploy")});
        QSignalSpy spy(&o.h.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(laidOut(o.h, "executionRow-R2"));
        o.h.click(o.h.find("executionRow-R2"));
        QTest::qWait(50);
        QCOMPARE(spy.count(), 0);
    }

    // ---- the status on every card (ticket 283) ----

    void everyStatusHasAGlyphAndAWordOnItsCardInTheExecutionDrawer() {
        QList<TaskItem> tasks;
        for (const auto &[status, word] : statusWords())
            if (Drawers::isInProgressAgentStatus(status))
                tasks << task("x-" + status, "Run " + status, status);
        Open o(tasks);
        o.h.workspace.setExecDrawerExpanded(true);
        for (const auto &[status, word] : statusWords()) {
            if (!Drawers::isInProgressAgentStatus(status))
                continue;
            const QString row = "executionRow-x-" + status;
            QTRY_VERIFY2(laidOut(o.h, row), qPrintable(status));
            QQuickItem *glyph = testsupport::item(o.h.find(row), "executionGlyph");
            QVERIFY2(glyph, qPrintable(status));
            QCOMPARE(glyph->property("kind").toString(), status);
            QCOMPARE(testsupport::item(o.h.find(row), "executionStatus")->property("text").toString(), word);
        }
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void everyStatusHasAGlyphAndAWordOnItsCardInTheList() {
        QList<TaskItem> tasks;
        tasks << task("x-waiting", "Needs you", "waiting");
        for (const char *status : {"interrupted", "failed", "cancelled", "rolled_back"})
            tasks << task(QString("x-") + status, QString("Ended ") + status, status, "reviewed");
        tasks << task("x-completed", "Done well", "completed", "reviewed");
        Open o(tasks);
        o.h.workspace.setDrawerDoneOpen(true);
        for (const auto &[status, word] : statusWords()) {
            if (Drawers::isInProgressAgentStatus(status))
                continue;
            const QString row = "taskRow-x-" + status;
            QTRY_VERIFY2(laidOut(o.h, row), qPrintable(status));
            QQuickItem *glyph = testsupport::item(o.h.find(row), "taskGlyph");
            QVERIFY2(glyph, qPrintable(status));
            // Completed shows the glyph of its Situation; every other status its own.
            QCOMPARE(glyph->property("kind").toString(), status == "completed" ? QString("reviewed") : status);
            QCOMPARE(testsupport::item(o.h.find(row), "taskStatus")->property("text").toString(), word);
        }
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theOtherAgentTasksSitInTheirDrawersAndStepsNeverShow() {
        TaskItem cron = task("cron1", "Nightly backup", "running", {}, "casa", "cron");
        Open o({cron, task("dep", "Ship it", "completed", {}, "timeline_project", "deploy"),
                task("page", "Saved page", "completed", {}, "diario", "save_content"),
                task("video", "Saved video", "awaiting_transcription", {}, "diario", "save_content_with_transcription"),
                task("ask", "Ask the agent", "waiting", {}, "timeline_project", "request"),
                task("stp", "A step", "completed", {}, "timeline_project", "step"), task("A", "Plan it", "completed", "to_review")});
        QTRY_VERIFY(laidOut(o.h, "drawerContinuousHeader"));
        QCOMPARE(o.h.find("drawerContinuousCount")->property("text").toString(), QString("1"));
        QVERIFY(o.h.shown("taskRow-cron1")); // starts open
        QVERIFY(o.h.shown("taskRow-ask")); // waiting: Now
        QVERIFY(o.h.shown("taskRow-A"));
        QVERIFY(!o.h.find("taskRow-dep")); // Finished is closed
        o.h.click(o.h.find("drawerDoneHeader"));
        QTRY_VERIFY(laidOut(o.h, "taskRow-dep"));
        QVERIFY(o.h.shown("taskRow-page"));
        QCOMPARE(o.h.find("drawerDoneCount")->property("text").toString(), QString("2"));
        QVERIFY(!o.h.find("taskRow-stp") && !o.h.find("executionRow-stp"));
        QVERIFY(o.h.shown("executionRow-video")); // the transcription waits in the execution drawer only
        QVERIFY(!o.h.find("taskRow-video"));
        o.h.click(o.h.find("drawerContinuousHeader")); // the header closes it
        QTRY_VERIFY(!o.h.find("taskRow-cron1"));
        QVERIFY(!o.h.workspace.drawerContinuousOpen());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aTaskThatIsNotAChatShowsItsKindAndOpensNoTab() {
        Open o({task("cron1", "Nightly backup", "running", {}, "casa", "cron"),
                task("dep", "Ship it", "completed", {}, "timeline_project", "deploy")});
        o.h.workspace.setDrawerDoneOpen(true);
        QSignalSpy spy(&o.h.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(laidOut(o.h, "taskRow-cron1"));
        QTRY_VERIFY(laidOut(o.h, "taskRow-dep"));
        QCOMPARE(testsupport::item(o.h.find("taskRow-cron1"), "taskRouteLabel")->property("text").toString(), QString("cron"));
        QCOMPARE(testsupport::item(o.h.find("taskRow-dep"), "taskRouteLabel")->property("text").toString(), QString("deploy"));
        QStringList texts;
        collectTexts(o.h.find("taskRow-cron1"), &texts);
        QVERIFY(texts.contains("casa"));
        QVERIFY(texts.contains("Running"));
        o.h.click(o.h.find("taskRow-cron1"));
        o.h.click(o.h.find("taskRow-dep"));
        QTest::qWait(50);
        QCOMPARE(spy.count(), 0);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theSearchFindsTheOtherAgentTasksByTitleAndProject() {
        Open o({task("cron1", "Nightly backup", "running", {}, "casa", "cron"),
                task("dep", "Ship it", "completed", {}, "omarchy-notes", "deploy"), task("A", "Plan it", "completed", "to_review")});
        QTRY_VERIFY(laidOut(o.h, "taskRow-A"));
        o.h.workspace.setDrawerContinuousOpen(false);
        o.h.workspace.setSidebarSearchOpen(true);
        o.h.workspace.setSidebarSearch("backup");
        QTRY_VERIFY(laidOut(o.h, "taskRow-cron1")); // the drawer opened itself
        QVERIFY(!o.h.find("taskRow-A") && !o.h.find("taskRow-dep"));
        o.h.workspace.setSidebarSearch("omarchy");
        QTRY_VERIFY(laidOut(o.h, "taskRow-dep"));
        QVERIFY(!o.h.find("taskRow-cron1"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aTurnThatFinishesMovesTheRunToTheList() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "executionRow-R3"));
        QList<TaskItem> after = sample();
        after[5].status = "completed";
        after[5].situation = "to_review";
        o.h.api.setTasks(after);
        o.h.workspace.notifyTasksChanged();
        QTRY_VERIFY(laidOut(o.h, "taskRow-R1"));
        QCOMPARE(o.h.find("executionCount")->property("text").toString(), QString("2"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(TaskListUiTests)
#include "tasklist_ui_tests.moc"
