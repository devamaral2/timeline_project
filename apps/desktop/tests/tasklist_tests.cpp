#include <QSignalSpy>
#include <QtTest>

#include "drawers.h"
#include "fakeapiclient.h"
#include "httpapiclient.h"
#include "session.h"
#include "sessionstore.h"
#include "tasklist.h"
#include "testsupport.h"
#include "workspace.h"

using Drawers::Drawer;

namespace {

TaskItem task(const QString &id, const QString &status, const QString &situation = {}, const QString &kind = "chat",
              const QString &project = "timeline_project") {
    TaskItem item;
    item.id = id;
    item.kind = kind;
    item.status = status;
    item.name = "Task " + id;
    item.situation = situation;
    item.projectId = "P-" + project;
    item.projectName = project;
    item.personal = project == "diario";
    return item;
}

// A conversation as GET /api/requests lists it once it lives in agents.db: the id is the conversation's, no task
// behind it.
RequestDto conversation(const QString &id, const QString &status, const QString &situation = {}, const QString &route = "model",
                        const QString &project = "timeline_project", const QString &provider = "anthropic") {
    RequestDto request;
    request.id = id;
    request.kind = "chat";
    request.route = route;
    request.status = status;
    request.title = "Conversation " + id;
    request.situation = situation;
    request.project.id = "P-" + project;
    request.project.name = project;
    request.project.personal = project == "diario";
    request.createdAt = "2026-12-05T09:00:00.000Z";
    if (route == "model")
        request.model = {provider, "claude-haiku-5-5", {}};
    return request;
}

TaskItem named(TaskItem item, const QString &name) {
    item.name = name;
    return item;
}

TaskItem started(TaskItem item, const QString &at) {
    item.startedAt = at;
    return item;
}

QStringList ids(const QVariantList &rows) {
    QStringList list;
    for (const QVariant &row : rows)
        list << row.toMap().value("id").toString();
    return list;
}

// The tasks every list test starts from: one in each drawer, one running.
QList<TaskItem> sample() {
    return {named(task("A", "completed", "to_review"), "Plan the database move"),
            named(task("B", "completed", "bookmarked", "chat", "omarchy-notes"), "Compare Qt styles"),
            named(task("C", "completed", "reviewed", "chat", "diario"), "Morning summary"),
            named(task("D", "completed", "reviewed"), "Old release notes"),
            named(task("E", "running"), "Draft the spec")};
}

} // namespace

class TaskListTests : public QObject {
    Q_OBJECT

private slots:
    // ---- classification: the web's drawerOf, one row of the table per case ----

    void agentStatusesFallInTheDrawersOfAdr0023_data() {
        QTest::addColumn<QString>("status");
        QTest::addColumn<QString>("situation");
        QTest::addColumn<int>("drawer");
        for (const char *status : {"preparing", "queued", "starting", "running", "awaiting_transcription"})
            QTest::addRow("%s", status) << status << "" << int(Drawer::Execution);
        QTest::addRow("waiting") << "waiting" << "" << int(Drawer::Now);
        for (const char *status : {"completed", "interrupted", "failed", "cancelled", "rolled_back"}) {
            QTest::addRow("%s to_review", status) << status << "to_review" << int(Drawer::Now);
            QTest::addRow("%s bookmarked", status) << status << "bookmarked" << int(Drawer::Later);
            QTest::addRow("%s reviewed", status) << status << "reviewed" << int(Drawer::Ended);
            QTest::addRow("%s without situation", status) << status << "" << int(Drawer::Ended);
        }
    }
    void agentStatusesFallInTheDrawersOfAdr0023() {
        QFETCH(QString, status);
        QFETCH(QString, situation);
        QFETCH(int, drawer);
        QCOMPARE(int(Drawers::drawerOf(task("x", status, situation))), drawer);
    }

    void aTaskWithoutStatusHasNoDrawer() {
        QCOMPARE(Drawers::drawerOf(task("x", "")), Drawer::None);
    }

    void theStatusGroupsMatchTheContracts() {
        QVERIFY(Drawers::isOpenAgentStatus("waiting"));
        QVERIFY(!Drawers::isInProgressAgentStatus("waiting"));
        QVERIFY(Drawers::isInProgressAgentStatus("awaiting_transcription"));
        QVERIFY(Drawers::isFinalAgentStatus("rolled_back"));
        QVERIFY(!Drawers::isFinalAgentStatus("running"));
        QVERIFY(!Drawers::isOpenAgentStatus("completed"));
    }

    void theExecutionDrawerTakesTheRequestsInProgress() {
        QVERIFY(Drawers::isExecutionRun(task("x", "running", {}, "request")));
        QVERIFY(Drawers::isExecutionRun(task("x", "awaiting_transcription", {}, "request")));
        QVERIFY(!Drawers::isExecutionRun(task("x", "waiting")));
        QVERIFY(!Drawers::isExecutionRun(task("x", "completed", "to_review")));
    }

    void executionRunsAreNewestFirstWithNoStartLastAndIdBreakingTies() {
        const QList<TaskItem> runs = Drawers::executionRunsOf(
            {started(task("01", "running"), "2026-12-05T10:00:00.000Z"), task("02", "queued"),
             started(task("03", "running"), "2026-12-05T11:00:00.000Z"),
             started(task("04", "starting"), "2026-12-05T10:00:00.000Z"), task("05", "completed")});
        QStringList order;
        for (const TaskItem &run : runs)
            order << run.id;
        QCOMPARE(order, QStringList({"03", "04", "01", "02"}));
    }

    void theExecutionDrawerShowsOneRowOrAll() {
        QCOMPARE(Drawers::shownRowCount(false, 0), 0);
        QCOMPARE(Drawers::shownRowCount(false, 1), 1);
        QCOMPARE(Drawers::shownRowCount(false, 4), 1);
        QCOMPARE(Drawers::shownRowCount(true, 4), 4);
    }

    // ---- the list ----

    void theListHoldsTheRequestsInTheThreeDrawersAndNothingThatIsNotOne() {
        FakeApiClient api;
        Workspace workspace;
        // Only chats and requests are listed (the fake answers like the server): a scheduled run, a deploy, a step
        // and a task of a person are not requests.
        api.setTasks(sample() + QList<TaskItem>{task("F", "completed", {}, "deploy"),
                                               task("G", "running", {}, "cron"),
                                               task("S", "completed", {}, "step"),
                                               task("Q", "waiting", {}, "request"),
                                               task("H", "done", {}, "common", "diario")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(api.calls().first().method, QString("listRequests"));
        QCOMPARE(api.calls().first().args.value("limit").toInt(), 50);
        QCOMPARE(ids(list.nowRows()), QStringList({"A", "Q"}));
        QCOMPARE(ids(list.laterRows()), QStringList({"B"}));
        QCOMPARE(ids(list.doneRows()), QStringList({"C", "D"}));
        QCOMPARE(list.laterCount(), 1);
        QCOMPARE(list.doneCount(), 2);
        QVERIFY(!list.empty());
    }

    void everyStatusGivesTheRowItsStatusAndTheGlyphOfItsStatus() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({task("w", "waiting"), task("f", "failed", "to_review"), task("i", "interrupted", "bookmarked"),
                      task("c", "cancelled", "reviewed"), task("r", "rolled_back", "reviewed"),
                      task("k", "completed")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QMap<QString, QVariantMap> byId;
        for (const QVariantList &rows : {list.nowRows(), list.laterRows(), list.doneRows()})
            for (const QVariant &row : rows)
                byId.insert(row.toMap().value("id").toString(), row.toMap());
        for (const char *status : {"waiting", "failed", "interrupted", "cancelled", "rolled_back"}) {
            const QVariantMap row = byId.value(QString(status).left(1));
            QCOMPARE(row.value("status").toString(), QString(status));
            QCOMPARE(row.value("glyph").toString(), QString(status));
        }
        // Finished well without a Situation: the status glyph too.
        QCOMPARE(byId.value("k").value("glyph").toString(), QString("completed"));
    }

    void aCompletedTaskWithASituationShowsTheGlyphOfTheSituationAndKeepsItsStatus() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({task("a", "completed", "to_review"), task("b", "completed", "bookmarked"),
                      task("c", "completed", "reviewed")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(list.nowRows().value(0).toMap().value("glyph").toString(), QString("review"));
        QCOMPARE(list.laterRows().value(0).toMap().value("glyph").toString(), QString("bookmarked"));
        QCOMPARE(list.doneRows().value(0).toMap().value("glyph").toString(), QString("reviewed"));
        QCOMPARE(list.doneRows().value(0).toMap().value("status").toString(), QString("completed"));
    }

    void aRequestThatIsNotAChatShowsItsKindInPlaceOfTheRouteAndDoesNotOpen() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({task("c", "waiting", {}, "request"), task("a", "waiting")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        const QVariantMap request = list.nowRows().value(0).toMap();
        QCOMPARE(request.value("routeKind").toString(), QString("type"));
        QCOMPARE(request.value("kind").toString(), QString("request"));
        QVERIFY(!request.value("openable").toBool());
        const QVariantMap chat = list.nowRows().value(1).toMap();
        QVERIFY(chat.value("openable").toBool());
        QCOMPARE(chat.value("routeKind").toString(), QString("assistant"));
    }

    void anExecutionRunCarriesItsStatusAndGlyph() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({task("a", "preparing"), task("b", "awaiting_transcription", {}, "request")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        for (const QVariant &run : list.runRows()) {
            const QVariantMap row = run.toMap();
            QCOMPARE(row.value("glyph").toString(), row.value("status").toString());
        }
        QCOMPARE(list.runRows().value(0).toMap().value("status").toString(), QString("awaiting_transcription"));
    }

    void aWaitingChatIsInTheNowDrawerAndARunningOneIsOnlyInTheExecutionDrawer() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({task("W", "waiting"), task("R", "running")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(ids(list.nowRows()), QStringList({"W"}));
        QCOMPARE(ids(list.runRows()), QStringList({"R"}));
    }

    void aRowCarriesWhatTheCardShows() {
        FakeApiClient api;
        Workspace workspace;
        TaskItem local = named(task("H", "completed", "bookmarked", "chat", "diario"), "Ask the local Claude");
        local.local = true;
        TaskItem model = task("M", "completed", "reviewed");
        model.modelProvider = "anthropic";
        api.setTasks({task("A", "completed", "to_review"), local, model});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        const QVariantMap assistant = list.nowRows().value(0).toMap();
        QCOMPARE(assistant.value("title").toString(), QString("Task A"));
        QCOMPARE(assistant.value("glyph").toString(), QString("review"));
        QCOMPARE(assistant.value("routeKind").toString(), QString("assistant"));
        QCOMPARE(assistant.value("projectName").toString(), QString("timeline_project"));
        QVERIFY(!assistant.value("personal").toBool());
        const QVariantMap viaLocal = list.laterRows().value(0).toMap();
        QCOMPARE(viaLocal.value("glyph").toString(), QString("bookmarked"));
        QCOMPARE(viaLocal.value("routeKind").toString(), QString("local"));
        QVERIFY(viaLocal.value("personal").toBool());
        const QVariantMap viaModel = list.doneRows().value(0).toMap();
        QCOMPARE(viaModel.value("glyph").toString(), QString("reviewed"));
        QCOMPARE(viaModel.value("routeKind").toString(), QString("provider"));
        QCOMPARE(viaModel.value("provider").toString(), QString("anthropic"));
        // No time of any kind on a card.
        for (const QString &key : viaModel.keys())
            QVERIFY2(!key.contains("time", Qt::CaseInsensitive) && !key.contains("At") && !key.contains("elapsed"), qPrintable(key));
    }

    void noChatTasksAtAllIsEmptyAndIsNotAFailedSearch() {
        FakeApiClient api;
        Workspace workspace;
        TaskList list(&api, &workspace);
        QVERIFY(!list.empty());
        list.start();
        QTRY_VERIFY(list.loaded());
        QVERIFY(list.empty());
        QVERIFY(!list.noMatches());
    }

    // ---- search ----

    void aSearchFiltersByTitleAndByProjectName() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks(sample());
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        workspace.setSidebarSearch("QT");
        QCOMPARE(ids(list.nowRows()), QStringList());
        QCOMPARE(ids(list.laterRows()), QStringList({"B"}));
        workspace.setSidebarSearch("  diario ");
        QCOMPARE(ids(list.doneRows()), QStringList({"C"}));
        workspace.setSidebarSearch("timeline");
        QCOMPARE(ids(list.nowRows()), QStringList({"A"}));
        QCOMPARE(ids(list.doneRows()), QStringList({"D"}));
        workspace.setSidebarSearch("");
        QCOMPARE(list.nowRows().size() + list.laterRows().size() + list.doneRows().size(), 4);
    }

    void aSearchWithNoMatchSaysSoAndLeavesTheExecutionDrawerAlone() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks(sample());
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        workspace.setSidebarSearch("zzz");
        QVERIFY(list.noMatches());
        QVERIFY(!list.empty());
        QCOMPARE(list.runCount(), 1);
    }

    void drawersWithMatchesOpenThemselvesAndTheUsersChoiceComesBackWhenTheSearchClears() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks(sample());
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QVERIFY(!list.laterOpen());
        QVERIFY(!list.doneOpen());
        workspace.setSidebarSearch("qt"); // matches inside Later only
        QVERIFY(list.laterOpen());
        QVERIFY(!list.doneOpen());
        workspace.setSidebarSearch("summary"); // Done only
        QVERIFY(!list.laterOpen());
        QVERIFY(list.doneOpen());
        workspace.setSidebarSearch("");
        QVERIFY(!list.laterOpen());
        QVERIFY(!list.doneOpen());
        // A drawer the user opened stays open afterwards, one they did not stays closed.
        workspace.setDrawerDoneOpen(true);
        workspace.setSidebarSearch("qt");
        QVERIFY(list.laterOpen());
        QVERIFY(list.doneOpen() == false); // no match in Done: closed while searching
        workspace.setSidebarSearch("");
        QVERIFY(list.doneOpen());
        QVERIFY(!list.laterOpen());
    }

    void openingAndClosingADrawerIsAnnounced() {
        FakeApiClient api;
        Workspace workspace;
        TaskList list(&api, &workspace);
        QSignalSpy spy(&list, &TaskList::openChanged);
        workspace.setDrawerLaterOpen(true);
        QVERIFY(list.laterOpen());
        QCOMPARE(spy.count(), 1);
    }

    // ---- execution drawer ----

    void theExecutionDrawerShowsOneRowAndPlusNUntilExpanded() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({started(task("1", "running"), "2026-12-05T09:00:00.000Z"),
                      started(task("2", "queued", {}, "request"), "2026-12-05T10:00:00.000Z"),
                      started(task("3", "preparing"), "2026-12-05T11:00:00.000Z")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(list.runCount(), 3);
        QCOMPARE(ids(list.visibleRunRows()), QStringList({"3"}));
        QCOMPARE(list.runExtra(), 2);
        workspace.setExecDrawerExpanded(true);
        QCOMPARE(ids(list.visibleRunRows()), QStringList({"3", "2", "1"}));
        QCOMPARE(list.runExtra(), 0);
        const QVariantMap request = list.runRows().value(1).toMap();
        QVERIFY(!request.value("openable").toBool());
        QVERIFY(list.runRows().value(0).toMap().value("openable").toBool());
    }

    void theExecutionDrawerIsEmptyWhenNothingRuns() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({task("A", "completed", "to_review")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(list.runCount(), 0);
        QCOMPARE(list.runExtra(), 0);
    }

    // ---- polling ----

    void pollingIsThreeSecondsWithOpenWorkThirtyIdleAndNeverWhileInactive() {
        const TaskList::Polling polling;
        QCOMPARE(TaskList::pollIntervalMs(true, true, polling), 3000);
        QCOMPARE(TaskList::pollIntervalMs(false, true, polling), 30000);
        QCOMPARE(TaskList::pollIntervalMs(true, false, polling), 0);
        QCOMPARE(TaskList::pollIntervalMs(false, false, polling), 0);
    }

    void theTimerFollowsWhatWasAnswered() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({task("A", "completed", "reviewed")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(list.pollInterval(), 30000);
        QVERIFY(!list.anythingOpen());
        api.setTasks({task("A", "waiting")});
        list.refresh();
        QTRY_VERIFY(list.anythingOpen());
        QCOMPARE(list.pollInterval(), 3000);
    }

    void aRunningTaskKeepsAskingAndTheRowsFollowTheServer() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({task("A", "running")});
        TaskList list(&api, &workspace);
        list.setPolling({20, 200});
        list.start();
        QTRY_COMPARE(list.runCount(), 1);
        api.setTasks({task("A", "completed", "to_review")});
        QTRY_COMPARE(list.runCount(), 0);
        QCOMPARE(ids(list.nowRows()), QStringList({"A"}));
        QTRY_VERIFY(api.callCount("listRequests") >= 3);
    }

    void aSkippedBeatWhileTheWindowIsInactiveAndAnAskOnActivation() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({task("A", "running")});
        TaskList list(&api, &workspace);
        list.setPolling({15, 15});
        list.start();
        QTRY_VERIFY(list.loaded());
        workspace.setWindowActive(false);
        QTest::qWait(60); // lets an answer in flight land
        const int paused = api.callCount("listRequests");
        QTest::qWait(120);
        QCOMPARE(api.callCount("listRequests"), paused);
        QCOMPARE(list.pollInterval(), 0);
        workspace.setWindowActive(true);
        QTRY_VERIFY(api.callCount("listRequests") > paused);
    }

    void aChangeFromTheChatRefreshesAtOnce() {
        FakeApiClient api;
        Workspace workspace;
        TaskList list(&api, &workspace); // 30 s idle: only the signal can explain a second call
        list.start();
        QTRY_VERIFY(list.loaded());
        api.setTasks({task("N", "queued")});
        workspace.notifyTasksChanged();
        QTRY_COMPARE(list.runCount(), 1);
        QCOMPARE(api.callCount("listRequests"), 2);
    }

    void onlyOneQuestionIsOutAtATimeAndARequestMadeMeanwhileIsAskedAfter() {
        FakeApiClient api;
        Workspace workspace;
        TaskList list(&api, &workspace);
        api.holdReplies(true);
        list.start();
        list.refresh();
        list.refresh();
        QCOMPARE(api.callCount("listRequests"), 1);
        api.holdReplies(false);
        QTRY_COMPARE(api.callCount("listRequests"), 2);
        QTest::qWait(30);
        QCOMPARE(api.callCount("listRequests"), 2); // two requests became one extra ask
    }

    void aFailedRefreshKeepsTheRowsAndSaysSo() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks(sample());
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        api.failNext("listRequests", {ApiError::Network, 0, 0, {}});
        list.refresh();
        QTRY_VERIFY(list.failed());
        QCOMPARE(list.nowRows().size(), 1);
        QCOMPARE(list.runCount(), 1);
        list.refresh();
        QTRY_VERIFY(!list.failed());
    }

    void signingInStartsTheListAndSigningOutEmptiesIt() {
        FakeApiClient api;
        Workspace workspace;
        MemorySessionStore store;
        QTemporaryDir dir;
        QSettings settings(dir.filePath("s.ini"), QSettings::IniFormat);
        Session session(&api, &store, &settings, "https://fake.invalid");
        api.setTasks(sample());
        TaskList list(&api, &workspace, &session);
        QCOMPARE(api.callCount("listRequests"), 0);
        store.put({"a", "r", "01USER00000000000000000000", "me@x.io", "Me", session.baseUrl()});
        session.restore();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(list.nowRows().size(), 1);
        session.logout();
        QTRY_VERIFY(!list.loaded());
        QCOMPARE(list.nowRows().size(), 0);
        QCOMPARE(list.runCount(), 0);
    }


    // ---- S32a: the chat list is GET /api/requests ----

    void aConversationOfAgentsDbWithNoTaskBehindItIsListedAndOpenable() {
        FakeApiClient api;
        Workspace workspace;
        api.setRequests({conversation("01CONV-A", "completed", "to_review"),
                         conversation("01CONV-B", "completed", "bookmarked", "model", "omarchy-notes", "openai"),
                         conversation("01CONV-C", "completed", "reviewed", "steps", "diario"),
                         conversation("01CONV-L", "completed", "to_review", "local"),
                         conversation("01CONV-R", "running")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(ids(list.nowRows()), QStringList({"01CONV-A", "01CONV-L"}));
        QCOMPARE(ids(list.laterRows()), QStringList({"01CONV-B"}));
        QCOMPARE(ids(list.doneRows()), QStringList({"01CONV-C"}));
        QCOMPARE(ids(list.visibleRunRows()), QStringList({"01CONV-R"}));
        const QVariantMap run = list.nowRows().value(0).toMap();
        QCOMPARE(run.value("title").toString(), QString("Conversation 01CONV-A"));
        QCOMPARE(run.value("projectName").toString(), QString("timeline_project"));
        QCOMPARE(run.value("glyph").toString(), QString("review"));
        QCOMPARE(run.value("routeKind").toString(), QString("provider"));
        QCOMPARE(run.value("provider").toString(), QString("anthropic"));
        QVERIFY(run.value("openable").toBool());
        QCOMPARE(list.nowRows().value(1).toMap().value("routeKind").toString(), QString("local"));
        QCOMPARE(list.laterRows().value(0).toMap().value("provider").toString(), QString("openai"));
        QCOMPARE(list.doneRows().value(0).toMap().value("routeKind").toString(), QString("assistant"));
        QCOMPARE(list.doneRows().value(0).toMap().value("projectName").toString(), QString("diario"));
    }

    void aConversationOfTheRemovedHermesRouteShowsAsTheAssistant() {
        FakeApiClient api;
        Workspace workspace;
        api.setRequests({conversation("H", "completed", "to_review", "hermes")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(list.nowRows().value(0).toMap().value("routeKind").toString(), QString("assistant"));
    }

    void theExecutionDrawerOrdersRunBackedConversationsByWhenTheyStarted() {
        FakeApiClient api;
        Workspace workspace;
        RequestDto older = conversation("OLD", "running");
        older.createdAt = "2026-12-05T08:00:00.000Z";
        RequestDto newer = conversation("NEW", "queued");
        newer.createdAt = "2026-12-05T10:00:00.000Z";
        api.setRequests({older, newer});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        workspace.setExecDrawerExpanded(true);
        QCOMPARE(ids(list.visibleRunRows()), QStringList({"NEW", "OLD"}));
    }

    void aLegacyTaskBackedChatIsListedBesideARunBackedOne() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({named(task("LEGACY", "completed", "to_review"), "Old task chat")});
        api.setRequests({conversation("01CONV-A", "completed", "to_review")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(list.nowRows().size(), 2);
        QVERIFY(ids(list.nowRows()).contains("LEGACY"));
        QVERIFY(ids(list.nowRows()).contains("01CONV-A"));
    }

    void aChatTheServerListsOnBothSidesAppearsOnce() {
        FakeApiClient api;
        Workspace workspace;
        api.setTasks({task("SAME", "completed", "to_review")});
        api.setRequests({conversation("SAME", "completed", "to_review")});
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(ids(list.nowRows()), QStringList({"SAME"}));
    }

    void aChatJustStartedStaysPreparingUntilTheRequestListHasItByItsConversationId() {
        FakeApiClient api;
        Workspace workspace;
        TaskList list(&api, &workspace);
        list.start();
        QTRY_VERIFY(list.loaded());
        Project project;
        project.id = "P1";
        project.name = "timeline_project";
        emit workspace.chatRunStarted("key-1", "Hello there", project);
        emit workspace.chatRunIdentified("key-1", "01CONV-NEW");
        QCOMPARE(ids(list.visibleRunRows()), QStringList({"01CONV-NEW"}));
        QCOMPARE(list.visibleRunRows().value(0).toMap().value("status").toString(), QString("preparing"));
        RequestDto created = conversation("01CONV-NEW", "running", {}, "steps");
        created.title = "Hello there";
        api.setRequests({created});
        list.refresh();
        QTRY_COMPARE(list.visibleRunRows().value(0).toMap().value("status").toString(), QString("running"));
        QCOMPARE(list.runCount(), 1); // the card is the server's now, not a second one
    }

    void theHttpClientListsTheRequestsAndReadsTheCompatDto() {
        testsupport::HttpStub server;
        server.setHandler([](const testsupport::HttpStub::Request &) {
            return testsupport::HttpStub::Response{200, R"([
              {"id":"01CONV-A","kind":"chat","route":"model","status":"completed","title":"Plan the move",
               "project":{"id":"P1","name":"timeline_project","personal":false,"glyph":"wave","hue":92},
               "situation":"to_review","skipReview":false,"bookmarked":false,"turnId":"t1",
               "createdAt":"2026-12-05T03:10:00.000Z","updatedAt":"2026-12-05T03:12:00.000Z",
               "model":{"provider":"openai","model":"gpt","effort":"high"},"steps":[],"entities":[]},
              {"id":"01CONV-L","kind":"chat","route":"local","status":"running","title":"Local one",
               "project":{"id":"P2","name":"diario","personal":true},"localSessionId":"sess-1",
               "createdAt":"2026-12-05T04:00:00.000Z","updatedAt":"2026-12-05T04:00:00.000Z","steps":[],"entities":[],
               "unknownField":1},
              {"id":"01RUN-F","kind":"request","route":"food","status":"queued","title":"Banana",
               "project":{"id":"P2","name":"diario","personal":true},
               "createdAt":"2026-12-05T05:00:00.000Z","updatedAt":"2026-12-05T05:00:00.000Z","steps":[],"entities":[]}
            ])", {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "u", "e", "n", server.url()});
        std::optional<ApiReply<QList<RequestDto>>> reply;
        client.listRequests(50, [&](const ApiReply<QList<RequestDto>> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(reply->ok());
        QCOMPARE(server.requests().first().path, QByteArray("/api/requests?limit=50"));
        QCOMPARE(reply->value.size(), 3);
        QCOMPARE(reply->value[0].id, QString("01CONV-A"));
        QCOMPARE(reply->value[0].project.glyph, QString("wave"));
        QCOMPARE(reply->value[0].model.provider, QString("openai"));
        QCOMPARE(reply->value[0].createdAt, QString("2026-12-05T03:10:00.000Z"));
        QVERIFY(reply->value[0].turns.isEmpty()); // the list never carries the turns
        QCOMPARE(reply->value[1].route, QString("local"));
        QCOMPARE(reply->value[1].localSessionId, QString("sess-1"));
        QCOMPARE(reply->value[2].kind, QString("request"));

        const TaskItem card = TaskItem::fromRequest(reply->value[0]);
        QCOMPARE(card.id, QString("01CONV-A"));
        QCOMPARE(card.kind, QString("chat"));
        QCOMPARE(card.status, QString("completed"));
        QCOMPARE(card.name, QString("Plan the move"));
        QCOMPARE(card.situation, QString("to_review"));
        QCOMPARE(card.projectId, QString("P1"));
        QCOMPARE(card.projectName, QString("timeline_project"));
        QCOMPARE(card.projectGlyph, QString("wave"));
        QCOMPARE(card.projectHue, 92);
        QCOMPARE(card.startedAt, QString("2026-12-05T03:10:00.000Z"));
        QCOMPARE(card.modelProvider, QString("openai"));
        QVERIFY(!card.local);
        const TaskItem local = TaskItem::fromRequest(reply->value[1]);
        QVERIFY(local.local);
        QVERIFY(local.personal);
    }

    void aFailingRequestListIsReportedWithTheServersError() {
        testsupport::HttpStub server;
        server.setHandler([](const testsupport::HttpStub::Request &) {
            return testsupport::HttpStub::Response{503, {}, {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "u", "e", "n", server.url()});
        std::optional<ApiReply<QList<RequestDto>>> reply;
        client.listRequests(50, [&](const ApiReply<QList<RequestDto>> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QCOMPARE(reply->error.kind, ApiError::Unavailable);
        QVERIFY(reply->value.isEmpty());
    }

    // ---- the real client ----

};

QTEST_MAIN(TaskListTests)
#include "tasklist_tests.moc"
