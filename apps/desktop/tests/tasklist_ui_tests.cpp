#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

namespace {

TaskItem task(const QString &id, const QString &name, const QString &startedAt = {}, const QString &status = "todo") {
    TaskItem item;
    item.id = id;
    item.kind = "common";
    item.status = status;
    item.name = name;
    item.projectId = "P1";
    item.projectName = "casa";
    item.priority = "medium";
    item.startedAt = startedAt;
    return item;
}

TaskItem repeats(const QString &id, const QString &frequency, int interval = 1) {
    TaskItem item = task(id, "Series " + id, "2026-12-25T21:30:00.000Z");
    item.recurrence.id = "S-" + id;
    item.recurrence.occurrenceOn = "2026-12-25";
    item.recurrence.frequency = frequency;
    item.recurrence.interval = interval;
    item.recurrence.byWeekday = 0b0101010;
    item.recurrence.byMonthDay = 5;
    item.recurrence.byMonth = 3;
    item.recurrence.timeOfDay = "18:30";
    return item;
}

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

// The text of a named label of a card; empty when it is not drawn.
QString textIn(const Harness &h, const QString &row, const QString &name) {
    QQuickItem *item = testsupport::item(h.find(row), name);
    return item && item->isVisible() ? item->property("text").toString() : QString();
}

// The window signed in, in the Tasks mode, on 25 December 2026, 12:00 in Sao Paulo.
struct Open {
    Harness h;
    explicit Open(const QList<TaskItem> &tasks) {
        h.tasks.setClock([] { return QDateTime::fromString("2026-12-25T15:00:00.000Z", Qt::ISODateWithMs); });
        h.api.setTrackedTasks(tasks);
        h.workspace.setSidebarMode("tasks");
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_VERIFY(h.tasks.loaded());
    }
};

} // namespace

// The left bar's Tasks mode, in the real window on the fake server.
class TaskListUiTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void aCardShowsTheNameTheKindTheProjectTheDateTheTagsAndThePriority() {
        TaskItem rent = task("rent", "Pay the rent", "2026-12-23T15:00:00.000Z");
        rent.tags = {"bills"};
        rent.priority = "urgent";
        Open o({rent});
        QTRY_VERIFY(laidOut(o.h, "taskRow-rent"));
        QCOMPARE(textIn(o.h, "taskRow-rent", "taskTitle"), QString("Pay the rent"));
        QCOMPARE(textIn(o.h, "taskRow-rent", "taskKind"), QString("Standard"));
        QCOMPARE(testsupport::item(o.h.find("taskRow-rent"), "taskProject")->property("projectName").toString(), QString("casa"));
        QCOMPARE(textIn(o.h, "taskRow-rent", "taskDistance"), QString("2 days late"));
        QCOMPARE(testsupport::item(o.h.find("taskRow-rent"), "taskDistance")->property("color").value<QColor>(),
                 o.h.theme.property("destructive").value<QColor>());
        QCOMPARE(textIn(o.h, "taskRow-rent", "taskDate"), QString("12/23, 12:00"));
        QCOMPARE(testsupport::item(o.h.find("taskRow-rent"), "taskPriority")->property("lit").toInt(), 4);
        QVERIFY(!testsupport::item(o.h.find("taskRow-rent"), "statusGlyph")); // no status and nothing to change it with
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theDateSaysHowFarTheDayIs() {
        TaskItem trip = task("trip", "Plan the trip");
        trip.longRunning = true;
        trip.estimatedFinishAt = "2026-12-26T03:00:00.000Z"; // 26 December, with no hour
        Open o({task("today", "Review", "2026-12-25T19:00:00.000Z"), task("soon", "Groceries", "2026-12-27T03:00:00.000Z"),
                trip, task("none", "Read")});
        QTRY_VERIFY(laidOut(o.h, "taskRow-none"));
        QCOMPARE(textIn(o.h, "taskRow-today", "taskDistance"), QString("today"));
        QCOMPARE(textIn(o.h, "taskRow-today", "taskDate"), QString("16:00"));
        QCOMPARE(textIn(o.h, "taskRow-soon", "taskDistance"), QString("in 2 days"));
        QCOMPARE(textIn(o.h, "taskRow-soon", "taskDate"), QString("12/27"));
        QCOMPARE(textIn(o.h, "taskRow-trip", "taskDistance"), QString("due in 1 day"));
        QCOMPARE(textIn(o.h, "taskRow-none", "taskDistance"), QString());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aSeriesShowsItsRuleInPlaceOfTheDate() {
        Open o({repeats("d", "daily"), repeats("w", "weekly"), repeats("w2", "weekly", 2), repeats("m", "monthly"),
                repeats("y", "yearly")});
        QTRY_VERIFY(laidOut(o.h, "taskRow-y"));
        QCOMPARE(textIn(o.h, "taskRow-d", "taskRule"), QString("Every day, 18:30"));
        QCOMPARE(textIn(o.h, "taskRow-w", "taskRule"), QString("Mon, Wed and Fri, 18:30"));
        QCOMPARE(textIn(o.h, "taskRow-w2", "taskRule"), QString("Every 2 weeks, Mon, Wed and Fri, 18:30"));
        QCOMPARE(textIn(o.h, "taskRow-m", "taskRule"), QString("Every month on day 5, 18:30"));
        QCOMPARE(textIn(o.h, "taskRow-y", "taskRule"), QString("Every year on 03/05, 18:30"));
        QCOMPARE(textIn(o.h, "taskRow-d", "taskDistance"), QString());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theSubtasksAreCountedAndFoldByClickAndByKeyboard() {
        TaskItem done = task("hotel", "Book the hotel", {}, "done"), car = task("car", "Rent the car", "2026-12-24T15:00:00.000Z");
        done.parentTaskId = car.parentTaskId = "trip";
        Open o({task("trip", "Plan the trip"), done, car});
        QTRY_VERIFY(laidOut(o.h, "subtask-car"));
        QVERIFY(!o.h.find("taskRow-car")); // under its task only
        QCOMPARE(textIn(o.h, "taskRow-trip", "taskProgress"), QString("1 of 2 done"));
        QCOMPARE(textIn(o.h, "subtask-car", "taskDistance"), QString("1 day late"));
        o.h.click(o.h.find("taskSubtasks-trip"));
        QTRY_VERIFY(!o.h.find("subtask-car"));
        o.h.find("taskSubtasks-trip")->forceActiveFocus();
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(laidOut(o.h, "subtask-car"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theClosedOnesWaitInTheirDrawers() {
        Open o({task("a", "Open one"), task("r", "Learn to bake", {}, "reserved"), task("d", "Groceries", {}, "done"),
                task("c", "Call the provider", {}, "cancel")});
        QTRY_VERIFY(laidOut(o.h, "drawerTasksCancelledHeader"));
        QVERIFY(!o.h.find("taskRow-d"));
        o.h.click(o.h.find("drawerTasksDoneHeader"));
        QTRY_VERIFY(laidOut(o.h, "taskRow-d"));
        QVERIFY(!o.h.find("taskRow-r") && !o.h.find("taskRow-c"));
        o.h.click(o.h.find("drawerTasksReservedHeader"));
        QTRY_VERIFY(laidOut(o.h, "taskRow-r"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aQuietSentenceStandsInForAListWithNothingToShow() {
        Open o({});
        QTRY_VERIFY(laidOut(o.h, "tasksStatus"));
        QCOMPARE(o.h.find("tasksStatus")->property("text").toString(), QString("No tasks yet"));
        o.h.api.setTrackedTasks({task("d", "Groceries", {}, "done")});
        o.h.workspace.notifyTasksChanged();
        QTRY_VERIFY(laidOut(o.h, "tasksNothingOpen"));
        o.h.workspace.setSidebarSearch("zzz");
        QTRY_COMPARE(o.h.find("tasksStatus")->property("text").toString(), QString("No tasks found"));
        o.h.workspace.setSidebarSearch("grocer");
        QTRY_VERIFY(laidOut(o.h, "taskRow-d")); // the drawer opened itself
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aFirstAnswerThatFailsSaysSo() {
        Harness h;
        h.api.failNext("trackedTasks", {ApiError::Network, 0, 0, {}});
        h.workspace.setSidebarMode("tasks");
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_VERIFY(laidOut(h, "tasksStatus"));
        QCOMPARE(h.find("tasksStatus")->property("text").toString(), QString("Could not load the tasks"));
    }
};

QTEST_MAIN(TaskListUiTests)
#include "tasklist_ui_tests.moc"
