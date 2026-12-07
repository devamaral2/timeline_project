#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kLogin = "22222222-3333-4444-8555-666666666666"; // open, terminal, busy
const QString kReview = "33333333-4444-4555-8666-777777777777"; // open, Claude app, waiting
const QString kPlain = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";  // saved, /home/user/project
const QString kWorktree = "75ec6b8a-e19a-475b-8052-4dd91bc5cf3f"; // saved, a worktree, branch worktree-cand-wt

QDateTime ago(int hours) {
    return QDateTime::currentDateTimeUtc().addSecs(-3600 * hours);
}

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

QString textOf(QQuickItem *from, const QString &name) {
    QQuickItem *found = testsupport::item(from, name);
    return found ? found->property("text").toString() : QStringLiteral("<missing %1>").arg(name);
}

// Every text drawn inside an item (a Text or a Label).
void collectTexts(QQuickItem *item, QStringList *texts) {
    if (!item || !item->isVisible())
        return;
    if (item->property("text").isValid())
        *texts << item->property("text").toString();
    for (QQuickItem *child : item->childItems())
        collectTexts(child, texts);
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

// The Claude mode of the left bar, and the working Claude Code Sessions in the
// execution drawer, in the real window on a fake Claude data folder.
class ClaudeUiTests : public QObject {
    Q_OBJECT

    struct Open {
        Harness h;
        // Two sessions open now, two saved; the window is in the Claude mode.
        explicit Open(bool withSessions = true) {
            if (withSessions) {
                h.claudeFolder.addRegistry("4343", 4343,
                                           {{"sessionId", kLogin}, {"name", "Fix the login bug"}, {"nameSource", "user"},
                                            {"status", "busy"}, {"updatedAt", ago(0).toMSecsSinceEpoch()}});
                h.claudeFolder.setLive(4343, h.claudeFolder.procStartOf(4343));
                h.claudeFolder.addRegistry("4444", 4444, {{"sessionId", kReview}, {"status", "waiting"},
                                                          {"updatedAt", ago(2).toMSecsSinceEpoch()}});
                h.claudeFolder.setLive(4444, h.claudeFolder.procStartOf(4444));
                h.claudeFolder.addTranscript("plain_two_turns", kPlain, "/home/user/project", ago(30));
                h.claudeFolder.addTranscript("worktree_session", kWorktree,
                                             "/home/user/repo/.claude/worktrees/cand-wt", ago(5));
            }
            QVERIFY(h.load());
            QVERIFY(h.signIn());
            QVERIFY(QTest::qWaitFor([this] { return h.claudeSessions.loaded(); }, 5000));
            h.workspace.setSidebarMode("claude");
        }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void theClaudeModeShowsOpenSessionsFirstThenRecentOnesWithNameBranchStateAndTime() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "claudeView"));
        QTRY_VERIFY(laidOut(o.h, "claudeRow-" + kLogin));
        QVERIFY(o.h.shown("claudeDrawerOpenHeader"));
        QCOMPARE(o.h.find("claudeDrawerOpenCount")->property("text").toString(), QString("2"));
        QCOMPARE(o.h.find("claudeDrawerRecentCount")->property("text").toString(), QString("2"));
        QVERIFY(o.h.find("claudeDrawerOpenHeader")->mapToScene(QPointF(0, 0)).y()
                < o.h.find("claudeDrawerRecentHeader")->mapToScene(QPointF(0, 0)).y());

        QQuickItem *login = o.h.find("claudeRow-" + kLogin);
        QCOMPARE(textOf(login, "claudeTitle"), QString("Fix the login bug"));
        QCOMPARE(textOf(login, "claudeState"), QString("Working · Terminal"));
        QCOMPARE(textOf(login, "claudeTime"), o.h.claudeSessions.session(kLogin).value("timeLabel").toString());
        QVERIFY(!textOf(login, "claudeTime").isEmpty());
        QQuickItem *review = o.h.find("claudeRow-" + kReview);
        QCOMPARE(textOf(review, "claudeState"), QString("Waiting for you · Claude app"));
        QQuickItem *worktree = o.h.find("claudeRow-" + kWorktree);
        QVERIFY(worktree);
        QCOMPARE(textOf(worktree, "claudeBranch"), QString("worktree-cand-wt"));
        QCOMPARE(textOf(worktree, "claudeState"), QString()); // saved: no state
        QCOMPARE(textOf(o.h.find("claudeRow-" + kPlain), "claudeTitle"), QString("Reply with exactly: pong"));
        // Recent: the worktree session (5 h) before the plain one (30 h).
        QVERIFY(worktree->mapToScene(QPointF(0, 0)).y() < o.h.find("claudeRow-" + kPlain)->mapToScene(QPointF(0, 0)).y());
        QVERIFY(o.h.shown("claudeFolder-/home/user/repo/.claude/worktrees/cand-wt"));
        QCOMPARE(textOf(o.h.find("claudeFolder-/home/user/project"), "claudeFolderLabel"), QString("project"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theDrawersOpenAndCloseFromTheirHeaders() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "claudeRow-" + kPlain));
        o.h.click(o.h.find("claudeDrawerRecentHeader"));
        QVERIFY(!o.h.workspace.claudeRecentDrawerOpen());
        QTRY_VERIFY(!o.h.find("claudeRow-" + kPlain));
        QVERIFY(o.h.shown("claudeRow-" + kLogin)); // the other drawer is untouched
        o.h.click(o.h.find("claudeDrawerRecentHeader"));
        QTRY_VERIFY(laidOut(o.h, "claudeRow-" + kPlain));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theSearchFiltersByNameFolderAndBranch() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "claudeRow-" + kPlain));
        o.h.click(o.h.find("sidebarSearchButton"));
        QTRY_VERIFY(o.h.find("sidebarSearch")->hasActiveFocus());
        o.h.type("worktree-cand"); // a branch
        QTRY_VERIFY(!o.h.find("claudeRow-" + kPlain));
        QVERIFY(!o.h.find("claudeRow-" + kLogin));
        QVERIFY(o.h.shown("claudeRow-" + kWorktree));
        QVERIFY(!o.h.shown("claudeDrawerOpenHeader")); // an empty drawer is not drawn
        o.h.workspace.setSidebarSearch("zzzz");
        QTRY_VERIFY(laidOut(o.h, "claudeStatus"));
        QCOMPARE(o.h.find("claudeStatus")->property("text").toString(), QString("No sessions found"));
        o.h.workspace.setSidebarSearch("project"); // a folder
        QTRY_VERIFY(laidOut(o.h, "claudeRow-" + kPlain));
        QVERIFY(o.h.shown("claudeRow-" + kLogin));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void withoutSessionsItSaysSo() {
        Open o(false);
        QTRY_VERIFY(laidOut(o.h, "claudeStatus"));
        QCOMPARE(o.h.find("claudeStatus")->property("text").toString(), QString("No Claude Code sessions yet"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aSessionOpeningInAnotherAppAppearsWithoutReloading() {
        Open o(false);
        QTRY_VERIFY(laidOut(o.h, "claudeStatus"));
        o.h.claudeFolder.addRegistry("4343", 4343, {{"sessionId", kLogin}, {"status", "idle"}});
        o.h.claudeFolder.setLive(4343, o.h.claudeFolder.procStartOf(4343));
        QTRY_VERIFY(laidOut(o.h, "claudeRow-" + kLogin));
        QCOMPARE(textOf(o.h.find("claudeRow-" + kLogin), "claudeState"), QString("Idle · Terminal"));
        o.h.claudeFolder.replaceRegistry("4343", 4343, {{"status", "busy"}});
        QTRY_COMPARE(textOf(o.h.find("claudeRow-" + kLogin), "claudeState"), QString("Working · Terminal"));
        o.h.claudeFolder.removeRegistry(4343);
        QTRY_VERIFY(!o.h.find("claudeRow-" + kLogin));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aClickOnASessionAsksForItByItsId() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "claudeRow-" + kPlain));
        QSignalSpy requested(&o.h.workspace, &Workspace::claudeSessionRequested);
        o.h.click(o.h.find("claudeRow-" + kPlain));
        QCOMPARE(requested.count(), 1);
        QCOMPARE(requested.first().first().toString(), kPlain);
    }

    void theSessionsThatWorkJoinTheExecutionDrawerInEveryMode() {
        Open o;
        o.h.workspace.setSidebarMode("tasks");
        QTRY_VERIFY(laidOut(o.h, "executionDrawer"));
        // The one waiting for you (kReview) and the working one (kLogin): the waiting one first.
        QCOMPARE(o.h.find("executionCount")->property("text").toString(), QString("2"));
        QVERIFY(o.h.shown("executionRow-claude-" + kReview));
        QVERIFY(!o.h.find("executionRow-claude-" + kLogin)); // collapsed: one line
        QCOMPARE(o.h.find("executionMore")->property("text").toString(), QString("+1"));
        QCOMPARE(textOf(o.h.find("executionRow-claude-" + kReview), "executionWaiting"), QString("Waiting for you"));
        o.h.click(o.h.find("executionToggle"));
        QTRY_VERIFY(laidOut(o.h, "executionRow-claude-" + kLogin));
        QVERIFY(o.h.find("executionRow-claude-" + kReview)->y() < o.h.find("executionRow-claude-" + kLogin)->y());
        QQuickItem *notMarked = testsupport::item(o.h.find("executionRow-claude-" + kLogin), "executionWaiting");
        QVERIFY(notMarked && !notMarked->isVisible()); // only the waiting one is marked
        for (const char *mode : {"agenda", "artifacts", "claude"}) {
            o.h.workspace.setSidebarMode(mode);
            QVERIFY2(o.h.shown("executionRow-claude-" + kLogin), mode);
        }
        QSignalSpy requested(&o.h.workspace, &Workspace::claudeSessionRequested);
        QSignalSpy conversations(&o.h.workspace, &Workspace::conversationRequested);
        o.h.click(o.h.find("executionRow-claude-" + kLogin));
        QCOMPARE(requested.count(), 1);
        QCOMPARE(requested.first().first().toString(), kLogin);
        QCOMPARE(conversations.count(), 0); // not a chat task of the API
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void workingSessionsAddToTheTasksInProgressAndTheDrawerEmptiesWhenNothingWorks() {
        Harness h;
        TaskItem run;
        run.id = "RUN";
        run.actor = "agent";
        run.kind = "chat";
        run.status = "running";
        run.name = "Draft the spec";
        run.projectName = "timeline_project";
        h.api.setTasks({run});
        h.claudeFolder.addRegistry("4343", 4343, {{"sessionId", kLogin}, {"status", "busy"}});
        h.claudeFolder.setLive(4343, h.claudeFolder.procStartOf(4343));
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_VERIFY(h.tasks.loaded());
        QTRY_VERIFY(h.claudeSessions.loaded());
        QTRY_VERIFY(laidOut(h, "executionDrawer"));
        QCOMPARE(h.find("executionCount")->property("text").toString(), QString("2"));
        QVERIFY(h.shown("executionRow-RUN")); // the tasks first: one line collapsed
        QVERIFY(!h.find("executionRow-claude-" + kLogin));
        QCOMPARE(h.find("executionMore")->property("text").toString(), QString("+1"));
        h.click(h.find("executionToggle"));
        QTRY_VERIFY(laidOut(h, "executionRow-claude-" + kLogin));
        // The session goes idle: it leaves the drawer.
        h.claudeFolder.replaceRegistry("4343", 4343, {{"status", "idle"}});
        QTRY_VERIFY(!h.find("executionRow-claude-" + kLogin));
        QCOMPARE(h.find("executionCount")->property("text").toString(), QString("1"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theShortcutsListTheClaudeModeInTheCycle() {
        Open o;
        o.h.key(Qt::Key_F1);
        QTRY_VERIFY(o.h.shown("shortcutsOverlay"));
        QStringList texts;
        collectTexts(o.h.find("shortcut Ctrl + Shift + A"), &texts);
        QVERIFY2(texts.contains("Cycle Agenda, Tasks, Artifacts and Claude"), qPrintable(texts.join(" | ")));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theSearchFieldAsksForSessionsInTheClaudeMode() {
        Open o;
        o.h.click(o.h.find("sidebarSearchButton"));
        QTRY_VERIFY(o.h.find("sidebarSearch"));
        QCOMPARE(o.h.find("sidebarSearch")->property("placeholder").toString(),
                 QString("Filter sessions by name, folder or branch…"));
        QCOMPARE(o.h.find("sidebarModeLabel")->property("text").toString(), QString("Claude"));
    }
    void theKeyboardOpensADrawerAndASessionAndShowsWhereItIs() {
        Open o;
        QTRY_VERIFY(laidOut(o.h, "claudeRow-" + kPlain));
        QQuickItem *header = o.h.find("claudeDrawerRecentHeader");
        QVERIFY(focusOn(header));
        QVERIFY(ringShown(header));
        o.h.key(Qt::Key_Return);
        QVERIFY(!o.h.workspace.claudeRecentDrawerOpen());
        o.h.key(Qt::Key_Space);
        QVERIFY(o.h.workspace.claudeRecentDrawerOpen());
        QTRY_VERIFY(laidOut(o.h, "claudeRow-" + kPlain));
        QQuickItem *row = o.h.find("claudeRow-" + kPlain);
        QVERIFY(focusOn(row));
        QVERIFY(ringShown(row));
        QVERIFY(!ringShown(o.h.find("claudeRow-" + kWorktree)));
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.h.workspace.activeClaudeSessionId(), kPlain);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(ClaudeUiTests)
#include "claude_ui_tests.moc"
