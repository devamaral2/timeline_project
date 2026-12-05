#include <QSignalSpy>
#include <QtTest>

#include "workspace.h"

class WorkspaceTests : public QObject {
    Q_OBJECT

private slots:
    void startsOnTheTasksListWithEverythingElseClosed() {
        Workspace w;
        QVERIFY(w.sidebarOpen());
        QCOMPARE(w.sidebarMode(), QString("tasks"));
        QVERIFY(!w.sidebarSearchOpen());
        QCOMPARE(w.sidebarSearch(), QString());
        QVERIFY(!w.drawerLaterOpen());
        QVERIFY(!w.drawerDoneOpen());
        QVERIFY(!w.execDrawerExpanded());
        QVERIFY(!w.rightBarCollapsed());
        QCOMPARE(w.drawerTool(), QString());
        QVERIFY(!w.drawerExpanded());
        QVERIFY(!w.shortcutsOpen());
    }

    void theSidebarModeCyclesAgendaTasksArtifacts() {
        Workspace w;
        w.setSidebarMode("agenda");
        QCOMPARE(w.sidebarMode(), QString("agenda"));
        w.cycleSidebarMode();
        QCOMPARE(w.sidebarMode(), QString("tasks"));
        w.cycleSidebarMode();
        QCOMPARE(w.sidebarMode(), QString("artifacts"));
        w.cycleSidebarMode();
        QCOMPARE(w.sidebarMode(), QString("agenda"));
        w.setSidebarMode("nonsense");
        QCOMPARE(w.sidebarMode(), QString("agenda"));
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
};

QTEST_MAIN(WorkspaceTests)
#include "workspace_tests.moc"
