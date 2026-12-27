#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

namespace {

// 10:00 in America/Sao_Paulo.
QDateTime morning() {
    return QDateTime(QDate(2026, 12, 5), QTime(13, 0), QTimeZone::utc());
}

TaskItem block(const QString &id, const QString &name, const QString &start, const QString &finish,
               const QString &kind = "common", const QString &project = "timeline_project") {
    TaskItem item;
    item.id = id;
    item.kind = kind;
    item.status = kind == "chat" ? "completed" : "todo";
    item.name = name;
    item.projectName = project;
    item.personal = project == "diario";
    item.startedAt = start;
    item.estimatedFinishAt = finish;
    return item;
}

QList<TaskItem> blocks() {
    return {block("B", "Plan the migration", "2026-12-05T14:00:00.000Z", "2026-12-05T15:00:00.000Z", "chat", "omarchy-notes"),
            block("A", "Write the spec", "2026-12-05T12:30:00.000Z", "2026-12-05T13:30:00.000Z"), // 09:30-10:30, current
            block("G", "Gym", "2026-12-05T09:00:00.000Z", "2026-12-05T10:00:00.000Z", "common", "diario"),
            block("R", "Pay the rent", "2026-12-05T03:00:00.000Z", {})};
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

QList<Artifact> artifacts() {
    return {artifact("N1", "Router notes", "text", "# Router\n\nThe **firmware** is old.", "omarchy-notes"),
            artifact("E1", "Resumo do e-mail", "email_summary", "Three replies are waiting.", "diario"),
            artifact("M1", "Lunch", "food", {}, "casa")};
}

ThreadItem running(const QString &id, const QString &title) {
    ThreadItem item;
    item.id = id;
    item.kind = "chat";
    item.title = title;
    item.status = "running";
    item.startedAt = "2026-12-05T13:00:00.000Z";
    return item;
}

// On screen and given its place by the layout (which happens a frame after an
// item appears: clicking before that hits the corner of the window).
bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

void collectTexts(QQuickItem *item, QStringList *texts) {
    if (!item || !item->isVisible())
        return;
    if (qstrcmp(item->metaObject()->className(), "QQuickText") == 0)
        *texts << item->property("text").toString();
    for (QQuickItem *child : item->childItems())
        collectTexts(child, texts);
}

QStringList textsOf(const Harness &h, const QString &name) {
    QStringList texts;
    collectTexts(h.find(name), &texts);
    return texts;
}

} // namespace

// The left bar's modes in the real window on the fake server.
class SidebarModesUiTests : public QObject {
    Q_OBJECT

    struct Open {
        Harness h;
        explicit Open(const QList<TaskItem> &agenda = blocks(), const QList<Artifact> &list = artifacts(),
                      const QList<ThreadItem> &threads = {running("RUN", "Draft the weekly review")}) {
            h.api.setAgendaBlocks(agenda);
            h.api.setArtifacts(list);
            h.api.setThreads(threads);
            h.api.setTaskRequests("A", {{"CHAT-A", "Draft the spec", "chat"}});
            h.agenda.setClock([] { return morning(); });
            QVERIFY(h.load());
            QVERIFY(h.signIn());
            QTRY_VERIFY(h.agenda.loaded());
            QTRY_VERIFY(h.artifacts.loaded());
            QTRY_VERIFY(h.threads.loaded());
            QTRY_VERIFY(h.tasks.loaded());
        }
    };

    static void openSearch(Harness &h, const QString &text) {
        h.click(h.find("sidebarSearchButton"));
        QTRY_VERIFY(laidOut(h, "sidebarSearch"));
        h.click(h.find("sidebarSearch"));
        h.type(text);
        QTRY_COMPARE(h.workspace.sidebarSearch(), text);
    }

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    // ---- The mode switch ----

    void clickingTheModesSwitchesTheTitleAndTheList() {
        Open o;
        QCOMPARE(o.h.find("sidebarModeLabel")->property("text").toString(), QString("Threads"));
        QVERIFY(o.h.shown("threadsView"));
        o.h.click(o.h.find("modeAgenda"));
        QCOMPARE(o.h.workspace.sidebarMode(), QString("agenda"));
        QCOMPARE(o.h.find("sidebarModeLabel")->property("text").toString(), QString("Agenda"));
        QTRY_VERIFY(o.h.shown("agendaView"));
        QVERIFY(!o.h.shown("threadsView"));
        QVERIFY(!o.h.shown("tasksView"));
        QVERIFY(!o.h.shown("artifactsView"));
        o.h.click(o.h.find("modeArtifacts"));
        QCOMPARE(o.h.find("sidebarModeLabel")->property("text").toString(), QString("Artifacts"));
        QTRY_VERIFY(o.h.shown("artifactsView"));
        QVERIFY(!o.h.shown("agendaView"));
        o.h.click(o.h.find("modeTasks"));
        QCOMPARE(o.h.find("sidebarModeLabel")->property("text").toString(), QString("Tasks"));
        QTRY_VERIFY(o.h.shown("tasksView"));
        QVERIFY(!o.h.shown("artifactsView"));
        o.h.click(o.h.find("modeThreads"));
        QTRY_VERIFY(o.h.shown("threadsView"));
        QVERIFY(!o.h.shown("tasksView"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void controlShiftACyclesTheModesAndTheViewsFollow() {
        Open o;
        o.h.key(Qt::Key_A, Qt::ControlModifier | Qt::ShiftModifier);
        QCOMPARE(o.h.workspace.sidebarMode(), QString("tasks"));
        QTRY_VERIFY(o.h.shown("tasksView"));
        o.h.key(Qt::Key_A, Qt::ControlModifier | Qt::ShiftModifier);
        QCOMPARE(o.h.workspace.sidebarMode(), QString("artifacts"));
        QTRY_VERIFY(o.h.shown("artifactsView"));
        QVERIFY(!o.h.find("modeClaude")); // no mode of its own (ticket 289)
        o.h.key(Qt::Key_A, Qt::ControlModifier | Qt::ShiftModifier);
        QCOMPARE(o.h.workspace.sidebarMode(), QString("agenda"));
        QTRY_VERIFY(o.h.shown("agendaView"));
        o.h.key(Qt::Key_A, Qt::ControlModifier | Qt::ShiftModifier);
        QCOMPARE(o.h.workspace.sidebarMode(), QString("threads"));
        QTRY_VERIFY(o.h.shown("threadsView"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theExecutionDrawerStaysAtTheFootInEveryMode() {
        Open o;
        for (const char *mode : {"modeAgenda", "modeArtifacts", "modeTasks", "modeThreads"}) {
            o.h.click(o.h.find(mode));
            QTRY_VERIFY2(laidOut(o.h, "executionDrawer"), mode);
            QQuickItem *drawer = o.h.find("executionDrawer");
            QQuickItem *footer = o.h.find("sidebarFooter");
            QQuickItem *list = o.h.find("sidebarList");
            QVERIFY2(drawer->mapToScene(QPointF(0, 0)).y() >= list->mapToScene(QPointF(0, list->height())).y() - 1, mode);
            QVERIFY2(drawer->mapToScene(QPointF(0, drawer->height())).y() <= footer->mapToScene(QPointF(0, 0)).y() + 1, mode);
            QVERIFY2(o.h.shown("executionRow-RUN"), mode);
        }
    }

    // ---- Agenda ----

    void theAgendaListsTodaysBlocksWithTimeAndProject() {
        Open o;
        o.h.workspace.setSidebarMode("agenda");
        QTRY_VERIFY(laidOut(o.h, "agendaRow-A"));
        for (const char *id : {"B", "G", "R"})
            QVERIFY(o.h.shown(QString("agendaRow-") + id));
        QStringList spec = textsOf(o.h, "agendaRow-A");
        spec.sort();
        QCOMPARE(spec, QStringList({"09:30", "10:30", "Write the spec", "timeline_project"}));
        QVERIFY(testsupport::item(o.h.find("agendaRow-A"), "agendaProject"));
        // A day without hour has no time at all.
        const QStringList rent = textsOf(o.h, "agendaRow-R");
        QVERIFY2(rent.contains("Pay the rent") && !rent.contains("00:00"), qPrintable(rent.join('|')));
        // Oldest first: the day without hour on top, the chat block at the bottom.
        auto y = [&](const char *id) { return o.h.find(QString("agendaRow-") + id)->mapToScene(QPointF(0, 0)).y(); };
        QTRY_VERIFY(y("R") < y("G"));
        QVERIFY(y("G") < y("A"));
        QVERIFY(y("A") < y("B"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void onlyTheBlockRunningNowIsMarkedCurrent() {
        Open o;
        o.h.workspace.setSidebarMode("agenda");
        QTRY_VERIFY(laidOut(o.h, "agendaRow-A"));
        QVERIFY(o.h.find("agendaRow-A")->property("current").toBool());
        for (const char *id : {"B", "G", "R"})
            QVERIFY(!o.h.find(QString("agendaRow-") + id)->property("current").toBool());
        QVERIFY(testsupport::item(o.h.find("agendaRow-A"), "agendaCurrentMark")->isVisible());
        QVERIFY(!testsupport::item(o.h.find("agendaRow-G"), "agendaCurrentMark")->isVisible());
    }

    void clickingABlockThatIsAChatTaskOpensItsConversation() {
        Open o;
        o.h.workspace.setSidebarMode("agenda");
        QSignalSpy spy(&o.h.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(laidOut(o.h, "agendaRow-B"));
        o.h.click(o.h.find("agendaRow-B"));
        QTRY_COMPARE(spy.count(), 1);
        QCOMPARE(spy.last().at(0).toString(), QString("B"));
        QCOMPARE(spy.last().at(1).toString(), QString("Plan the migration"));
    }

    void clickingAnotherBlockOpensTheChatThatMadeIt() {
        Open o;
        o.h.workspace.setSidebarMode("agenda");
        QSignalSpy spy(&o.h.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(laidOut(o.h, "agendaRow-A"));
        o.h.click(o.h.find("agendaRow-A"));
        QTRY_COMPARE(spy.count(), 1);
        QCOMPARE(spy.last().at(0).toString(), QString("CHAT-A"));
        o.h.click(o.h.find("agendaRow-G")); // nothing made it
        QTest::qWait(50);
        QCOMPARE(spy.count(), 1);
    }

    void searchingTheAgendaFiltersTheBlocks() {
        Open o;
        o.h.workspace.setSidebarMode("agenda");
        QTRY_VERIFY(laidOut(o.h, "agendaRow-A"));
        openSearch(o.h, "gy");
        QTRY_VERIFY(laidOut(o.h, "agendaRow-G"));
        QVERIFY(!o.h.find("agendaRow-A"));
        QVERIFY(!o.h.find("agendaRow-B"));
        o.h.workspace.setSidebarSearch("zzzz");
        QTRY_VERIFY(laidOut(o.h, "agendaStatus"));
        QCOMPARE(o.h.find("agendaStatus")->property("text").toString(), QString("No blocks found"));
        QVERIFY(o.h.shown("executionDrawer"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aDayWithNoBlocksSaysSo() {
        Open o({}, {});
        o.h.workspace.setSidebarMode("agenda");
        QTRY_VERIFY(laidOut(o.h, "agendaStatus"));
        QCOMPARE(o.h.find("agendaStatus")->property("text").toString(), QString("No agenda blocks for this day yet"));
        QVERIFY(o.h.shown("executionDrawer"));
    }

    // ---- Artifacts ----

    void anArtifactShowsItsCapsuleTitleProjectAndSnippet() {
        Open o;
        o.h.workspace.setSidebarMode("artifacts");
        QTRY_VERIFY(laidOut(o.h, "artifactRow-N1"));
        for (const char *id : {"E1", "M1"})
            QVERIFY(o.h.shown(QString("artifactRow-") + id));
        const QStringList note = textsOf(o.h, "artifactRow-N1");
        QVERIFY2(note.contains("Router notes") && note.contains("omarchy-notes") && note.contains("Router The firmware is old.")
                     && note.contains("Nt") && note.contains("+ @ attach"),
                 qPrintable(note.join('|')));
        QQuickItem *capsule = testsupport::item(o.h.find("artifactRow-N1"), "artifactCapsule");
        QVERIFY(capsule);
        QCOMPARE(capsule->width(), 20.0);
        QCOMPARE(capsule->height(), 20.0);
        // The structured artifact has no snippet line, only its type code.
        const QStringList meal = textsOf(o.h, "artifactRow-M1");
        QVERIFY2(meal.contains("Lunch") && meal.contains("casa") && meal.contains("Fd"), qPrintable(meal.join('|')));
        QVERIFY(!testsupport::item(o.h.find("artifactRow-M1"), "artifactSnippet")->isVisible());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void clickingAnArtifactOpensItInReading() {
        Open o;
        o.h.workspace.setSidebarMode("artifacts");
        QSignalSpy requested(&o.h.workspace, &Workspace::artifactRequested);
        QSignalSpy attached(&o.h.workspace, &Workspace::attachRequested);
        QTRY_VERIFY(laidOut(o.h, "artifactRow-E1"));
        o.h.click(o.h.find("artifactRow-E1"));
        QTRY_COMPARE(requested.count(), 1);
        QCOMPARE(requested.last().at(0).toString(), QString("E1"));
        QCOMPARE(o.h.workspace.drawerTool(), QString("artifacts"));
        QCOMPARE(attached.count(), 0);
    }

    void theAttachActionPutsTheArtifactInTheComposerQueueAndOnlyThat() {
        Open o;
        o.h.workspace.setSidebarMode("artifacts");
        QSignalSpy requested(&o.h.workspace, &Workspace::artifactRequested);
        QSignalSpy attached(&o.h.workspace, &Workspace::attachRequested);
        QTRY_VERIFY(laidOut(o.h, "artifactAttach-N1"));
        o.h.click(o.h.find("artifactAttach-N1"));
        QTRY_COMPARE(attached.count(), 1);
        QCOMPARE(attached.last().at(0).toString(), QString("N1"));
        QCOMPARE(attached.last().at(1).toString(), QString("Router notes"));
        QTest::qWait(50);
        QCOMPARE(requested.count(), 0); // the click on the button is not a click on the row
        QCOMPARE(o.h.workspace.drawerTool(), QString());
    }

    void searchingTheArtifactsFiltersByTitleProjectAndSnippet() {
        Open o;
        o.h.workspace.setSidebarMode("artifacts");
        QTRY_VERIFY(laidOut(o.h, "artifactRow-N1"));
        openSearch(o.h, "waiting"); // only in the e-mail summary's snippet
        QTRY_VERIFY(laidOut(o.h, "artifactRow-E1"));
        QVERIFY(!o.h.find("artifactRow-N1"));
        QVERIFY(!o.h.find("artifactRow-M1"));
        o.h.workspace.setSidebarSearch("casa");
        QTRY_VERIFY(laidOut(o.h, "artifactRow-M1"));
        QVERIFY(!o.h.find("artifactRow-E1"));
        o.h.workspace.setSidebarSearch("zzzz");
        QTRY_VERIFY(laidOut(o.h, "artifactsStatus"));
        QCOMPARE(o.h.find("artifactsStatus")->property("text").toString(), QString("No artifacts found"));
        QVERIFY(o.h.shown("executionDrawer"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void noArtifactsSaysSo() {
        Open o({}, {});
        o.h.workspace.setSidebarMode("artifacts");
        QTRY_VERIFY(laidOut(o.h, "artifactsStatus"));
        QCOMPARE(o.h.find("artifactsStatus")->property("text").toString(), QString("No artifacts yet"));
    }

    // ---- Search across the modes ----

    void theSearchFiltersWhicheverModeIsShown() {
        Open o;
        openSearch(o.h, "router"); // an artifact's title and snippet; nothing in the agenda
        o.h.workspace.setSidebarMode("artifacts");
        QTRY_VERIFY(laidOut(o.h, "artifactRow-N1"));
        QVERIFY(!o.h.find("artifactRow-E1"));
        o.h.workspace.setSidebarMode("agenda");
        // The same text, on the agenda's own fields: it matches no block.
        QTRY_VERIFY(laidOut(o.h, "agendaStatus"));
        o.h.workspace.setSidebarSearch("rent");
        QTRY_VERIFY(laidOut(o.h, "agendaRow-R"));
        QVERIFY(!o.h.find("agendaRow-A"));
        o.h.workspace.setSidebarMode("artifacts");
        QTRY_VERIFY(laidOut(o.h, "artifactsStatus")); // "rent" matches no artifact
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(SidebarModesUiTests)
#include "sidebar_modes_ui_tests.moc"
