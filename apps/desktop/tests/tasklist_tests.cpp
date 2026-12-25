#include <QSignalSpy>
#include <QtTest>

#include "fakeapiclient.h"
#include "httpapiclient.h"
#include "session.h"
#include "sessionstore.h"
#include "tasklist.h"
#include "testsupport.h"
#include "workspace.h"

namespace {

// 25 December 2026, 12:00 in Sao Paulo.
QDateTime noon() {
    return QDateTime::fromString("2026-12-25T15:00:00.000Z", Qt::ISODateWithMs);
}

TaskItem task(const QString &id, const QString &startedAt = {}, const QString &status = "todo") {
    TaskItem item;
    item.id = id;
    item.kind = "common";
    item.status = status;
    item.name = "Task " + id;
    item.projectId = "P1";
    item.projectName = "casa";
    item.priority = "medium";
    item.startedAt = startedAt;
    item.updatedAt = "2026-12-20T12:00:00.000Z";
    return item;
}

TaskItem changed(TaskItem item, const QString &at) {
    item.updatedAt = at;
    return item;
}

TaskItem under(TaskItem item, const QString &parent) {
    item.parentTaskId = parent;
    return item;
}

TaskItem occurrence(TaskItem item, const QString &series, const QString &day) {
    item.recurrence.id = series;
    item.recurrence.occurrenceOn = day;
    item.recurrence.frequency = "weekly";
    item.recurrence.byWeekday = 0b0101010;
    item.recurrence.timeOfDay = "18:30";
    return item;
}

QStringList ids(const QVariantList &rows) {
    QStringList list;
    for (const QVariant &row : rows)
        list << row.toMap().value("id").toString();
    return list;
}

QVariantMap rowAt(const QVariantList &rows, int index) {
    return rows.value(index).toMap();
}

// A list on the fake server, started and answered, on the clock above.
struct Listed {
    FakeApiClient api;
    Workspace workspace;
    TaskList list{&api, &workspace};
    explicit Listed(const QList<TaskItem> &tasks) {
        api.setTrackedTasks(tasks);
        list.setClock(noon);
        list.start();
        QTRY_VERIFY(list.loaded());
    }
};

} // namespace

class TaskListTests : public QObject {
    Q_OBJECT

private slots:
    void theOpenTasksGoByDateAndTheDrawersByTheLastChange() {
        Listed s({task("none"), task("later", "2026-12-28T12:00:00.000Z"), task("late", "2026-12-23T12:00:00.000Z"),
                  changed(task("d1", {}, "done"), "2026-12-21T12:00:00.000Z"),
                  changed(task("d2", {}, "done"), "2026-12-24T12:00:00.000Z"), task("r", {}, "reserved"),
                  task("c", {}, "cancel"), task("note", {}, "")});
        QCOMPARE(ids(s.list.openRows()), QStringList({"late", "later", "none"}));
        QCOMPARE(ids(s.list.reservedRows()), QStringList({"r"}));
        QCOMPARE(ids(s.list.doneRows()), QStringList({"d2", "d1"}));
        QCOMPARE(ids(s.list.cancelledRows()), QStringList({"c"}));
        QVERIFY(!s.list.empty());
    }

    void onlyAnOpenTaskOfAPastDayIsLate() {
        TaskItem deadline = task("deadline", "2026-12-01T12:00:00.000Z");
        deadline.longRunning = true;
        deadline.estimatedFinishAt = "2026-12-27T03:00:00.000Z"; // 27 December, with no hour
        // 02:00Z of the 25th is still the 24th in Sao Paulo.
        Listed s({task("late", "2026-12-25T02:00:00.000Z"), task("today", "2026-12-25T10:00:00.000Z"), deadline,
                  task("left", "2026-12-20T12:00:00.000Z", "reserved")});
        const QVariantMap late = rowAt(s.list.openRows(), 0);
        QCOMPARE(late.value("id").toString(), QString("late"));
        QVERIFY(late.value("late").toBool());
        QCOMPARE(late.value("when").toMap().value("distance").toInt(), -1);
        const QVariantMap today = rowAt(s.list.openRows(), 1);
        QVERIFY(!today.value("late").toBool()); // its hour is gone, its day is not
        QCOMPARE(today.value("when").toMap().value("time").toString(), QString("07:00"));
        const QVariantMap longTask = rowAt(s.list.openRows(), 2);
        QVERIFY(longTask.value("deadline").toBool()); // counted by the deadline, not by the start
        QCOMPARE(longTask.value("when").toMap().value("distance").toInt(), 2);
        QCOMPARE(longTask.value("when").toMap().value("time").toString(), QString());
        QVERIFY(!longTask.value("late").toBool());
        QVERIFY(!rowAt(s.list.reservedRows(), 0).value("late").toBool());
    }

    void aSeriesIsOneRowTheOpenOccurrenceThatComesFirst() {
        TaskItem moved = occurrence(task("moved", "2026-12-26T12:00:00.000Z"), "S", "2026-12-26");
        moved.recurrence.detached = true;
        const QList<TaskItem> tasks{occurrence(task("wed", "2026-12-23T21:30:00.000Z", "done"), "S", "2026-12-23"),
                                    occurrence(task("mon", "2026-12-28T21:30:00.000Z"), "S", "2026-12-28"),
                                    occurrence(task("fri", "2026-12-25T21:30:00.000Z"), "S", "2026-12-25"), moved,
                                    occurrence(task("old", "2026-12-21T21:30:00.000Z", "done"), "ended", "2026-12-21"),
                                    occurrence(task("older", "2026-12-18T21:30:00.000Z", "done"), "ended", "2026-12-18")};
        Listed s(tasks);
        QCOMPARE(ids(s.list.openRows()), QStringList({"fri", "moved"}));
        QCOMPARE(ids(s.list.doneRows()), QStringList({"older"})); // a series with nothing open: its first day
        const QVariantMap rule = rowAt(s.list.openRows(), 0).value("rule").toMap();
        QCOMPARE(rule.value("frequency").toString(), QString("weekly"));
        QCOMPARE(rule.value("time").toString(), QString("18:30"));
        // The one that was edited on its own shows its own date, not the rule.
        QVERIFY(rowAt(s.list.openRows(), 1).value("rule").toMap().isEmpty());
    }

    void theSubtasksSitUnderTheirTaskWithTheirOwnRightAfterThem() {
        Listed s({task("trip", "2026-12-28T12:00:00.000Z"), under(task("hotel", {}, "done"), "trip"),
                  under(task("car", "2026-12-24T12:00:00.000Z"), "trip"), under(task("seat"), "car"),
                  under(task("orphan"), "gone")});
        QCOMPARE(ids(s.list.openRows()), QStringList({"trip", "orphan"})); // its task is not in the list
        const QVariantMap trip = rowAt(s.list.openRows(), 0);
        QCOMPARE(ids(trip.value("subtasks").toList()), QStringList({"hotel", "car", "seat"}));
        QCOMPARE(trip.value("subtasksDone").toInt(), 1);
        QCOMPARE(trip.value("subtasksTotal").toInt(), 2); // the subtask of a subtask is not counted
        QVERIFY(rowAt(trip.value("subtasks").toList(), 0).value("closed").toBool());
        QVERIFY(rowAt(trip.value("subtasks").toList(), 1).value("late").toBool());
        QCOMPARE(rowAt(trip.value("subtasks").toList(), 2).value("depth").toInt(), 1);
        // They start unfolded, and the choice is the person's.
        QVERIFY(trip.value("subtasksOpen").toBool());
        s.list.toggleSubtasks("trip");
        QVERIFY(!rowAt(s.list.openRows(), 0).value("subtasksOpen").toBool());
        s.list.refresh();
        QTRY_COMPARE(s.api.callCount("trackedTasks"), 2);
        QTest::qWait(20);
        QVERIFY(!rowAt(s.list.openRows(), 0).value("subtasksOpen").toBool());
    }

    void aCycleOfParentsHidesNoTask() {
        Listed s({under(task("a"), "b"), under(task("b"), "a"), under(task("self"), "self")});
        QStringList all = ids(s.list.openRows());
        all.sort();
        QCOMPARE(all, QStringList({"a", "b", "self"}));
    }

    void aSearchFindsByNameProjectAndTagAndOpensTheDrawersThatMatch() {
        TaskItem rent = task("rent");
        rent.tags = {"Bills"};
        TaskItem notes = task("notes", {}, "done");
        notes.projectName = "omarchy-notes";
        Listed s({rent, notes, task("trip"), under(task("hotel"), "trip")});
        QVERIFY(!s.list.doneOpen());
        s.workspace.setSidebarSearch("bill");
        QCOMPARE(ids(s.list.openRows()), QStringList({"rent"}));
        s.workspace.setSidebarSearch("omarchy");
        QCOMPARE(ids(s.list.doneRows()), QStringList({"notes"}));
        QVERIFY(s.list.doneOpen());
        s.workspace.setSidebarSearch("hotel"); // a subtask that matches alone is a row of its own
        QCOMPARE(ids(s.list.openRows()), QStringList({"hotel"}));
        s.workspace.setSidebarSearch("zzz");
        QVERIFY(s.list.noMatches());
        s.workspace.setSidebarSearch("");
        QVERIFY(!s.list.noMatches() && !s.list.doneOpen());
        s.workspace.toggleDrawer("tasks.done");
        QVERIFY(s.list.doneOpen());
        QVERIFY(!s.workspace.drawerOpen("threads.finished"));
    }

    void itAsksWhenTheModeOpensWhenATaskChangesAndOnItsBeatOnlyWhileInFront() {
        FakeApiClient api;
        Workspace workspace;
        TaskList list(&api, &workspace);
        list.setPollMs(20);
        list.start();
        QTRY_VERIFY(list.loaded());
        QVERIFY(list.empty());
        QTest::qWait(100);
        QCOMPARE(api.callCount("trackedTasks"), 1); // another mode is in front: no beat
        workspace.notifyTasksChanged();
        QTRY_COMPARE(api.callCount("trackedTasks"), 2);
        workspace.setSidebarMode("tasks");
        QTRY_VERIFY(api.callCount("trackedTasks") >= 5);
        workspace.setWindowActive(false);
        QTest::qWait(40);
        const int paused = api.callCount("trackedTasks");
        QTest::qWait(100);
        QCOMPARE(api.callCount("trackedTasks"), paused);
        workspace.setWindowActive(true);
        QTRY_VERIFY(api.callCount("trackedTasks") > paused);
    }

    void aFailedRefreshKeepsTheRowsAndSaysSo() {
        Listed s({task("a")});
        s.api.failNext("trackedTasks", {ApiError::Network, 0, 0, {}});
        s.list.refresh();
        QTRY_VERIFY(s.list.failed());
        QCOMPARE(s.list.openRows().size(), 1);
        s.list.refresh();
        QTRY_VERIFY(!s.list.failed());
    }

    void signingInStartsTheListAndSigningOutEmptiesIt() {
        FakeApiClient api;
        Workspace workspace;
        MemorySessionStore store;
        QTemporaryDir dir;
        QSettings settings(dir.filePath("s.ini"), QSettings::IniFormat);
        Session session(&api, &store, &settings, "https://fake.invalid");
        api.setTrackedTasks({task("a")});
        TaskList list(&api, &workspace, &session);
        QCOMPARE(api.callCount("trackedTasks"), 0);
        store.put({"a", "r", "01USER00000000000000000000", "me@x.io", "Me", session.baseUrl()});
        session.restore();
        QTRY_COMPARE(list.openRows().size(), 1);
        session.logout();
        QTRY_VERIFY(!list.loaded());
        QCOMPARE(list.openRows().size(), 0);
    }

    // ---- the real client ----

    void theHttpClientReadsTheTasksOfTheContract() {
        testsupport::HttpStub server;
        server.setHandler([](const testsupport::HttpStub::Request &) {
            return testsupport::HttpStub::Response{200, R"([
              {"id":"01TASK-A","name":"Morning run","kind":"training","priority":"high","tags":["health","park"],
               "longRunning":false,"status":"todo","parentTaskId":null,
               "project":{"id":"P2","name":"diario","personal":true,"glyph":"wave","hue":null},
               "recurrence":{"id":"S1","occurrenceOn":"2026-12-25","detached":false,
                             "rule":{"frequency":"weekly","interval":2,"byWeekday":42,"timeOfDay":"06:30"}},
               "startedAt":"2026-12-25T09:30:00.000Z","updatedAt":"2026-12-24T09:30:00.000Z","unknownField":1},
              {"id":"01TASK-B","name":"Plan the trip","kind":"common","priority":"low","tags":[],"longRunning":true,
               "status":"reserved","parentTaskId":"01TASK-A",
               "project":{"id":"P1","name":"casa","personal":false},
               "estimatedFinishAt":"2027-01-05T03:00:00.000Z","updatedAt":"2026-12-24T09:30:00.000Z"}
            ])", {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "u", "e", "n", server.url()});
        std::optional<ApiReply<QList<TaskItem>>> reply;
        client.trackedTasks([&](const ApiReply<QList<TaskItem>> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(reply->ok());
        QCOMPARE(server.requests().first().path, QByteArray("/api/tasks/tracked"));
        QCOMPARE(reply->value.size(), 2);
        const TaskItem &run = reply->value[0];
        QCOMPARE(run.kind, QString("training"));
        QCOMPARE(run.priority, QString("high"));
        QCOMPARE(run.tags, QStringList({"health", "park"}));
        QVERIFY(run.recurrence.follows());
        QCOMPARE(run.recurrence.interval, 2);
        QCOMPARE(run.recurrence.byWeekday, 42);
        QCOMPARE(run.recurrence.timeOfDay, QString("06:30"));
        QCOMPARE(run.projectGlyph, QString("wave"));
        const TaskItem &trip = reply->value[1];
        QVERIFY(trip.longRunning && !trip.recurrence.follows());
        QCOMPARE(trip.parentTaskId, QString("01TASK-A"));
        QCOMPARE(trip.estimatedFinishAt, QString("2027-01-05T03:00:00.000Z"));
    }
};

QTEST_MAIN(TaskListTests)
#include "tasklist_tests.moc"
