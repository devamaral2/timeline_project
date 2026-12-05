#include <QSignalSpy>
#include <QtTest>

#include "agenda.h"
#include "artifactlist.h"
#include "fakeapiclient.h"
#include "httpapiclient.h"
#include "testsupport.h"
#include "workspace.h"

using testsupport::HttpStub;

namespace {

// 10:00 in America/Sao_Paulo (UTC-3, no daylight saving time since 2019).
QDateTime morning() {
    return QDateTime(QDate(2026, 12, 5), QTime(13, 0), QTimeZone::UTC);
}

TaskItem block(const QString &id, const QString &name, const QString &start, const QString &finish,
               const QString &kind = "common", const QString &project = "timeline_project") {
    TaskItem item;
    item.id = id;
    item.actor = kind == "chat" ? "agent" : "human";
    item.kind = kind;
    item.status = kind == "chat" ? "completed" : "todo";
    item.name = name;
    item.projectName = project;
    item.personal = project == "diario";
    item.startedAt = start;
    item.estimatedFinishAt = finish;
    return item;
}

// Today's blocks (Sao Paulo times in the comments), seeded out of order.
QList<TaskItem> sampleBlocks() {
    return {block("B", "Plan the migration", "2026-12-05T14:00:00.000Z", "2026-12-05T15:00:00.000Z", "chat"),
            block("A", "Write the spec", "2026-12-05T12:30:00.000Z", "2026-12-05T13:30:00.000Z"), // 09:30-10:30
            block("G", "Gym", "2026-12-05T09:00:00.000Z", "2026-12-05T10:00:00.000Z", "common", "diario"), // 06:00-07:00
            block("Y", "Yesterday night", "2026-12-05T01:00:00.000Z", "2026-12-05T02:00:00.000Z"), // Dec 4 22:00
            block("R", "Pay the rent", "2026-12-05T03:00:00.000Z", {})}; // 00:00: a day without hour
}

QStringList ids(const QVariantList &rows) {
    QStringList list;
    for (const QVariant &row : rows)
        list << row.toMap().value("id").toString();
    return list;
}

QVariantMap rowOf(const QVariantList &rows, const QString &id) {
    for (const QVariant &row : rows)
        if (row.toMap().value("id").toString() == id)
            return row.toMap();
    return {};
}

Artifact artifact(const QString &id, const QString &name, const QString &type, const QString &body,
                  const QString &project = "timeline_project") {
    Artifact item;
    item.id = id;
    item.name = name;
    item.type = type;
    item.body = body;
    item.projectName = project;
    item.personal = project == "diario";
    return item;
}

} // namespace

// The Agenda and Artifacts modes of the left bar: what is asked of the server
// and what the lists make of the answers.
class SidebarModesTests : public QObject {
    Q_OBJECT

    // An agenda on the fake server with a fixed clock, already started.
    struct AgendaFixture {
        FakeApiClient api;
        Workspace workspace;
        Agenda agenda;
        AgendaFixture(const QList<TaskItem> &blocks = sampleBlocks()) : agenda(&api, &workspace) {
            api.setAgendaBlocks(blocks);
            agenda.setClock([] { return morning(); });
            agenda.start();
        }
    };

    struct ArtifactFixture {
        FakeApiClient api;
        Workspace workspace;
        ArtifactList artifacts;
        ArtifactFixture(const QList<Artifact> &list) : artifacts(&api, &workspace) {
            api.setArtifacts(list);
            artifacts.start();
        }
    };

private slots:
    // ---- Agenda ----

    void theDayIsTheCivilDayInSaoPauloFromMidnightToTheMillisecondBeforeTheNext() {
        const auto window = Agenda::dayWindow(QDate(2026, 12, 5));
        QCOMPARE(window.first, QString("2026-12-05T03:00:00.000Z"));
        QCOMPARE(window.second, QString("2026-12-06T02:59:59.999Z"));
        // 23:30 in Sao Paulo is already the next day in UTC, but still today there.
        QCOMPARE(Agenda::dayOf(QDateTime(QDate(2026, 12, 6), QTime(2, 30), QTimeZone::UTC)), QDate(2026, 12, 5));
        QCOMPARE(Agenda::dayOf(QDateTime(QDate(2026, 12, 6), QTime(3, 0), QTimeZone::UTC)), QDate(2026, 12, 6));
    }

    void anAgendaRequestFollowsTheCursorUntilItIsGone() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) -> HttpStub::Response {
            if (!request.path.contains("cursor="))
                return {200,
                        R"({"items":[{"id":"01A","kind":"common","name":"First","startedAt":"2026-12-05T12:00:00.000Z",
                            "estimatedFinishAt":"2026-12-05T13:00:00.000Z","project":{"id":"P","name":"diario","personal":true}}],
                            "nextCursor":"abc/123"})",
                        {}};
            return {200, R"({"items":[{"id":"01B","kind":"chat","name":"Second","startedAt":"2026-12-05T14:00:00.000Z"}]})", {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "u", "e", "n", server.url()});
        std::optional<ApiReply<QList<TaskItem>>> reply;
        client.agendaBlocks("2026-12-05T03:00:00.000Z", "2026-12-06T02:59:59.999Z",
                            [&](const ApiReply<QList<TaskItem>> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(reply->ok());
        QCOMPARE(server.requests().size(), 2);
        const QByteArray first = server.requests()[0].path;
        QVERIFY2(first.startsWith("/api/tasks?"), first.constData());
        QVERIFY(first.contains("from=2026-12-05T03%3A00%3A00.000Z"));
        QVERIFY(first.contains("to=2026-12-06T02%3A59%3A59.999Z"));
        QVERIFY(!first.contains("cursor="));
        QVERIFY(server.requests()[1].path.contains("cursor=abc%2F123"));
        QCOMPARE(reply->value.size(), 2);
        QCOMPARE(reply->value[0].id, QString("01A"));
        QCOMPARE(reply->value[0].estimatedFinishAt, QString("2026-12-05T13:00:00.000Z"));
        QVERIFY(reply->value[0].personal);
        QCOMPARE(reply->value[1].kind, QString("chat"));
    }

    void aFailedPageFailsTheWholeRequest() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) -> HttpStub::Response {
            if (!request.path.contains("cursor="))
                return {200, R"({"items":[{"id":"01A","name":"First"}],"nextCursor":"n"})", {}};
            return {503, R"({"error":"down"})", {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "u", "e", "n", server.url()});
        std::optional<ApiReply<QList<TaskItem>>> reply;
        client.agendaBlocks("a", "b", [&](const ApiReply<QList<TaskItem>> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(!reply->ok());
        QCOMPARE(reply->error.kind, ApiError::Unavailable);
    }

    void theAgendaAsksForTodayAndListsTheBlocksOldestFirst() {
        AgendaFixture f;
        QTRY_VERIFY(f.agenda.loaded());
        QCOMPARE(f.api.calls().last().method, QString("agendaBlocks"));
        QCOMPARE(f.api.calls().last().args.value("from").toString(), QString("2026-12-05T03:00:00.000Z"));
        QCOMPARE(f.api.calls().last().args.value("to").toString(), QString("2026-12-06T02:59:59.999Z"));
        // The server answers newest first and yesterday's block is out of the window.
        QCOMPARE(ids(f.agenda.rows()), QStringList({"R", "G", "A", "B"}));
        QVERIFY(!f.agenda.empty());
    }

    void aBlockShowsItsTimeRangeInSaoPauloAndADayWithoutHourHasNone() {
        AgendaFixture f;
        QTRY_VERIFY(f.agenda.loaded());
        const QVariantMap spec = rowOf(f.agenda.rows(), "A");
        QCOMPARE(spec.value("start").toString(), QString("09:30"));
        QCOMPARE(spec.value("end").toString(), QString("10:30"));
        QCOMPARE(spec.value("range").toString(), QString("09:30 – 10:30"));
        QCOMPARE(spec.value("projectName").toString(), QString("timeline_project"));
        QVERIFY(!spec.value("allDay").toBool());
        const QVariantMap rent = rowOf(f.agenda.rows(), "R");
        QVERIFY(rent.value("allDay").toBool());
        QCOMPARE(rent.value("range").toString(), QString());
        QVERIFY(rowOf(f.agenda.rows(), "G").value("personal").toBool());
    }

    void theCurrentBlockIsTheOneRunningNow() {
        AgendaFixture f;
        QTRY_VERIFY(f.agenda.loaded());
        QCOMPARE(f.agenda.rows().size(), 4);
        for (const QVariant &row : f.agenda.rows())
            QCOMPARE(row.toMap().value("current").toBool(), row.toMap().value("id").toString() == "A");
    }

    void aBlockIsCurrentFromItsStartUntilJustBeforeItsFinish() {
        const QDateTime start(QDate(2026, 12, 5), QTime(12, 30), QTimeZone::UTC);
        const QString from = "2026-12-05T12:30:00.000Z", to = "2026-12-05T13:30:00.000Z";
        QVERIFY(!Agenda::isCurrent(from, to, start.addMSecs(-1)));
        QVERIFY(Agenda::isCurrent(from, to, start));
        QVERIFY(Agenda::isCurrent(from, to, start.addSecs(3599)));
        QVERIFY(!Agenda::isCurrent(from, to, start.addSecs(3600))); // the finish is exclusive
        QVERIFY(!Agenda::isCurrent(from, {}, start)); // no end: nothing to be "inside"
    }

    void theHighlightMovesWithTheClockWithoutAskingTheServerAgain() {
        FakeApiClient api;
        Workspace workspace;
        Agenda agenda(&api, &workspace);
        QDateTime now = morning();
        api.setAgendaBlocks(sampleBlocks());
        agenda.setClock([&now] { return now; });
        agenda.start();
        QTRY_VERIFY(agenda.loaded());
        QVERIFY(rowOf(agenda.rows(), "A").value("current").toBool());
        now = QDateTime(QDate(2026, 12, 5), QTime(14, 30), QTimeZone::UTC); // 11:30
        agenda.tick();
        QVERIFY(!rowOf(agenda.rows(), "A").value("current").toBool());
        QVERIFY(rowOf(agenda.rows(), "B").value("current").toBool());
        QCOMPARE(api.callCount("agendaBlocks"), 1);
    }

    void aNewDayAsksForTheNewDay() {
        FakeApiClient api;
        Workspace workspace;
        Agenda agenda(&api, &workspace);
        QDateTime now = morning();
        agenda.setClock([&now] { return now; });
        agenda.start();
        QTRY_VERIFY(agenda.loaded());
        now = QDateTime(QDate(2026, 12, 6), QTime(3, 5), QTimeZone::UTC); // just after midnight in Sao Paulo
        agenda.tick();
        QTRY_COMPARE(api.callCount("agendaBlocks"), 2);
        QCOMPARE(api.calls().last().args.value("from").toString(), QString("2026-12-06T03:00:00.000Z"));
    }

    void searchingFiltersByTitleAndProjectName() {
        AgendaFixture f;
        QTRY_VERIFY(f.agenda.loaded());
        f.workspace.setSidebarSearch("MIGRATION");
        QCOMPARE(ids(f.agenda.rows()), QStringList({"B"}));
        f.workspace.setSidebarSearch("diario");
        QCOMPARE(ids(f.agenda.rows()), QStringList({"G"}));
        QVERIFY(!f.agenda.noMatches());
        f.workspace.setSidebarSearch("zzz");
        QVERIFY(f.agenda.rows().isEmpty());
        QVERIFY(f.agenda.noMatches());
        QVERIFY(!f.agenda.empty());
        f.workspace.setSidebarSearch("");
        QCOMPARE(f.agenda.rows().size(), 4);
    }

    void aDayWithNoBlocksIsEmpty() {
        AgendaFixture f{QList<TaskItem>()};
        QTRY_VERIFY(f.agenda.loaded());
        QVERIFY(f.agenda.empty());
        QVERIFY(!f.agenda.noMatches());
    }

    void theAgendaStopsAskingWhileTheWindowIsInactiveAndAsksAtOnceOnReturn() {
        AgendaFixture f;
        f.agenda.setPollMs(15);
        QTRY_VERIFY(f.agenda.loaded());
        f.agenda.start(); // restarts the timer at 15 ms
        f.workspace.setWindowActive(false);
        QTest::qWait(60); // lets an answer in flight land
        const int paused = f.api.callCount("agendaBlocks");
        QTest::qWait(120);
        QCOMPARE(f.api.callCount("agendaBlocks"), paused);
        f.workspace.setWindowActive(true);
        QTRY_VERIFY(f.api.callCount("agendaBlocks") > paused);
    }

    void aFailedRefreshKeepsTheBlocksAndSaysSo() {
        AgendaFixture f;
        QTRY_VERIFY(f.agenda.loaded());
        f.api.failNext("agendaBlocks", {ApiError::Network, 0, 0, "down"});
        f.agenda.refresh();
        QTRY_VERIFY(f.agenda.failed());
        QCOMPARE(f.agenda.rows().size(), 4);
        f.agenda.refresh();
        QTRY_VERIFY(!f.agenda.failed());
    }

    void aBlockThatIsAChatTaskOpensItsConversation() {
        AgendaFixture f;
        QSignalSpy spy(&f.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(f.agenda.loaded());
        QVERIFY(rowOf(f.agenda.rows(), "B").value("linked").toBool());
        QVERIFY(!rowOf(f.agenda.rows(), "A").value("linked").toBool());
        f.agenda.open("B");
        QCOMPARE(spy.count(), 1);
        QCOMPARE(spy.last().at(0).toString(), QString("B"));
        QCOMPARE(spy.last().at(1).toString(), QString("Plan the migration"));
        QCOMPARE(f.api.callCount("taskRequests"), 0);
    }

    void anotherBlockOpensTheFirstChatThatMadeIt() {
        AgendaFixture f;
        f.api.setTaskRequests("A", {{"R-step", "A step", "request"}, {"CHAT-1", "Draft the spec", "chat"}, {"CHAT-2", "Later", "chat"}});
        QSignalSpy spy(&f.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(f.agenda.loaded());
        f.agenda.open("A");
        QTRY_COMPARE(spy.count(), 1);
        QCOMPARE(spy.last().at(0).toString(), QString("CHAT-1"));
        QCOMPARE(spy.last().at(1).toString(), QString("Draft the spec"));
        QCOMPARE(f.api.calls().last().args.value("id").toString(), QString("A"));
    }

    void aBlockNoChatMadeOpensNothing() {
        AgendaFixture f;
        f.api.setTaskRequests("A", {{"R-step", "A step", "request"}});
        QSignalSpy spy(&f.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(f.agenda.loaded());
        f.agenda.open("A");
        QTRY_COMPARE(f.api.callCount("taskRequests"), 1);
        f.agenda.open("G"); // no requests seeded at all
        QTRY_COMPARE(f.api.callCount("taskRequests"), 2);
        QTest::qWait(50);
        QCOMPARE(spy.count(), 0);
    }

    void aTaskChangeAsksTheAgendaAgain() {
        AgendaFixture f;
        QTRY_VERIFY(f.agenda.loaded());
        f.workspace.notifyTasksChanged();
        QTRY_COMPARE(f.api.callCount("agendaBlocks"), 2);
    }

    void stoppingForgetsTheBlocks() {
        AgendaFixture f;
        QTRY_VERIFY(f.agenda.loaded());
        f.agenda.stop();
        QVERIFY(f.agenda.rows().isEmpty());
        QVERIFY(!f.agenda.loaded());
    }

    // ---- Artifacts ----

    void anArtifactRequestAsksForFiftyAndReadsTheBodyAndTheProject() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &) -> HttpStub::Response {
            return {200,
                    R"([{"id":"01A","name":"Resumo do e-mail X","type":"email_summary","schemaVersion":1,
                         "data":{"body":"# Hello\n\nSome text"},"project":{"id":"P","name":"diario","personal":true},
                         "updatedAt":"2026-12-05T10:00:00.000Z","unknown":1},
                        {"id":"01B","name":"Lunch","type":"food","data":{"kcal":500},"project":{"id":"Q","name":"casa"}}])",
                    {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "u", "e", "n", server.url()});
        std::optional<ApiReply<QList<Artifact>>> reply;
        client.artifacts(50, [&](const ApiReply<QList<Artifact>> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(reply->ok());
        QCOMPARE(server.requests().first().path, QByteArray("/api/artifacts?limit=50"));
        QCOMPARE(reply->value.size(), 2);
        QCOMPARE(reply->value[0].name, QString("Resumo do e-mail X"));
        QCOMPARE(reply->value[0].type, QString("email_summary"));
        QCOMPARE(reply->value[0].body, QString("# Hello\n\nSome text"));
        QVERIFY(reply->value[0].personal);
        QCOMPARE(reply->value[1].body, QString()); // structured data has no body
        QCOMPARE(reply->value[1].projectName, QString("casa"));
    }

    void aSnippetIsPlainTextWithTheMarkdownStrippedAndOnOneLine() {
        const QString body = "# The title\n\nSome **bold** and _soft_ text with a [link](http://x.io/a) and `code`.\n\n"
                             "- first item\n- second item\n\n> quoted line\n\n```js\nconst hidden = 1;\n```\n\n![an image](http://x.io/i.png)\nThe end";
        QCOMPARE(ArtifactList::snippetOf(body, 500),
                 QString("The title Some bold and soft text with a link and code. first item second item quoted line The end"));
    }

    void aLongSnippetIsCutWithAnEllipsis() {
        const QString snippet = ArtifactList::snippetOf(QString("word ").repeated(100), 40);
        QVERIFY(snippet.endsWith(QString::fromUtf8("\u2026")));
        QVERIFY(snippet.size() <= 41);
        QVERIFY(!snippet.contains("  "));
        QCOMPARE(ArtifactList::snippetOf("short", 40), QString("short"));
        QCOMPARE(ArtifactList::snippetOf({}, 40), QString());
    }

    void theArtifactsListKeepsTheServersOrderAndNamesEachOne() {
        ArtifactFixture f({artifact("2", "Second note", "text", "Body **two**", "diario"),
                           artifact("1", "First summary", "email_summary", "Body one"),
                           artifact("3", "Meal", "food", {})});
        QTRY_VERIFY(f.artifacts.loaded());
        QCOMPARE(f.api.calls().last().method, QString("artifacts"));
        QCOMPARE(f.api.calls().last().args.value("limit").toInt(), 50);
        QCOMPARE(ids(f.artifacts.rows()), QStringList({"2", "1", "3"}));
        const QVariantMap note = rowOf(f.artifacts.rows(), "2");
        QCOMPARE(note.value("title").toString(), QString("Second note"));
        QCOMPARE(note.value("type").toString(), QString("text"));
        QCOMPARE(note.value("projectName").toString(), QString("diario"));
        QVERIFY(note.value("personal").toBool());
        QCOMPARE(note.value("snippet").toString(), QString("Body two"));
        QCOMPARE(rowOf(f.artifacts.rows(), "3").value("snippet").toString(), QString());
        QVERIFY(!f.artifacts.empty());
    }

    void searchingFiltersArtifactsByTitleProjectAndSnippet() {
        ArtifactFixture f({artifact("1", "Router notes", "text", "Firmware is old", "omarchy-notes"),
                           artifact("2", "Weekly plan", "text", "Call the router vendor", "diario"),
                           artifact("3", "Lunch", "food", {}, "casa")});
        QTRY_VERIFY(f.artifacts.loaded());
        f.workspace.setSidebarSearch("ROUTER");
        QCOMPARE(ids(f.artifacts.rows()), QStringList({"1", "2"})); // a title and a snippet
        f.workspace.setSidebarSearch("casa");
        QCOMPARE(ids(f.artifacts.rows()), QStringList({"3"}));
        f.workspace.setSidebarSearch("nothing like this");
        QVERIFY(f.artifacts.rows().isEmpty());
        QVERIFY(f.artifacts.noMatches());
        f.workspace.setSidebarSearch("");
        QCOMPARE(f.artifacts.rows().size(), 3);
    }

    void theArtifactListStopsAskingWhileTheWindowIsInactiveAndAsksAtOnceOnReturn() {
        ArtifactFixture f({artifact("1", "Router notes", "text", "Firmware", "omarchy-notes")});
        QTRY_VERIFY(f.artifacts.loaded());
        f.artifacts.setPollMs(15);
        f.workspace.setSidebarMode("artifacts");
        f.artifacts.start(); // restarts the timer at 15 ms
        QTRY_VERIFY(f.api.callCount("artifacts") >= 4); // it polls while active
        f.workspace.setWindowActive(false);
        QTest::qWait(60);
        const int paused = f.api.callCount("artifacts");
        QTest::qWait(120);
        QCOMPARE(f.api.callCount("artifacts"), paused);
        f.workspace.setWindowActive(true);
        QTRY_VERIFY(f.api.callCount("artifacts") > paused);
    }

    void noArtifactsIsEmpty() {
        ArtifactFixture f{QList<Artifact>()};
        QTRY_VERIFY(f.artifacts.loaded());
        QVERIFY(f.artifacts.empty());
        QVERIFY(!f.artifacts.noMatches());
    }

    void aFailedArtifactRefreshKeepsTheRows() {
        ArtifactFixture f({artifact("1", "Note", "text", "x")});
        QTRY_VERIFY(f.artifacts.loaded());
        f.api.failNext("artifacts", {ApiError::Unavailable, 503, 0, {}});
        f.artifacts.refresh();
        QTRY_VERIFY(f.artifacts.failed());
        QCOMPARE(f.artifacts.rows().size(), 1);
    }

    void openingTheArtifactsModeAsksAgainAndSoDoesATaskChange() {
        ArtifactFixture f({artifact("1", "Note", "text", "x")});
        QTRY_VERIFY(f.artifacts.loaded());
        f.workspace.setSidebarMode("artifacts");
        QTRY_COMPARE(f.api.callCount("artifacts"), 2);
        f.workspace.notifyTasksChanged();
        QTRY_COMPARE(f.api.callCount("artifacts"), 3);
    }
};

QTEST_MAIN(SidebarModesTests)
#include "sidebar_modes_tests.moc"
