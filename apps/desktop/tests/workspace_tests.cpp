#include <QSignalSpy>
#include <QtTest>

#include "workspace.h"

class WorkspaceTests : public QObject {
    Q_OBJECT

private slots:
    void startsOnTheThreadsListWithEverythingElseClosed() {
        Workspace w;
        QVERIFY(w.sidebarOpen());
        QCOMPARE(w.sidebarMode(), QString("threads"));
        QVERIFY(!w.sidebarSearchOpen());
        QCOMPARE(w.sidebarSearch(), QString());
        for (const char *drawer : {"threads.reserved", "threads.routines", "threads.finished", "tasks.reserved",
                                   "tasks.done", "tasks.cancelled"})
            QVERIFY2(!w.drawerOpen(drawer), drawer);
        QCOMPARE(w.situationMenuThread(), QString());
        QVERIFY(!w.execDrawerExpanded());
        QVERIFY(!w.rightBarCollapsed());
        QCOMPARE(w.drawerTool(), QString());
        QVERIFY(!w.drawerExpanded());
        QVERIFY(!w.shortcutsOpen());
    }

    void theWindowIsActiveUntilToldOtherwiseAndSaysWhenItChanges() {
        Workspace w;
        QVERIFY(w.windowActive());
        QSignalSpy spy(&w, &Workspace::windowActiveChanged);
        w.setWindowActive(true);
        QCOMPARE(spy.count(), 0);
        w.setWindowActive(false);
        QVERIFY(!w.windowActive());
        QCOMPARE(spy.count(), 1);
    }

    void theSidebarModeCyclesAgendaThreadsTasksArtifacts() {
        Workspace w;
        w.setSidebarMode("agenda");
        QCOMPARE(w.sidebarMode(), QString("agenda"));
        w.cycleSidebarMode();
        QCOMPARE(w.sidebarMode(), QString("threads"));
        w.cycleSidebarMode();
        QCOMPARE(w.sidebarMode(), QString("tasks"));
        w.cycleSidebarMode();
        QCOMPARE(w.sidebarMode(), QString("artifacts"));
        w.cycleSidebarMode();
        QCOMPARE(w.sidebarMode(), QString("agenda"));
        w.setSidebarMode("claude"); // gone with the Claude tab (ticket 289)
        QCOMPARE(w.sidebarMode(), QString("agenda"));
    }

    void aDrawerOfAListOpensAndClosesOnItsOwn() {
        Workspace w;
        QSignalSpy spy(&w, &Workspace::openDrawersChanged);
        w.toggleDrawer("threads.finished");
        QVERIFY(w.drawerOpen("threads.finished"));
        QVERIFY(!w.drawerOpen("tasks.done"));
        w.toggleDrawer("threads.finished");
        QVERIFY(!w.drawerOpen("threads.finished"));
        QCOMPARE(spy.count(), 2);
    }

    void theSituationMenuClosesWithEscapeAndWhenItsCardLeavesTheScreen() {
        Workspace w;
        const QRectF anchor(200, 80, 26, 22);
        w.setSidebarSearchOpen(true);
        w.openSituationMenu("T1", anchor);
        QCOMPARE(w.situationMenuThread(), QString("T1"));
        QCOMPARE(w.situationMenuAnchor(), anchor);
        w.escape();
        QCOMPARE(w.situationMenuThread(), QString());
        QVERIFY(w.sidebarSearchOpen()); // one thing per press
        w.openSituationMenu("T1", anchor);
        w.setSidebarMode("agenda");
        QCOMPARE(w.situationMenuThread(), QString());
        w.openSituationMenu("T1", anchor);
        w.toggleSidebar();
        QCOMPARE(w.situationMenuThread(), QString());
    }

    void changesAreAnnounced() {
        Workspace w;
        QSignalSpy mode(&w, &Workspace::sidebarModeChanged);
        QSignalSpy bar(&w, &Workspace::rightBarCollapsedChanged);
        w.setSidebarMode("artifacts");
        w.setSidebarMode("artifacts");
        QCOMPARE(mode.count(), 1);
        w.toggleRightBar();
        QVERIFY(w.rightBarCollapsed());
        w.toggleRightBar();
        QCOMPARE(bar.count(), 2);
    }

    void toggleSidebarOpensAndCloses() {
        Workspace w;
        w.toggleSidebar();
        QVERIFY(!w.sidebarOpen());
        w.toggleSidebar();
        QVERIFY(w.sidebarOpen());
    }

    void closingTheSearchClearsTheFilter() {
        Workspace w;
        w.toggleSearch();
        QVERIFY(w.sidebarSearchOpen());
        w.setSidebarSearch("deploy");
        w.toggleSearch();
        QVERIFY(!w.sidebarSearchOpen());
        QCOMPARE(w.sidebarSearch(), QString());
    }

    void theSameToolAgainClosesIt() {
        Workspace w;
        w.toggleTool("files");
        QCOMPARE(w.drawerTool(), QString("files"));
        w.toggleTool("browser");
        QCOMPARE(w.drawerTool(), QString("browser"));
        w.toggleTool("browser");
        QCOMPARE(w.drawerTool(), QString());
    }

    void onlyKnownToolsOpen() {
        Workspace w;
        for (const char *tool : {"project", "worktree", "commits", "files", "artifacts", "browser", "terminal",
                                    "subagents", "context"}) {
            w.openTool(tool);
            QCOMPARE(w.drawerTool(), tool);
        }
        w.openTool("bogus");
        QCOMPARE(w.drawerTool(), QString("context"));
    }

    void closingAToolAlsoShrinksTheExpandedPage() {
        Workspace w;
        w.toggleDrawerExpanded();
        QVERIFY(!w.drawerExpanded()); // nothing to expand
        w.openTool("worktree");
        w.toggleDrawerExpanded();
        QVERIFY(w.drawerExpanded());
        w.closeTool();
        QCOMPARE(w.drawerTool(), QString());
        QVERIFY(!w.drawerExpanded());
    }

    void escapeClosesTheTopmostThingFirst() {
        Workspace w;
        w.toggleSearch();
        w.openTool("worktree");
        w.toggleDrawerExpanded();
        w.setShortcutsOpen(true);

        QVERIFY(w.escape());
        QVERIFY(!w.shortcutsOpen());
        QVERIFY(w.drawerExpanded());
        QVERIFY(w.escape());
        QVERIFY(!w.drawerExpanded());
        QCOMPARE(w.drawerTool(), QString("worktree"));
        QVERIFY(w.escape());
        QCOMPARE(w.drawerTool(), QString());
        QVERIFY(w.sidebarSearchOpen());
        QVERIFY(w.escape());
        QVERIFY(!w.sidebarSearchOpen());
        QVERIFY(!w.escape()); // nothing left: the key is not ours
    }

    void tabKeysAreForwardedToWhoeverOwnsTabs() {
        Workspace w;
        QSignalSpy open(&w, &Workspace::newTabRequested);
        QSignalSpy close(&w, &Workspace::closeTabRequested);
        w.requestNewTab();
        w.requestCloseTab();
        QCOMPARE(open.count(), 1);
        QCOMPARE(close.count(), 1);
    }

    // The left bar, the agenda and the execution drawer ask for a conversation;
    // the chat tabs answer. Neither side knows the other.
    void openingAConversationIsForwardedToTheChat() {
        Workspace w;
        QSignalSpy spy(&w, &Workspace::conversationRequested);
        w.openConversation("01KDQ4ABCDEFGHJKMNPQRSTVWX", "Planejar migracao");
        QCOMPARE(spy.count(), 1);
        QCOMPARE(spy.at(0).at(0).toString(), QString("01KDQ4ABCDEFGHJKMNPQRSTVWX"));
        QCOMPARE(spy.at(0).at(1).toString(), QString("Planejar migracao"));
    }

    void anyoneCanAskTheListsToRefresh() {
        Workspace w;
        QSignalSpy spy(&w, &Workspace::tasksChanged);
        w.notifyTasksChanged();
        QCOMPARE(spy.count(), 1);
    }

    void openingAnArtifactOpensTheArtifactsPanelOnIt() {
        Workspace w;
        QSignalSpy spy(&w, &Workspace::artifactRequested);
        w.openArtifact("01KART");
        QCOMPARE(w.drawerTool(), QString("artifacts"));
        QCOMPARE(spy.count(), 1);
        QCOMPARE(spy.at(0).at(0).toString(), QString("01KART"));
        // Opening it again keeps the panel open (it is not a toggle).
        w.openArtifact("01KART2");
        QCOMPARE(w.drawerTool(), QString("artifacts"));
        QCOMPARE(spy.count(), 2);
    }

    void attachingAnArtifactIsForwardedToTheComposer() {
        Workspace w;
        QSignalSpy spy(&w, &Workspace::attachRequested);
        w.attachArtifact("01KART", "notas.md");
        QCOMPARE(spy.count(), 1);
        QCOMPARE(spy.at(0).at(0).toString(), QString("01KART"));
        QCOMPARE(spy.at(0).at(1).toString(), QString("notas.md"));
    }

    // The chat says which conversation is in front; the right bar and the
    // worktree follow it.
    void theActiveConversationIsSharedState() {
        Workspace w;
        QSignalSpy spy(&w, &Workspace::activeConversationChanged);
        QCOMPARE(w.activeConversationId(), QString());
        w.setActiveConversation("01KCHAT", "timeline_project", false);
        QCOMPARE(w.activeConversationId(), QString("01KCHAT"));
        QCOMPARE(w.activeProjectName(), QString("timeline_project"));
        QCOMPARE(w.activeProjectPersonal(), false);
        QCOMPARE(spy.count(), 1);
        w.setActiveConversation("01KCHAT", "timeline_project", false);
        QCOMPARE(spy.count(), 1); // unchanged: no signal
        w.setActiveConversation("", "", false); // empty tab
        QCOMPARE(w.activeConversationId(), QString());
        QCOMPARE(spy.count(), 2);
    }
};

QTEST_MAIN(WorkspaceTests)
#include "workspace_tests.moc"
