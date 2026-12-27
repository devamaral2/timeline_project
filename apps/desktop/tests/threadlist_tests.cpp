#include <QSignalSpy>
#include <QtTest>

#include "drawers.h"
#include "fakeapiclient.h"
#include "httpapiclient.h"
#include "session.h"
#include "sessionstore.h"
#include "testsupport.h"
#include "threadlist.h"
#include "workspace.h"

using Drawers::Drawer;

namespace {

const QList<Project> kProjects{{"P-timeline", "timeline_project", false, "branch", 227},
                               {"P-diario", "diario", true, "wave", -1},
                               {"P-notes", "omarchy-notes", false, "tile", 301}};

ThreadItem card(const QString &id, const QString &status, const QString &situation = "awaiting_review",
                  const QString &project = "P-timeline", const QString &kind = "chat") {
    ThreadItem item;
    item.id = id;
    item.kind = kind;
    item.title = "Thread " + id;
    item.status = status;
    item.situation = situation;
    item.projectId = project;
    item.updatedAt = "2026-12-05T12:00:00.000Z";
    return item;
}

ThreadItem named(ThreadItem item, const QString &title) {
    item.title = title;
    return item;
}

ThreadItem started(ThreadItem item, const QString &at) {
    item.startedAt = at;
    return item;
}

ThreadItem scheduled(ThreadItem item) {
    item.scheduled = true;
    return item;
}

QStringList ids(const QVariantList &rows) {
    QStringList list;
    for (const QVariant &row : rows)
        list << row.toMap().value("id").toString();
    return list;
}

// The threads every list test starts from: one in each drawer, one running.
QList<ThreadItem> sample() {
    return {named(card("A", "completed"), "Plan the database move"),
            named(card("B", "completed", "reserved", "P-notes"), "Compare Qt styles"),
            named(card("C", "completed", "finished", "P-diario"), "Morning summary"),
            named(card("D", "completed", "finished"), "Old release notes"),
            named(scheduled(card("N", "completed", "routines", "P-notes", "routine")), "News digest"),
            named(card("E", "running"), "Draft the spec")};
}

// A list on the fake server, started and answered.
struct Listed {
    FakeApiClient api;
    Workspace workspace;
    ThreadList list{&api, &workspace};
    explicit Listed(const QList<ThreadItem> &threads) {
        api.setProjects(kProjects);
        api.setThreads(threads);
        list.start();
        QTRY_VERIFY(list.loaded());
        QTest::qWait(20);
    }
};

} // namespace

class ThreadListTests : public QObject {
    Q_OBJECT

private slots:
    // ---- the drawers ----

    void aThreadFallsInTheDrawerOfItsSituationUnlessItIsInProgress_data() {
        QTest::addColumn<QString>("status");
        QTest::addColumn<QString>("situation");
        QTest::addColumn<int>("drawer");
        for (const char *status : {"preparing", "queued", "starting", "running", "awaiting_transcription"})
            QTest::addRow("%s", status) << status << "awaiting_review" << int(Drawer::Execution);
        for (const char *status : {"", "waiting", "completed", "interrupted", "failed", "cancelled", "rolled_back"}) {
            QTest::addRow("%s awaiting_review", status) << status << "awaiting_review" << int(Drawer::Review);
            QTest::addRow("%s reserved", status) << status << "reserved" << int(Drawer::Reserved);
            QTest::addRow("%s routines", status) << status << "routines" << int(Drawer::Routines);
            QTest::addRow("%s finished", status) << status << "finished" << int(Drawer::Finished);
        }
    }
    void aThreadFallsInTheDrawerOfItsSituationUnlessItIsInProgress() {
        QFETCH(QString, status);
        QFETCH(QString, situation);
        QFETCH(int, drawer);
        QCOMPARE(int(Drawers::drawerOf(card("x", status, situation))), drawer);
    }

    void onlyARunThatGoesOnByItselfIsInProgress() {
        QVERIFY(!Drawers::isInProgressAgentStatus("waiting"));
        QVERIFY(Drawers::isInProgressAgentStatus("awaiting_transcription"));
        QVERIFY(!Drawers::isInProgressAgentStatus("completed"));
        QVERIFY(!Drawers::isInProgressAgentStatus(""));
    }

    void executionRunsAreNewestFirstWithNoStartLastAndIdBreakingTies() {
        const QList<ThreadItem> runs = Drawers::executionRunsOf(
            {started(card("01", "running"), "2026-12-05T10:00:00.000Z"), card("02", "queued"),
             started(card("03", "running"), "2026-12-05T11:00:00.000Z"),
             started(card("04", "starting"), "2026-12-05T10:00:00.000Z"), card("05", "completed")});
        QStringList order;
        for (const ThreadItem &run : runs)
            order << run.id;
        QCOMPARE(order, QStringList({"03", "04", "01", "02"}));
    }

    void theExecutionDrawerShowsOneRowOrAll() {
        QCOMPARE(Drawers::shownRowCount(false, 0), 0);
        QCOMPARE(Drawers::shownRowCount(false, 1), 1);
        QCOMPARE(Drawers::shownRowCount(false, 4), 1);
        QCOMPARE(Drawers::shownRowCount(true, 4), 4);
    }

    // ---- the status of the last run ----

    void theStatusOfAThreadIsTheWordOfItsLastRun_data() {
        QTest::addColumn<QString>("status");
        QTest::addColumn<QString>("phase");
        QTest::addColumn<QString>("word");
        QTest::newRow("never ran") << "" << "" << "";
        QTest::newRow("queued") << "queued" << "" << "queued";
        QTest::newRow("queued, transcription") << "queued" << "awaiting_transcription" << "awaiting_transcription";
        QTest::newRow("running") << "running" << "" << "running";
        QTest::newRow("running, preparing") << "running" << "preparing" << "preparing";
        QTest::newRow("running, transcription") << "running" << "awaiting_transcription" << "awaiting_transcription";
        QTest::newRow("running, any other phase") << "running" << "reading" << "running";
        QTest::newRow("awaiting the person") << "awaiting_user" << "" << "waiting";
        QTest::newRow("succeeded") << "succeeded" << "" << "completed";
        QTest::newRow("succeeded with a question") << "succeeded" << "waiting" << "waiting";
        QTest::newRow("failed") << "failed" << "" << "failed";
        QTest::newRow("interrupted") << "failed" << "interrupted" << "interrupted";
        QTest::newRow("cancelled") << "cancelled" << "" << "cancelled";
    }
    void theStatusOfAThreadIsTheWordOfItsLastRun() {
        QFETCH(QString, status);
        QFETCH(QString, phase);
        QTEST(threadStatusOf(status, phase), "word");
    }

    // ---- the list ----

    void theListHoldsEveryThreadInItsDrawer() {
        Listed s(sample());
        QCOMPARE(s.api.callCount("listThreads"), 1);
        QCOMPARE(ids(s.list.reviewRows()), QStringList({"A"}));
        QCOMPARE(ids(s.list.reservedRows()), QStringList({"B"}));
        QCOMPARE(ids(s.list.routineRows()), QStringList({"N"}));
        QCOMPARE(ids(s.list.finishedRows()), QStringList({"C", "D"}));
        QCOMPARE(ids(s.list.runRows()), QStringList({"E"}));
        QVERIFY(!s.list.empty());
    }

    void aRowCarriesWhatTheCardShows() {
        ThreadItem local = card("L", "waiting", "awaiting_review", "P-diario", "local");
        local.localProgram = "codex";
        ThreadItem once = scheduled(card("S", "", "reserved"));
        once.awaitingActivation = true;
        FakeApiClient api;
        Workspace workspace;
        ThreadList list(&api, &workspace);
        list.setClock([] { return QDateTime::fromString("2026-12-06T15:00:00.000Z", Qt::ISODateWithMs); });
        api.setProjects(kProjects);
        api.setThreads({local, once, card("R", "failed", "finished", "P-notes", "run")});
        list.start();
        QTRY_VERIFY(list.loaded());
        QTRY_COMPARE(list.reviewRows().value(0).toMap().value("projectName").toString(), QString("diario"));

        const QVariantMap chat = list.reviewRows().value(0).toMap();
        QCOMPARE(chat.value("title").toString(), QString("Thread L"));
        QCOMPARE(chat.value("kind").toString(), QString("local"));
        QCOMPARE(chat.value("status").toString(), QString("waiting"));
        QCOMPARE(chat.value("situation").toString(), QString("awaiting_review"));
        QCOMPARE(chat.value("program").toString(), QString("codex"));
        QVERIFY(chat.value("openable").toBool());
        QVERIFY(chat.value("personal").toBool());
        QCOMPARE(chat.value("projectGlyph").toString(), QString("wave"));
        QVERIFY(!chat.value("scheduled").toBool());
        // 12:00Z is 09:00 in Sao Paulo, the day before the clock's.
        QCOMPARE(chat.value("when").toMap().value("distance").toInt(), -1);
        QCOMPARE(chat.value("when").toMap().value("time").toString(), QString("09:00"));

        const QVariantMap reminder = list.reservedRows().value(0).toMap();
        QVERIFY(reminder.value("scheduled").toBool());
        QVERIFY(reminder.value("awaitingActivation").toBool());
        QCOMPARE(reminder.value("status").toString(), QString());

        const QVariantMap run = list.finishedRows().value(0).toMap();
        QVERIFY(!run.value("openable").toBool()); // it has no conversation
        QCOMPARE(run.value("projectHue").toInt(), 301);
    }

    void theProjectsAreAskedAgainForOneTheListDoesNotKnowAndOnlyOnce() {
        Listed s(sample());
        QCOMPARE(s.api.callCount("listProjects"), 1);
        s.api.setProjects(kProjects + QList<Project>{{"P-new", "garden", false, "wave", 90}});
        s.api.setThreads({card("A", "completed", "awaiting_review", "P-new"), card("B", "completed", "awaiting_review", "P-gone")});
        s.list.refresh();
        QTRY_COMPARE(s.list.reviewRows().value(0).toMap().value("projectName").toString(), QString("garden"));
        QCOMPARE(s.list.reviewRows().value(1).toMap().value("projectName").toString(), QString());
        QCOMPARE(s.api.callCount("listProjects"), 2);
        s.list.refresh();
        QTRY_COMPARE(s.api.callCount("listThreads"), 3);
        QTest::qWait(20);
        QCOMPARE(s.api.callCount("listProjects"), 2); // P-gone is not asked for at every poll
    }

    void noThreadAtAllIsEmptyAndIsNotAFailedSearch() {
        FakeApiClient api;
        Workspace workspace;
        ThreadList list(&api, &workspace);
        QVERIFY(!list.empty());
        list.start();
        QTRY_VERIFY(list.loaded());
        QVERIFY(list.empty());
        QVERIFY(!list.noMatches());
    }

    // ---- search ----

    void aSearchFiltersByTitleAndByProjectName() {
        Listed s(sample());
        s.workspace.setSidebarSearch("QT");
        QCOMPARE(ids(s.list.reviewRows()), QStringList());
        QCOMPARE(ids(s.list.reservedRows()), QStringList({"B"}));
        s.workspace.setSidebarSearch("  diario ");
        QCOMPARE(ids(s.list.finishedRows()), QStringList({"C"}));
        s.workspace.setSidebarSearch("timeline");
        QCOMPARE(ids(s.list.reviewRows()), QStringList({"A"}));
        QCOMPARE(ids(s.list.finishedRows()), QStringList({"D"}));
        s.workspace.setSidebarSearch("");
        QCOMPARE(s.list.finishedRows().size(), 2);
    }

    void aSearchWithNoMatchSaysSoAndLeavesTheExecutionDrawerAlone() {
        Listed s(sample());
        s.workspace.setSidebarSearch("zzz");
        QVERIFY(s.list.noMatches());
        QVERIFY(!s.list.empty());
        QCOMPARE(s.list.runCount(), 1);
    }

    void drawersWithMatchesOpenThemselvesAndTheUsersChoiceComesBackWhenTheSearchClears() {
        Listed s(sample());
        QVERIFY(!s.list.reservedOpen() && !s.list.routinesOpen() && !s.list.finishedOpen());
        s.workspace.setSidebarSearch("qt"); // matches inside Reserved only
        QVERIFY(s.list.reservedOpen() && !s.list.routinesOpen() && !s.list.finishedOpen());
        s.workspace.setSidebarSearch("digest"); // Routines only
        QVERIFY(!s.list.reservedOpen() && s.list.routinesOpen() && !s.list.finishedOpen());
        s.workspace.setSidebarSearch("");
        QVERIFY(!s.list.reservedOpen() && !s.list.routinesOpen() && !s.list.finishedOpen());
        // A drawer the user opened stays open afterwards, one they did not stays closed.
        s.workspace.toggleDrawer("threads.finished");
        s.workspace.setSidebarSearch("qt");
        QVERIFY(s.list.reservedOpen());
        QVERIFY(!s.list.finishedOpen()); // no match there: closed while searching
        s.workspace.setSidebarSearch("");
        QVERIFY(s.list.finishedOpen());
        QVERIFY(!s.list.reservedOpen());
    }

    void openingADrawerIsAnnounced() {
        FakeApiClient api;
        Workspace workspace;
        ThreadList list(&api, &workspace);
        QSignalSpy spy(&list, &ThreadList::openChanged);
        workspace.toggleDrawer("threads.reserved");
        QVERIFY(list.reservedOpen());
        QCOMPARE(spy.count(), 1);
    }

    // ---- execution drawer ----

    void theExecutionDrawerShowsOneRowAndPlusNUntilExpanded() {
        Listed s({started(card("1", "running"), "2026-12-05T09:00:00.000Z"),
                  started(card("2", "queued", "awaiting_review", "P-notes", "run"), "2026-12-05T10:00:00.000Z"),
                  started(card("3", "preparing"), "2026-12-05T11:00:00.000Z")});
        QCOMPARE(s.list.runCount(), 3);
        QCOMPARE(ids(s.list.visibleRunRows()), QStringList({"3"}));
        QCOMPARE(s.list.runExtra(), 2);
        s.workspace.setExecDrawerExpanded(true);
        QCOMPARE(ids(s.list.visibleRunRows()), QStringList({"3", "2", "1"}));
        QCOMPARE(s.list.runExtra(), 0);
        QVERIFY(s.list.runRows().value(0).toMap().value("openable").toBool());
        QVERIFY(!s.list.runRows().value(1).toMap().value("openable").toBool());
        QCOMPARE(s.list.runRows().value(1).toMap().value("status").toString(), QString("queued"));
    }

    void aChatJustStartedStaysPreparingUntilTheListHasItByItsConversationId() {
        Listed s({});
        emit s.workspace.chatRunStarted("key-1", "Hello there", kProjects.first());
        emit s.workspace.chatRunIdentified("key-1", "01CONV-NEW");
        QCOMPARE(ids(s.list.visibleRunRows()), QStringList({"01CONV-NEW"}));
        QCOMPARE(s.list.visibleRunRows().value(0).toMap().value("status").toString(), QString("preparing"));
        s.api.setThreads({named(card("01CONV-NEW", "running"), "Hello there")});
        s.list.refresh();
        QTRY_COMPARE(s.list.visibleRunRows().value(0).toMap().value("status").toString(), QString("running"));
        QCOMPARE(s.list.runCount(), 1); // the card is the server's now, not a second one
    }

    // ---- polling ----

    void pollingIsThreeSecondsWithWorkRunningThirtyIdleAndNeverWhileInactive() {
        const ThreadList::Polling polling;
        QCOMPARE(ThreadList::pollIntervalMs(true, true, polling), 3000);
        QCOMPARE(ThreadList::pollIntervalMs(false, true, polling), 30000);
        QCOMPARE(ThreadList::pollIntervalMs(true, false, polling), 0);
        QCOMPARE(ThreadList::pollIntervalMs(false, false, polling), 0);
    }

    void theTimerFollowsWhatWasAnswered() {
        Listed s({card("A", "completed", "finished")});
        QCOMPARE(s.list.pollInterval(), 30000);
        QVERIFY(!s.list.anythingRunning());
        s.api.setThreads({card("A", "running")});
        s.list.refresh();
        QTRY_VERIFY(s.list.anythingRunning());
        QCOMPARE(s.list.pollInterval(), 3000);
        s.api.setThreads({card("A", "waiting")}); // stopped until the person answers
        s.list.refresh();
        QTRY_VERIFY(!s.list.anythingRunning());
        QCOMPARE(s.list.pollInterval(), 30000);
    }

    void aRunningThreadKeepsAskingAndTheRowsFollowTheServer() {
        FakeApiClient api;
        Workspace workspace;
        api.setThreads({card("A", "running")});
        ThreadList list(&api, &workspace);
        list.setPolling({20, 200});
        list.start();
        QTRY_COMPARE(list.runCount(), 1);
        api.setThreads({card("A", "completed")});
        QTRY_COMPARE(list.runCount(), 0);
        QCOMPARE(ids(list.reviewRows()), QStringList({"A"}));
        QTRY_VERIFY(api.callCount("listThreads") >= 3);
    }

    void aSkippedBeatWhileTheWindowIsInactiveAndAnAskOnActivation() {
        FakeApiClient api;
        Workspace workspace;
        api.setThreads({card("A", "running")});
        ThreadList list(&api, &workspace);
        list.setPolling({15, 15});
        list.start();
        QTRY_VERIFY(list.loaded());
        workspace.setWindowActive(false);
        QTest::qWait(60); // lets an answer in flight land
        const int paused = api.callCount("listThreads");
        QTest::qWait(120);
        QCOMPARE(api.callCount("listThreads"), paused);
        QCOMPARE(list.pollInterval(), 0);
        workspace.setWindowActive(true);
        QTRY_VERIFY(api.callCount("listThreads") > paused);
    }

    void aChangeFromTheChatRefreshesAtOnce() {
        Listed s({}); // 30 s idle: only the signal can explain a second call
        s.api.setThreads({card("N", "queued")});
        s.workspace.notifyTasksChanged();
        QTRY_COMPARE(s.list.runCount(), 1);
        QCOMPARE(s.api.callCount("listThreads"), 2);
    }

    void onlyOneQuestionIsOutAtATimeAndARequestMadeMeanwhileIsAskedAfter() {
        FakeApiClient api;
        Workspace workspace;
        ThreadList list(&api, &workspace);
        api.holdReplies(true);
        list.start();
        list.refresh();
        list.refresh();
        QCOMPARE(api.callCount("listThreads"), 1);
        api.holdReplies(false);
        QTRY_COMPARE(api.callCount("listThreads"), 2);
        QTest::qWait(30);
        QCOMPARE(api.callCount("listThreads"), 2); // two requests became one extra ask
    }

    void aFailedRefreshKeepsTheRowsAndSaysSo() {
        Listed s(sample());
        s.api.failNext("listThreads", {ApiError::Network, 0, 0, {}});
        s.list.refresh();
        QTRY_VERIFY(s.list.failed());
        QCOMPARE(s.list.reviewRows().size(), 1);
        QCOMPARE(s.list.runCount(), 1);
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
        api.setThreads(sample());
        ThreadList list(&api, &workspace, &session);
        QCOMPARE(api.callCount("listThreads"), 0);
        store.put({"a", "r", "01USER00000000000000000000", "me@x.io", "Me", session.baseUrl()});
        session.restore();
        QTRY_VERIFY(list.loaded());
        QCOMPARE(list.reviewRows().size(), 1);
        session.logout();
        QTRY_VERIFY(!list.loaded());
        QCOMPARE(list.reviewRows().size(), 0);
        QCOMPARE(list.runCount(), 0);
    }

    // ---- changing the situation ----

    void aChangeOfSituationMovesTheThreadAtOnceAndTellsTheServer() {
        Listed s(sample());
        s.list.setSituation("A", "reserved");
        QCOMPARE(ids(s.list.reviewRows()), QStringList());
        QCOMPARE(ids(s.list.reservedRows()), QStringList({"A", "B"}));
        QTRY_COMPARE(s.api.situationOf("A"), QString("reserved"));
        QTRY_COMPARE(s.api.callCount("listThreads"), 2); // and asks for the list again
        QTest::qWait(20);
        QCOMPARE(ids(s.list.reservedRows()), QStringList({"A", "B"}));
        QVERIFY(!s.list.changeFailed());
        // And back, from the drawer.
        s.list.setSituation("A", "awaiting_review");
        QCOMPARE(ids(s.list.reviewRows()), QStringList({"A"}));
        QTRY_COMPARE(s.api.situationOf("A"), QString("awaiting_review"));
    }

    void aListAskedBeforeTheChangeDoesNotPutTheThreadBack() {
        Listed s(sample());
        s.api.holdReplies(true);
        s.list.refresh(); // on its way, with the old situation
        s.list.setSituation("A", "finished");
        const auto finished = [&s] { return ids(s.list.finishedRows()).contains("A"); };
        QVERIFY(finished());
        QSignalSpy rows(&s.list, &ThreadList::rowsChanged);
        bool wentBack = false;
        connect(&s.list, &ThreadList::rowsChanged, this, [&] { wentBack = wentBack || !finished(); });
        s.api.holdReplies(false);
        QTRY_COMPARE(s.api.situationOf("A"), QString("finished"));
        QTest::qWait(20);
        QVERIFY(finished());
        QVERIFY(!wentBack);
    }

    void aRefusedChangeGoesBackAndSaysSo() {
        Listed s(sample());
        s.api.failNext("setThreadSituation", {ApiError::Network, 0, 0, {}});
        s.list.setSituation("A", "finished");
        QVERIFY(ids(s.list.finishedRows()).contains("A"));
        QTRY_VERIFY(s.list.changeFailed());
        QCOMPARE(ids(s.list.reviewRows()), QStringList({"A"}));
        QCOMPARE(s.api.situationOf("A"), QString("awaiting_review"));
        s.list.setSituation("A", "reserved"); // the next try clears the word
        QVERIFY(!s.list.changeFailed());
        QTRY_COMPARE(s.api.situationOf("A"), QString("reserved"));
    }

    void ofTwoQuickChangesTheLastOneStands() {
        Listed s(sample());
        s.api.holdReplies(true);
        s.list.setSituation("A", "reserved");
        s.list.setSituation("A", "finished");
        QCOMPARE(s.api.callCount("setThreadSituation"), 1);
        s.api.holdReplies(false);
        QTRY_COMPARE(s.api.situationOf("A"), QString("finished"));
        QTest::qWait(20);
        QCOMPARE(s.api.callCount("setThreadSituation"), 2);
        QVERIFY(ids(s.list.finishedRows()).contains("A"));
    }

    void onlyAThreadThatIsStillAndHasNoScheduleCanChange() {
        Listed s(sample());
        QCOMPARE(s.list.changeableSituation("A"), QString("awaiting_review"));
        QCOMPARE(s.list.changeableSituation("N"), QString()); // a routine: the server moves it
        QCOMPARE(s.list.changeableSituation("E"), QString()); // in progress
        QCOMPARE(s.list.changeableSituation("gone"), QString());
        s.list.setSituation("N", "finished");
        s.list.setSituation("E", "finished");
        s.list.setSituation("A", "routines");        // not a choice of the person
        s.list.setSituation("A", "awaiting_review"); // the one it has
        QCOMPARE(s.api.callCount("setThreadSituation"), 0);
    }

    // ---- the real client ----

    void theHttpClientReadsTheThreadsOfTheContract() {
        testsupport::HttpStub server;
        server.setHandler([](const testsupport::HttpStub::Request &) {
            return testsupport::HttpStub::Response{200, R"({"items":[
              {"id":"01CONV-A","kind":"chat","projectId":"P1","title":"Plan the move","situation":"awaiting_review",
               "status":"awaiting_user","phase":null,"runCount":2,
               "lastRun":{"id":"01RUN-A","kind":"agent","status":"awaiting_user","phase":null,
                          "createdAt":"2026-12-05T03:11:00.000Z","finishedAt":null},
               "schedule":null,"createdAt":"2026-12-05T03:10:00.000Z","updatedAt":"2026-12-05T03:12:00.000Z","unknownField":1},
              {"id":"01CONV-L","kind":"local","projectId":"P2","title":"Local one","situation":"finished",
               "status":"failed","phase":"interrupted","local":{"program":"claude","machineId":null},
               "schedule":null,"createdAt":"2026-12-05T04:00:00.000Z","updatedAt":"2026-12-05T04:00:00.000Z"},
              {"id":"01SCHED-R","kind":"routine","projectId":"P2","title":null,"situation":"routines",
               "status":null,"phase":null,"lastRun":null,"runCount":0,
               "schedule":{"mode":"repeat","nextRunAt":null,"awaitingActivation":true},
               "createdAt":"2026-12-05T05:00:00.000Z","updatedAt":"2026-12-05T05:00:00.000Z"}
            ],"nextCursor":null})", {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "u", "e", "n", server.url()});
        std::optional<ApiReply<QList<ThreadItem>>> reply;
        client.listThreads([&](const ApiReply<QList<ThreadItem>> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(reply->ok());
        QCOMPARE(server.requests().size(), 1); // no more pages: nothing else to ask
        QCOMPARE(server.requests().first().path, QByteArray("/api/threads?limit=100"));
        QCOMPARE(reply->value.size(), 3);
        const ThreadItem &chat = reply->value[0];
        QCOMPARE(chat.id, QString("01CONV-A"));
        QCOMPARE(chat.title, QString("Plan the move"));
        QCOMPARE(chat.situation, QString("awaiting_review"));
        QCOMPARE(chat.status, QString("waiting"));
        QCOMPARE(chat.projectId, QString("P1"));
        QCOMPARE(chat.startedAt, QString("2026-12-05T03:11:00.000Z"));
        QVERIFY(chat.isConversation() && !chat.scheduled);
        const ThreadItem &local = reply->value[1];
        QCOMPARE(local.status, QString("interrupted"));
        QCOMPARE(local.localProgram, QString("claude"));
        QVERIFY(local.isConversation());
        const ThreadItem &routine = reply->value[2];
        QCOMPARE(routine.title, QString());
        QCOMPARE(routine.status, QString());
        QVERIFY(routine.scheduled && routine.awaitingActivation && !routine.isConversation());
    }

    void theHttpClientAsksForEverySituationButFinishedWhenTheFirstPageIsNotAll() {
        testsupport::HttpStub server;
        server.setHandler([](const testsupport::HttpStub::Request &request) {
            const auto item = [](const QString &id, const QString &situation) {
                return QJsonObject{{"id", id}, {"kind", "chat"}, {"projectId", "P1"}, {"title", "T"}, {"situation", situation},
                                   {"status", "succeeded"}, {"updatedAt", "2026-12-05T03:12:00.000Z"}};
            };
            QJsonArray items{item("new", "finished"), item("kept", "reserved")};
            if (request.path.contains("situation=awaiting_review"))
                items = {item("forgotten", "awaiting_review")};
            else if (request.path.contains("situation=reserved"))
                items = {item("kept", "reserved"), item("old", "reserved")};
            else if (request.path.contains("situation=routines"))
                items = {item("daily", "routines")};
            return testsupport::HttpStub::Response{200, QJsonDocument(QJsonObject{{"items", items}, {"nextCursor", "more"}}).toJson(), {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "u", "e", "n", server.url()});
        std::optional<ApiReply<QList<ThreadItem>>> reply;
        client.listThreads([&](const ApiReply<QList<ThreadItem>> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QStringList got;
        for (const ThreadItem &item : reply->value)
            got << item.id;
        QCOMPARE(got, QStringList({"new", "kept", "forgotten", "old", "daily"}));
        QCOMPARE(server.requests().size(), 4);
    }

    void theHttpClientPutsTheSituationOfAThread() {
        testsupport::HttpStub server;
        server.setHandler([](const testsupport::HttpStub::Request &) {
            return testsupport::HttpStub::Response{200, "{}", {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "u", "e", "n", server.url()});
        std::optional<ApiReply<Unit>> reply;
        client.setThreadSituation("local/1", "finished", [&](const ApiReply<Unit> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(reply->ok());
        QCOMPARE(server.requests().first().method, QByteArray("PUT"));
        QCOMPARE(server.requests().first().path, QByteArray("/api/threads/local%2F1/situation"));
        QCOMPARE(QJsonDocument::fromJson(server.requests().first().body).object(), QJsonObject({{"situation", "finished"}}));
    }

    void aFailingListIsReportedWithTheServersError() {
        testsupport::HttpStub server;
        server.setHandler([](const testsupport::HttpStub::Request &) {
            return testsupport::HttpStub::Response{503, {}, {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "u", "e", "n", server.url()});
        std::optional<ApiReply<QList<ThreadItem>>> reply;
        client.listThreads([&](const ApiReply<QList<ThreadItem>> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QCOMPARE(reply->error.kind, ApiError::Unavailable);
        QVERIFY(reply->value.isEmpty());
    }
};

QTEST_MAIN(ThreadListTests)
#include "threadlist_tests.moc"
