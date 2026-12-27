#include <QQuickItem>
#include <QQuickWindow>
#include <QtTest>

#include "demo.h"
#include "testsupport.h"

using testsupport::Harness;

// The real Main.qml, offscreen, on the fake server: the login view, the
// three-column shell and the keys that drive them.
class ShellUiTests : public QObject {
    Q_OBJECT

    static bool hasShortcut(QQuickWindow *window, const QString &sequence) {
        for (QObject *child : window->findChildren<QObject *>())
            if (qstrcmp(child->metaObject()->className(), "QQuickShortcut") == 0
                && QKeySequence(child->property("sequence").toString()) == QKeySequence(sequence))
                return true;
        return false;
    }

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void signedOutShowsTheLoginAndNothingElse() {
        Harness h;
        QVERIFY(h.load());
        h.session.restore();
        QTRY_COMPARE(h.session.state(), QString("signedOut"));
        QTRY_VERIFY(h.shown("loginView"));
        QVERIFY(!h.shown("shell"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theWorkspaceFollowsWhetherTheWindowIsInFront() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.window()->isActive());
        QVERIFY(h.workspace.windowActive());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void nothingIsDrawnWhileTheKeyringIsRead() {
        Harness h;
        QVERIFY(h.load());
        QCOMPARE(h.session.state(), QString("restoring"));
        QVERIFY(!h.shown("loginView"));
        QVERIFY(!h.shown("shell"));
    }

    void aLoginTypedInTheWindowOpensTheApp() {
        Harness h;
        QVERIFY(h.load());
        h.session.restore();
        QTRY_VERIFY(h.shown("loginView"));
        auto *email = h.find("loginEmail");
        auto *password = h.find("loginPassword");
        QVERIFY(email && password);
        h.click(email);
        h.type("me@x.io");
        h.click(password);
        h.type("right");
        h.key(Qt::Key_Return);
        QTRY_COMPARE(h.session.state(), QString("signedIn"));
        QTRY_VERIFY(h.shown("shell"));
        QVERIFY(!h.shown("loginView"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void aWrongPasswordIsSaidInTheWindow() {
        Harness h;
        QVERIFY(h.load());
        h.session.restore();
        QTRY_VERIFY(h.shown("loginView"));
        h.click(h.find("loginEmail"));
        h.type("me@x.io");
        h.click(h.find("loginPassword"));
        h.type("nope");
        h.click(h.find("loginSubmit"));
        QTRY_VERIFY(h.shown("loginError"));
        QCOMPARE(h.find("loginError")->property("text").toString(), QString("Wrong e-mail or password"));
        QVERIFY(!h.shown("shell"));
    }

    void aDownServerIsSaidInTheWindow() {
        Harness h;
        QVERIFY(h.load());
        h.session.restore();
        QTRY_VERIFY(h.shown("loginView"));
        h.api.failNext("login", {ApiError::Network, 0, 0, "refused"});
        h.click(h.find("loginEmail"));
        h.type("me@x.io");
        h.click(h.find("loginPassword"));
        h.type("right");
        h.click(h.find("loginSubmit"));
        QTRY_VERIFY(h.shown("loginError"));
        QCOMPARE(h.find("loginError")->property("text").toString(), QString("Server unavailable"));
    }

    void theServerAddressCanBeEditedOnTheLogin() {
        Harness h;
        QVERIFY(h.load());
        h.session.restore();
        QTRY_VERIFY(h.shown("loginServer"));
        QCOMPARE(h.find("loginServer")->property("text").toString(), QString("https://fake.invalid"));
        h.click(h.find("loginServer"));
        h.key(Qt::Key_A, Qt::ControlModifier);
        h.type("localhost:3012");
        h.key(Qt::Key_Return);
        QTRY_COMPARE(h.session.baseUrl(), QString("https://localhost:3012"));
    }

    void aServerInClearIsRefusedOnTheLoginAndThePasswordGoesNowhere() {
        Harness h;
        QVERIFY(h.load());
        h.session.restore();
        QTRY_VERIFY(h.shown("loginServer"));
        h.click(h.find("loginServer"));
        h.key(Qt::Key_A, Qt::ControlModifier);
        h.type("http://auth.example.com");
        h.click(h.find("loginEmail"));
        h.type("me@x.io");
        h.click(h.find("loginPassword"));
        h.type("right");
        h.key(Qt::Key_Return);
        QTRY_VERIFY(h.shown("loginError"));
        QVERIFY(h.find("loginError")->property("text").toString().contains("https"));
        // What was typed stays there to be fixed, and nothing was sent to the server of before.
        QCOMPARE(h.find("loginServer")->property("text").toString(), QString("http://auth.example.com"));
        QCOMPARE(h.session.state(), QString("signedOut"));
        QCOMPARE(h.api.calls().size(), 0);
        // Enter on the server field says the same.
        h.click(h.find("loginServer"));
        h.key(Qt::Key_Return);
        QCOMPARE(h.find("loginServer")->property("text").toString(), QString("http://auth.example.com"));
        QVERIFY(h.shown("loginError"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    // Text follows the desktop's size: a label's pixel size is the theme's
    // token, and rewriting [font] base-size in the shell.toml grows it live.
    void textGrowsWhenTheDesktopsTextSizeDoes() {
        Harness h;
        QVERIFY(h.load());
        h.session.restore();
        QTRY_VERIFY(h.shown("loginView"));
        h.api.failNext("login", {ApiError::Network, 0, 0, "refused"});
        h.click(h.find("loginEmail"));
        h.type("me@x.io");
        h.click(h.find("loginPassword"));
        h.type("right");
        h.click(h.find("loginSubmit"));
        QTRY_VERIFY(h.shown("loginError"));
        auto *label = h.find("loginError");
        auto pixels = [label] { return label->property("font").value<QFont>().pixelSize(); };
        QCOMPARE(pixels(), 13);

        QVERIFY(testsupport::write(h.dir.filePath("shell.toml"), "[font]\nbase-size = 16\n"));
        QTRY_COMPARE(pixels(), 17);
        QVERIFY(testsupport::write(h.dir.filePath("shell.toml"), "[font]\nbase-size = 12\n"));
        QTRY_COMPARE(pixels(), 13);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theShellHasTheThreeColumns() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_VERIFY(h.shown("shell"));
        QVERIFY(h.shown("leftSidebar"));
        QVERIFY(h.shown("chatTabs"));
        QVERIFY(h.shown("chatStream"));
        QVERIFY(h.shown("composer"));
        QVERIFY(h.shown("rightBar"));
        QVERIFY(!h.shown("contextDrawer"));
        auto *left = h.find("leftSidebar");
        QCOMPARE(left->width(), 260.0);
        QCOMPARE(h.find("rightBar")->width(), 178.0);
        // The left bar holds the four modes, search, collapse, a list, a footer.
        for (const char *name : {"modeAgenda", "modeThreads", "modeTasks", "modeArtifacts", "sidebarSearchButton",
                                 "sidebarCollapseButton", "sidebarList", "sidebarFooter"})
            QVERIFY2(h.shown(name), name);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void ctrlBFoldsAndUnfoldsTheLeftBar() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_VERIFY(h.shown("leftSidebar"));
        h.key(Qt::Key_B, Qt::ControlModifier);
        QVERIFY(!h.workspace.sidebarOpen());
        QTRY_VERIFY(!h.shown("leftSidebar"));
        // With the bar folded the tab strip carries the button that brings it back.
        QTRY_VERIFY(h.shown("sidebarExpandButton") && h.find("sidebarExpandButton")->width() > 0);
        h.click(h.find("sidebarExpandButton"));
        QTRY_VERIFY(h.shown("leftSidebar"));
        h.click(h.find("sidebarCollapseButton"));
        QTRY_VERIFY(!h.shown("leftSidebar"));
    }

    void theRightBracketFoldsTheRightBarToIcons() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_COMPARE(h.find("rightBar")->width(), 178.0);
        h.type("]");
        QVERIFY(h.workspace.rightBarCollapsed());
        QTRY_COMPARE(h.find("rightBar")->width(), 44.0);
        h.click(h.find("rightBarToggle"));
        QVERIFY(!h.workspace.rightBarCollapsed());
        QTRY_COMPARE(h.find("rightBar")->width(), 178.0);
    }

    void aSingleKeyIsTextWhileATextFieldHasTheKeyboard() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.click(h.find("sidebarSearchButton"));
        QVERIFY(h.workspace.sidebarSearchOpen());
        QTRY_VERIFY(h.shown("sidebarSearch"));
        QTRY_VERIFY(h.find("sidebarSearch")->hasActiveFocus());
        h.type("]?");
        QVERIFY(!h.workspace.rightBarCollapsed());
        QVERIFY(!h.workspace.shortcutsOpen());
        QCOMPARE(h.workspace.sidebarSearch(), QString("]?"));
        // Modifier shortcuts still work while typing.
        h.key(Qt::Key_B, Qt::ControlModifier);
        QVERIFY(!h.workspace.sidebarOpen());
    }

    void escapeClosesTheSearchWhileTyping() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.click(h.find("sidebarSearchButton"));
        QTRY_VERIFY(h.find("sidebarSearch")->hasActiveFocus());
        h.type("abc");
        h.key(Qt::Key_Escape);
        QVERIFY(!h.workspace.sidebarSearchOpen());
        QCOMPARE(h.workspace.sidebarSearch(), QString());
    }

    void ctrlShiftACyclesTheModesAndTheButtonsPickThem() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QCOMPARE(h.workspace.sidebarMode(), QString("threads"));
        QCOMPARE(h.find("sidebarModeLabel")->property("text").toString(), QString("Threads"));
        h.key(Qt::Key_A, Qt::ControlModifier | Qt::ShiftModifier);
        QCOMPARE(h.workspace.sidebarMode(), QString("tasks"));
        QCOMPARE(h.find("sidebarModeLabel")->property("text").toString(), QString("Tasks"));
        h.key(Qt::Key_A, Qt::ControlModifier | Qt::ShiftModifier);
        QCOMPARE(h.workspace.sidebarMode(), QString("artifacts"));
        QCOMPARE(h.find("sidebarModeLabel")->property("text").toString(), QString("Artifacts"));
        h.key(Qt::Key_A, Qt::ControlModifier | Qt::ShiftModifier);
        QCOMPARE(h.workspace.sidebarMode(), QString("agenda"));
        QCOMPARE(h.find("sidebarModeLabel")->property("text").toString(), QString("Agenda"));
        h.click(h.find("modeThreads"));
        QCOMPARE(h.workspace.sidebarMode(), QString("threads"));
        h.click(h.find("modeTasks"));
        QCOMPARE(h.workspace.sidebarMode(), QString("tasks"));
        h.click(h.find("modeArtifacts"));
        QCOMPARE(h.workspace.sidebarMode(), QString("artifacts"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void everyListModeShowsAQuietEmptyState() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        for (const char *mode : {"agenda", "threads", "tasks", "artifacts"}) {
            h.workspace.setSidebarMode(mode);
            QTRY_VERIFY2(h.shown(QString("%1View").arg(mode)), mode);
        }
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theSidebarKeysOpenPanelsBesideTheChat() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.key(Qt::Key_1, Qt::AltModifier);
        QCOMPARE(h.workspace.drawerTool(), QString("files"));
        QTRY_VERIFY(h.shown("contextDrawer"));
        QTRY_COMPARE(h.find("contextDrawer")->width(), 390.0);
        QVERIFY(h.shown("chatStream"));
        h.key(Qt::Key_2, Qt::AltModifier);
        QCOMPARE(h.workspace.drawerTool(), QString("artifacts"));
        h.key(Qt::Key_3, Qt::AltModifier);
        QCOMPARE(h.workspace.drawerTool(), QString("browser"));
        h.key(Qt::Key_4, Qt::AltModifier);
        QCOMPARE(h.workspace.drawerTool(), QString("terminal"));
        h.key(Qt::Key_4, Qt::AltModifier);
        QCOMPARE(h.workspace.drawerTool(), QString());
        QTRY_VERIFY(!h.shown("contextDrawer"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void everyPanelFrameLoadsWithoutWarnings() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        for (const QString &tool : Workspace::tools()) {
            h.workspace.openTool(tool);
            QTRY_VERIFY2(h.shown(tool + "Panel"), qPrintable(tool));
            QVERIFY2(!h.find("drawerTitle")->property("text").toString().isEmpty(), qPrintable(tool));
        }
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void aPanelExpandsOverTheChatAndEscapeStepsBack() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.openTool("worktree");
        QTRY_VERIFY(h.shown("contextDrawer"));
        h.click(h.find("drawerExpand"));
        QVERIFY(h.workspace.drawerExpanded());
        QTRY_VERIFY(!h.shown("chatStream"));
        QTRY_VERIFY(h.find("contextDrawer")->width() > 600);
        h.key(Qt::Key_Escape);
        QVERIFY(!h.workspace.drawerExpanded());
        QTRY_VERIFY(h.shown("chatStream"));
        h.key(Qt::Key_Escape);
        QCOMPARE(h.workspace.drawerTool(), QString());
        h.workspace.openTool("files");
        QTRY_VERIFY(h.shown("contextDrawer"));
        h.click(h.find("drawerClose"));
        QCOMPARE(h.workspace.drawerTool(), QString());
    }

    void theQuestionMarkAndF1OpenTheShortcutsAndEscapeClosesThem() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.type("?");
        QVERIFY(h.workspace.shortcutsOpen());
        QTRY_VERIFY(h.shown("shortcutsOverlay"));
        h.key(Qt::Key_Escape);
        QVERIFY(!h.workspace.shortcutsOpen());
        QTRY_VERIFY(!h.shown("shortcutsOverlay"));
        h.key(Qt::Key_F1);
        QVERIFY(h.workspace.shortcutsOpen());
        h.key(Qt::Key_F1);
        QVERIFY(!h.workspace.shortcutsOpen());
        h.key(Qt::Key_Question, Qt::ControlModifier);
        QVERIFY(h.workspace.shortcutsOpen());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theOverlayListsTheBaseShortcuts() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setShortcutsOpen(true);
        QTRY_VERIFY(h.shown("shortcutsOverlay"));
        for (const char *keys : {"Ctrl + B", "Ctrl + Shift + A", "Ctrl + Q", "Ctrl + W", "Alt + T", "Alt + 1", "Alt + 2",
                                 "Alt + 3", "Alt + 4", "F1", "]", "?", "Esc"})
            QVERIFY2(h.find(QString("shortcut ") + keys), keys);
    }

    void everyBaseShortcutIsBound() {
        Harness h;
        QVERIFY(h.load());
        for (const char *sequence : {"Ctrl+B", "Ctrl+Shift+A", "Ctrl+Q", "Ctrl+W", "Alt+T", "Alt+1", "Alt+2", "Alt+3",
                                     "Alt+4", "F1", "Ctrl+?", "?", "]", "Escape"})
            QVERIFY2(hasShortcut(h.window(), sequence), sequence);
    }

    void aPaletteSwitchRepaintsTheWindowLive() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QCOMPARE(h.window()->color(), QColor("#111215"));
        QVERIFY(h.writePalette("mode = \"light\"\nbackground = \"#fafaf7\"\nforeground = \"#202020\"\n"
                               "accent = \"#2e8a7a\"\n"));
        QTRY_COMPARE(h.window()->color(), QColor("#fafaf7"));
        QVERIFY(h.theme.light());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theTabKeysAreHandedToTheTabs() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        // Alt+T opens the new chat flow (ticket 285), which makes the tab once it ends.
        QSignalSpy open(&h.workspace, &Workspace::newChatOpenChanged);
        QSignalSpy close(&h.workspace, &Workspace::closeTabRequested);
        h.key(Qt::Key_T, Qt::AltModifier);
        h.key(Qt::Key_W, Qt::ControlModifier);
        QCOMPARE(open.count(), 1);
        QVERIFY(h.workspace.newChatOpen());
        QCOMPARE(close.count(), 1);
    }

    void demoDataLetsTheAppOpenSignedIn() {
        Harness h;
        Demo::seed(h.api, h.store);
        QVERIFY(h.load());
        h.session.restore();
        QTRY_COMPARE(h.session.state(), QString("signedIn"));
        QTRY_VERIFY(h.shown("shell"));
        // The footer names the account and the server.
        QVERIFY(h.find("sidebarFooter"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void aDemoThreadOnTheLeftBarOpensARealConversation() {
        Harness h;
        Demo::seed(h.api, h.store);
        QVERIFY(h.load());
        h.session.restore();
        QTRY_VERIFY(h.shown("shell"));
        // The finished one, in the list.
        QTRY_VERIFY(h.shown("threadRow-01DEMOCONVERSATION00000001"));
        QTRY_VERIFY(h.find("threadRow-01DEMOCONVERSATION00000001")->width() > 0); // laid out
        h.click(h.find("threadRow-01DEMOCONVERSATION00000001"));
        QTRY_COMPARE(h.chat.activeConversationId(), QString("01DEMOCONVERSATION00000001"));
        QTRY_COMPARE(h.chat.activeTurns().size(), 2);
        // The running one, in the execution drawer.
        QTRY_VERIFY(h.shown("executionRow-01DEMOCHAT0000000000000002"));
        QTRY_VERIFY(h.find("executionRow-01DEMOCHAT0000000000000002")->width() > 0);
        h.click(h.find("executionRow-01DEMOCHAT0000000000000002"));
        QTRY_COMPARE(h.chat.activeConversationId(), QString("01DEMOCHAT0000000000000002"));
        QTRY_VERIFY(h.chat.activeRunning());
        QTRY_VERIFY(!h.chat.activeTurns().isEmpty());
        QVERIFY_NO_QML_WARNINGS(h);
    }
};

QTEST_MAIN(ShellUiTests)
#include "shell_ui_tests.moc"
