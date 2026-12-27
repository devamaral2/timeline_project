#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "drawers.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const QList<Project> kProjects{{"P-timeline", "timeline_project", false, "branch", 227},
                               {"P-diario", "diario", true, "wave", -1},
                               {"P-notes", "omarchy-notes", false, "tile", 301}};

ThreadItem card(const QString &id, const QString &title, const QString &status, const QString &situation = "awaiting_review",
                  const QString &project = "P-timeline", const QString &kind = "chat") {
    ThreadItem item;
    item.id = id;
    item.kind = kind;
    item.title = title;
    item.status = status;
    item.situation = situation;
    item.projectId = project;
    item.updatedAt = "2026-12-05T17:32:00.000Z"; // 14:32 in Sao Paulo
    return item;
}

ThreadItem scheduled(ThreadItem item) {
    item.scheduled = true;
    return item;
}

QList<ThreadItem> sample() {
    ThreadItem local = card("H", "Ask the local Claude about the router", "completed", "awaiting_review", "P-notes", "local");
    local.localProgram = "claude";
    return {card("A", "Plan the database move", "completed"),
            local,
            card("M", "Compare Qt styles", "completed", "reserved", "P-notes"),
            scheduled(card("N", "News digest", "completed", "routines", "P-notes", "routine")),
            card("C", "Morning summary", "completed", "finished", "P-diario"),
            card("D", "Old release notes", "completed", "finished"),
            card("R1", "Draft the spec", "running"),
            card("R2", "Check the pantry", "queued", "awaiting_review", "P-timeline", "run"),
            card("R3", "Review the diff", "preparing", "awaiting_review", "P-diario")};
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

// Every text drawn inside an item (what is transparent is not drawn).
void collectTexts(QQuickItem *item, QStringList *texts) {
    if (!item || !item->isVisible() || item->opacity() == 0)
        return;
    if (item->inherits("QQuickText"))
        *texts << item->property("text").toString();
    for (QQuickItem *child : item->childItems())
        collectTexts(child, texts);
}

QStringList textsOf(const Harness &h, const QString &name) {
    QStringList texts;
    collectTexts(h.find(name), &texts);
    texts.removeAll(QString());
    texts.sort();
    return texts;
}

QString textIn(const Harness &h, const QString &row, const QString &name) {
    QQuickItem *item = testsupport::item(h.find(row), name);
    return item && item->isVisible() ? item->property("text").toString() : QString();
}

// The window signed in, the threads loaded with the name of their projects, and the clock at 5 December, 15:00 in Sao Paulo.
struct Open {
    Harness h;
    explicit Open(const QList<ThreadItem> &threads) {
        h.threads.setClock([] { return QDateTime::fromString("2026-12-05T18:00:00.000Z", Qt::ISODateWithMs); });
        h.api.setProjects(kProjects);
        h.api.setThreads(threads);
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_VERIFY(h.threads.loaded());
    }

    void pointAt(const QString &name, QPointF at = {-1, -1}) {
        QQuickItem *item = h.find(name);
        QVERIFY2(item, qPrintable(name));
        if (at.x() < 0)
            at = {item->width() / 2, item->height() / 2};
        QTest::mouseMove(h.window(), item->mapToScene(at).toPoint());
    }
    qreal opacityOf(const QString &name) const { return h.find(name)->opacity(); }
    // The pointer on the card, then the click on the button that shows there.
    void openMenu(const QString &id) {
        pointAt("threadRow-" + id, {20, 20});
        QTRY_COMPARE(opacityOf("threadSituation-" + id), 1.0);
        h.click(h.find("threadSituation-" + id));
        QTRY_VERIFY(laidOut(h, "situationMenu"));
    }
};

} // namespace

// The left bar's Threads mode, the menu of a thread's situation and the execution drawer, in the real window on the
// fake server.
class ThreadListUiTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    // ---- the cards ----

    void aCardShowsTheTitleTheStatusInWordsTheProjectAndTheDate() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        QTRY_COMPARE(textsOf(o.h, "threadRow-A"),
                     QStringList({"Completed", "Plan the database move", "timeline_project", "today, 14:32"}));
        // A local chat also says which program answers it.
        QCOMPARE(textsOf(o.h, "threadRow-H"), QStringList({"Ask the local Claude about the router", "Claude (local)", "Completed",
                                                           "omarchy-notes", "today, 14:32"}));
        // The symbol of the status is at the edge, after its word.
        QQuickItem *glyph = testsupport::item(o.h.find("threadRow-A"), "threadStatusGlyph");
        QQuickItem *word = testsupport::item(o.h.find("threadRow-A"), "threadStatus");
        QVERIFY(glyph && glyph->isVisible());
        QCOMPARE(glyph->property("kind").toString(), QString("completed"));
        QTRY_VERIFY(glyph->mapToScene({0, 0}).x() >= word->mapToScene({word->width(), 0}).x());
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void everyStatusThatIsNotInProgressHasItsWordOnTheCard() {
        QList<ThreadItem> threads;
        for (const auto &[status, word] : statusWords())
            if (!Drawers::isInProgressAgentStatus(status))
                threads << card("x-" + status, "Ended " + status, status);
        Open o(threads);
        for (const auto &[status, word] : statusWords()) {
            if (Drawers::isInProgressAgentStatus(status))
                continue;
            QTRY_VERIFY2(laidOut(o.h, "threadRow-x-" + status), qPrintable(status));
            QCOMPARE(textIn(o.h, "threadRow-x-" + status, "threadStatus"), word);
            QQuickItem *glyph = testsupport::item(o.h.find("threadRow-x-" + status), "threadStatusGlyph");
            QVERIFY2(glyph && glyph->isVisible(), qPrintable(status));
            QCOMPARE(glyph->property("kind").toString(), status);
        }
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aScheduleSaysSoWhileItHasNotRunAndWhenItWaitsForThePerson() {
        ThreadItem waiting = scheduled(card("W", "Friday news", "completed", "awaiting_review", "P-notes", "routine"));
        waiting.awaitingActivation = true;
        Open o({scheduled(card("S", "", "", "awaiting_review", "P-notes", "routine")), waiting});
        QTRY_VERIFY(laidOut(o.h, "threadRow-S"));
        QCOMPARE(textIn(o.h, "threadRow-S", "threadStatus"), QString("Scheduled"));
        QCOMPARE(textIn(o.h, "threadRow-S", "threadTitle"), QString("Untitled routine"));
        QCOMPARE(textIn(o.h, "threadRow-W", "threadStatus"), QString("Awaiting activation"));
        // A clock for the schedule; one that waits for the person has the words only, like the web.
        QQuickItem *clock = testsupport::item(o.h.find("threadRow-S"), "threadStatusGlyph");
        QVERIFY(clock && clock->isVisible());
        QCOMPARE(clock->property("kind").toString(), QString("scheduled"));
        QVERIFY(!testsupport::item(o.h.find("threadRow-W"), "threadStatusGlyph")->isVisible());
    }

    void theDrawersOpenAndCloseByClickAndShowTheirCount() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "drawerReservedHeader"));
        QCOMPARE(o.h.find("drawerReservedCount")->property("text").toString(), QString("1"));
        QCOMPARE(o.h.find("drawerRoutinesCount")->property("text").toString(), QString("1"));
        QCOMPARE(o.h.find("drawerFinishedCount")->property("text").toString(), QString("2"));
        QVERIFY(!o.h.find("threadRow-C"));
        o.h.click(o.h.find("drawerFinishedHeader"));
        QTRY_VERIFY(laidOut(o.h, "threadRow-C"));
        QVERIFY(o.h.shown("threadRow-D"));
        QVERIFY(!o.h.find("threadRow-M")); // the other drawers are untouched
        o.h.click(o.h.find("drawerFinishedHeader"));
        QTRY_VERIFY(!o.h.find("threadRow-C"));
        o.h.click(o.h.find("drawerRoutinesHeader"));
        QTRY_VERIFY(laidOut(o.h, "threadRow-N"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theDrawersStayAtTheFootOfTheListWithAFewThreadsOrWithMany() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "drawerFinishedHeader"));
        const auto top = [&o](const QString &name) { return o.h.find(name)->mapToScene(QPointF(0, 0)).y(); };
        const auto bottom = [&o, &top](const QString &name) { return top(name) + o.h.find(name)->height(); };
        // Two short cards at the top, and the last header against the execution drawer.
        QTRY_COMPARE(bottom("drawerFinishedHeader"), bottom("threadsView"));
        QVERIFY(top("drawerReservedHeader") > bottom("threadRow-H") + 50);

        QList<ThreadItem> threads = sample();
        for (int i = 10; i < 40; ++i)
            threads << card(QString::number(i), QString("Thread %1").arg(i), "completed");
        o.h.api.setThreads(threads);
        o.h.workspace.notifyTasksChanged();
        QTRY_VERIFY(laidOut(o.h, "threadRow-39"));
        QTRY_COMPARE(bottom("drawerFinishedHeader"), bottom("threadsView"));
        QTRY_COMPARE(bottom("threadsFlick"), top("drawerReservedHeader") - 1); // the divider between them
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aLongDrawerOpensUpwardsAndScrollsWithEveryHeaderInSight() {
        QList<ThreadItem> threads = sample();
        for (int i = 10; i < 40; ++i) {
            threads << card(QString::number(i), QString("Thread %1").arg(i), "completed");
            threads << card("f" + QString::number(i), QString("Ended %1").arg(i), "completed", "finished");
            threads << card("r" + QString::number(i), QString("Kept %1").arg(i), "completed", "reserved");
        }
        Open o(threads);
        QTRY_VERIFY(laidOut(o.h, "drawerFinishedHeader"));
        const auto top = [&o](const QString &name) { return o.h.find(name)->mapToScene(QPointF(0, 0)).y(); };
        const auto bottom = [&o, &top](const QString &name) { return top(name) + o.h.find(name)->height(); };
        const qreal closed = top("drawerFinishedHeader");
        o.h.click(o.h.find("drawerFinishedHeader"));
        QTRY_VERIFY(laidOut(o.h, "threadRow-f10"));
        QTRY_VERIFY(top("drawerFinishedHeader") < closed - 100);
        QTRY_COMPARE(bottom("drawerFinishedRows"), bottom("threadsView"));
        const qreal alone = o.h.find("drawerFinishedRows")->height();

        // Two open share the room, and the threads above keep theirs.
        const qreal above = o.h.find("threadsFlick")->height();
        QVERIFY(above > 100);
        o.h.click(o.h.find("drawerReservedHeader"));
        QTRY_VERIFY(laidOut(o.h, "threadRow-r10"));
        QTRY_VERIFY(qAbs(o.h.find("drawerFinishedRows")->height() - alone / 2) < 1);
        QTRY_VERIFY(qAbs(o.h.find("threadsFlick")->height() - above) < 1);
        QTRY_VERIFY(qAbs(bottom("drawerFinishedRows") - bottom("threadsView")) < 1);
        for (const char *header : {"drawerReservedHeader", "drawerRoutinesHeader", "drawerFinishedHeader"})
            QVERIFY2(top(header) >= top("threadsView") && bottom(header) <= bottom("threadsView"), header);

        // A refresh leaves the drawer where it was scrolled to, and scrolling closes the menu.
        QQuickItem *rows = o.h.find("drawerFinishedRows");
        rows->setProperty("contentY", 300.0);
        threads[0].title = "Another name";
        o.h.api.setThreads(threads);
        o.h.workspace.notifyTasksChanged();
        QTRY_COMPARE(textIn(o.h, "threadRow-A", "threadTitle"), QString("Another name"));
        QTest::qWait(50);
        QCOMPARE(rows->property("contentY").toReal(), 300.0);
        rows->setProperty("contentY", 0.0);
        QTest::qWait(50);
        o.openMenu("C"); // the first one
        rows->setProperty("contentY", 200.0);
        QTRY_VERIFY(!o.h.shown("situationMenu"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aShortDrawerLeavesItsRoomToALongOne() {
        QList<ThreadItem> threads = sample(); // one reserved
        for (int i = 10; i < 40; ++i)
            threads << card("f" + QString::number(i), QString("Ended %1").arg(i), "completed", "finished");
        Open o(threads);
        QTRY_VERIFY(laidOut(o.h, "drawerFinishedHeader"));
        o.h.workspace.toggleDrawer("threads.reserved");
        o.h.workspace.toggleDrawer("threads.finished");
        QTRY_VERIFY(laidOut(o.h, "threadRow-M"));
        QTRY_COMPARE(o.h.find("drawerReservedRows")->height(), o.h.find("threadRow-M")->height());
        QTRY_VERIFY(o.h.find("drawerFinishedRows")->height() > o.h.find("drawerReservedRows")->height() * 2);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void clickingACardOpensItsConversationAndOneWithoutAConversationDoesNothing() {
        Open o({card("A", "Plan the database move", "completed"),
                card("T", "Transcription", "completed", "awaiting_review", "P-notes", "run")});
        QSignalSpy spy(&o.h.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(laidOut(o.h, "threadRow-T"));
        o.h.click(o.h.find("threadRow-T"));
        QTest::qWait(50);
        QCOMPARE(spy.count(), 0);
        o.h.click(o.h.find("threadRow-A"));
        QTRY_COMPARE(spy.count(), 1);
        QCOMPARE(spy.last().at(0).toString(), QString("A"));
        QCOMPARE(spy.last().at(1).toString(), QString("Plan the database move"));
    }

    void aRefreshThatChangesACardKeepsTheListWhereItWasScrolledTo() {
        QList<ThreadItem> threads;
        for (int i = 10; i < 40; ++i)
            threads << card(QString::number(i), QString("Thread %1").arg(i), "completed");
        Open o(threads);
        QTRY_VERIFY(laidOut(o.h, "threadRow-39"));
        QQuickItem *flick = o.h.find("threadsFlick");
        QTRY_VERIFY(flick->property("contentHeight").toReal() > 1500);
        flick->setProperty("contentY", 700.0);
        threads[3].title = "Another name";
        o.h.api.setThreads(threads);
        o.h.workspace.notifyTasksChanged();
        QTRY_COMPARE(textIn(o.h, "threadRow-13", "threadTitle"), QString("Another name"));
        QTest::qWait(50);
        QCOMPARE(flick->property("contentY").toReal(), 700.0);
    }

    // ---- the button of the situation ----

    void theButtonShowsOnlyUnderThePointerInThePlaceOfTheDate() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        QTest::mouseMove(o.h.window(), QPoint(700, 300));
        QTRY_COMPARE(o.opacityOf("threadSituation-A"), 0.0);
        const qreal height = o.h.find("threadRow-A")->height();
        const auto date = [&o] { return testsupport::item(o.h.find("threadRow-A"), "threadWhen")->opacity(); };
        QCOMPARE(date(), 1.0);

        o.pointAt("threadRow-A", {20, 20});
        QTRY_COMPARE(o.opacityOf("threadSituation-A"), 1.0);
        QCOMPARE(date(), 0.0);
        QCOMPARE(o.opacityOf("threadSituation-H"), 0.0); // only on this card
        QCOMPARE(o.h.find("threadRow-A")->height(), height); // and nothing moves

        QTest::mouseMove(o.h.window(), QPoint(700, 300));
        QTRY_COMPARE(o.opacityOf("threadSituation-A"), 0.0);
        QCOMPARE(date(), 1.0);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aThreadWithAScheduleHasNoButton() {
        Open o(sample());
        o.h.workspace.toggleDrawer("threads.routines");
        QTRY_VERIFY(laidOut(o.h, "threadRow-N"));
        o.pointAt("threadRow-N");
        QTest::qWait(50);
        QVERIFY(!o.h.shown("threadSituation-N"));
    }

    void theButtonOpensTheMenuWithoutOpeningTheConversationAndAChoiceMovesTheThread() {
        Open o(sample());
        QSignalSpy opened(&o.h.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        o.openMenu("A");
        QCOMPARE(opened.count(), 0);
        QCOMPARE(textsOf(o.h, "situationMenuCard"), QStringList({"Awaiting review", "Finished", "Reserved", "Situation"}));
        // The current one is marked and has the keyboard.
        QVERIFY(o.h.find("situationOption-awaiting_review")->property("chosen").toBool());
        QVERIFY(o.h.find("situationOption-awaiting_review")->hasActiveFocus());

        o.h.click(o.h.find("situationOption-reserved"));
        QTRY_VERIFY(!o.h.shown("situationMenu"));
        QTRY_COMPARE(o.h.api.situationOf("A"), QString("reserved"));
        QTRY_VERIFY(!o.h.find("threadRow-A")); // Reserved is closed
        QCOMPARE(o.h.find("drawerReservedCount")->property("text").toString(), QString("2"));
        QCOMPARE(opened.count(), 0);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theKeyboardReachesTheButtonAndTheChoices() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        QQuickItem *button = o.h.find("threadSituation-A");
        button->forceActiveFocus();
        QTRY_COMPARE(button->opacity(), 1.0); // the focus shows it, like the pointer
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(laidOut(o.h, "situationMenu"));
        o.h.key(Qt::Key_Down);
        QVERIFY(o.h.find("situationOption-reserved")->hasActiveFocus());
        o.h.key(Qt::Key_Up);
        o.h.key(Qt::Key_Up); // goes round
        QVERIFY(o.h.find("situationOption-finished")->hasActiveFocus());
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.h.api.situationOf("A"), QString("finished"));
        QVERIFY(!o.h.shown("situationMenu"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void escapeOrAPressOutsideClosesTheMenuAndChangesNothing() {
        Open o(sample());
        QSignalSpy opened(&o.h.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(laidOut(o.h, "threadRow-H"));
        QQuickItem *button = o.h.find("threadSituation-A");
        button->forceActiveFocus();
        o.h.key(Qt::Key_Space);
        QTRY_VERIFY(laidOut(o.h, "situationMenu"));
        o.h.key(Qt::Key_Escape);
        QTRY_VERIFY(!o.h.shown("situationMenu"));
        QVERIFY(button->hasActiveFocus()); // back where the keyboard was

        o.openMenu("A");
        QQuickItem *other = o.h.find("threadRow-H");
        QTest::mouseClick(o.h.window(), Qt::LeftButton, {}, other->mapToScene(QPointF(20, 20)).toPoint());
        QTRY_VERIFY(!o.h.shown("situationMenu"));
        QCOMPARE(opened.count(), 0); // the press only closes the menu
        QCOMPARE(o.h.api.callCount("setThreadSituation"), 0);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theMenuStaysInTheWindowBesideTheLastCard() {
        QList<ThreadItem> threads;
        for (int i = 10; i < 40; ++i)
            threads << card(QString::number(i), QString("Thread %1").arg(i), "completed");
        Open o(threads);
        QTRY_VERIFY(laidOut(o.h, "threadRow-39"));
        QQuickItem *flick = o.h.find("threadsFlick");
        QTRY_VERIFY(flick->property("contentHeight").toReal() > 1500); // the rows have their places
        flick->setProperty("contentY", flick->property("contentHeight").toReal() - flick->height());
        QTRY_VERIFY(o.h.find("threadRow-39")->mapToScene(QPointF(0, 0)).y() < o.h.window()->height() - 60);
        o.openMenu("39");
        QQuickItem *card = o.h.find("situationMenuCard");
        const QRectF menu(card->mapToScene(QPointF(0, 0)), QSizeF(card->width(), card->height()));
        QVERIFY(menu.left() >= 0 && menu.top() >= 0);
        QVERIFY(menu.bottom() <= o.h.window()->height() && menu.right() <= o.h.window()->width());
        flick->setProperty("contentY", 0); // the list moves under it: it closes
        QTRY_VERIFY(!o.h.shown("situationMenu"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theMenuClosesWhenTheThreadStartsToRunAndWhenTheModeChanges() {
        Open o({card("A", "Plan the database move", "completed")});
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        o.openMenu("A");
        o.h.workspace.setSidebarMode("tasks");
        QTRY_VERIFY(!o.h.shown("situationMenu"));
        o.h.workspace.setSidebarMode("threads");
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        o.openMenu("A");
        o.h.api.setThreads({card("A", "Plan the database move", "running")});
        o.h.workspace.notifyTasksChanged();
        QTRY_VERIFY(!o.h.shown("situationMenu"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aRefusedChangePutsTheCardBackAndSaysSo() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        QVERIFY(!o.h.shown("threadsChangeFailed"));
        o.h.api.failNext("setThreadSituation", {ApiError::Network, 0, 0, {}});
        o.openMenu("A");
        o.h.click(o.h.find("situationOption-finished"));
        QTRY_VERIFY(laidOut(o.h, "threadsChangeFailed"));
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    // ---- search and quiet sentences ----

    void aSearchFiltersTheListAndOpensTheDrawersThatMatch() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        o.h.click(o.h.find("sidebarSearchButton"));
        QTRY_VERIFY(laidOut(o.h, "sidebarSearch"));
        o.h.click(o.h.find("sidebarSearch"));
        o.h.type("qt");
        QTRY_COMPARE(o.h.workspace.sidebarSearch(), QString("qt"));
        QTRY_VERIFY(laidOut(o.h, "threadRow-M")); // inside Reserved, which opened itself
        QVERIFY(!o.h.find("threadRow-A"));
        QVERIFY(!o.h.find("threadRow-H"));
        QVERIFY(!o.h.shown("drawerFinishedHeader"));
        QVERIFY(!o.h.workspace.drawerOpen("threads.reserved")); // the user's own choice is untouched
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void closingTheSearchBringsBackTheListAndTheUsersDrawerChoice() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        o.h.workspace.setSidebarSearchOpen(true);
        o.h.workspace.setSidebarSearch("diario"); // the name of the project
        QTRY_VERIFY(laidOut(o.h, "threadRow-C"));
        QVERIFY(!o.h.find("threadRow-D") && !o.h.find("threadRow-A"));
        o.h.key(Qt::Key_Escape); // closes the search and clears the filter
        QTRY_VERIFY(laidOut(o.h, "threadRow-A"));
        QTRY_VERIFY(!o.h.find("threadRow-C"));
        QVERIFY(!o.h.workspace.drawerOpen("threads.finished"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aSearchWithNoMatchSaysSo() {
        Open o(sample());
        o.h.workspace.setSidebarSearchOpen(true);
        o.h.workspace.setSidebarSearch("zzzz");
        QTRY_VERIFY(laidOut(o.h, "threadsStatus"));
        QCOMPARE(o.h.find("threadsStatus")->property("text").toString(), QString("No threads found"));
        QVERIFY(o.h.shown("executionDrawer")); // the running work is not part of the search
    }

    void noThreadsSaysSoAndNothingToReviewSaysSoAboveTheDrawers() {
        Open o({});
        QTRY_VERIFY(laidOut(o.h, "threadsStatus"));
        QCOMPARE(o.h.find("threadsStatus")->property("text").toString(), QString("No threads yet"));
        QVERIFY(!o.h.shown("executionDrawer"));
        o.h.api.setThreads({card("D", "Old release notes", "completed", "finished")});
        o.h.workspace.notifyTasksChanged();
        QTRY_VERIFY(laidOut(o.h, "threadsNothingNow"));
        QVERIFY(o.h.shown("drawerFinishedHeader"));
    }

    // ---- the execution drawer ----

    void theExecutionDrawerIsOneLineWithPlusNAndExpandsToEveryRun() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "executionDrawer"));
        QCOMPARE(o.h.find("executionCount")->property("text").toString(), QString("3"));
        // The newest start first; none of them has one here, so the id decides.
        QVERIFY(o.h.shown("executionRow-R3"));
        QVERIFY(!o.h.find("executionRow-R2"));
        QCOMPARE(o.h.find("executionMore")->property("text").toString(), QString("+2"));
        QVERIFY(!o.h.find("threadRow-R1")); // never in the list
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
        for (const char *mode : {"agenda", "artifacts", "tasks", "threads"}) {
            o.h.workspace.setSidebarMode(mode);
            QVERIFY2(o.h.shown("executionDrawer"), mode);
        }
        o.h.api.setThreads({card("A", "Plan the database move", "completed")});
        o.h.workspace.notifyTasksChanged();
        QTRY_VERIFY(!o.h.shown("executionDrawer"));
        QVERIFY(o.h.shown("threadRow-A"));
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

    void aRunOpensItsConversationAndOneWithoutAConversationOnlyShowsItsTitle() {
        Open o(sample());
        o.h.workspace.setExecDrawerExpanded(true);
        QSignalSpy spy(&o.h.workspace, &Workspace::conversationRequested);
        QTRY_VERIFY(laidOut(o.h, "executionRow-R2"));
        o.h.click(o.h.find("executionRow-R2"));
        QTest::qWait(50);
        QCOMPARE(spy.count(), 0);
        o.h.click(o.h.find("executionRow-R3"));
        QTRY_COMPARE(spy.count(), 1);
        QCOMPARE(spy.last().at(0).toString(), QString("R3"));
    }

    void everyStatusInProgressHasAGlyphAndAWordInTheExecutionDrawer() {
        QList<ThreadItem> threads;
        for (const auto &[status, word] : statusWords())
            if (Drawers::isInProgressAgentStatus(status))
                threads << card("x-" + status, "Run " + status, status);
        Open o(threads);
        o.h.workspace.setExecDrawerExpanded(true);
        for (const auto &[status, word] : statusWords()) {
            if (!Drawers::isInProgressAgentStatus(status))
                continue;
            const QString row = "executionRow-x-" + status;
            QTRY_VERIFY2(laidOut(o.h, row), qPrintable(status));
            QCOMPARE(testsupport::item(o.h.find(row), "executionGlyph")->property("kind").toString(), status);
            QCOMPARE(textIn(o.h, row, "executionStatus"), word);
        }
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aTurnThatFinishesMovesTheRunToTheList() {
        Open o(sample());
        QTRY_VERIFY(laidOut(o.h, "executionRow-R3"));
        QList<ThreadItem> after = sample();
        for (ThreadItem &item : after)
            if (item.id == "R1")
                item.status = "completed";
        o.h.api.setThreads(after);
        o.h.workspace.notifyTasksChanged();
        QTRY_VERIFY(laidOut(o.h, "threadRow-R1"));
        QCOMPARE(o.h.find("executionCount")->property("text").toString(), QString("2"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(ThreadListUiTests)
#include "threadlist_ui_tests.moc"
