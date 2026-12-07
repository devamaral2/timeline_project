#include <QJsonArray>
#include <QJsonDocument>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "claudestream.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

QString textOf(QQuickItem *from, const QString &name) {
    QQuickItem *found = testsupport::item(from, name);
    return found ? found->property("text").toString() : QStringLiteral("<missing %1>").arg(name);
}

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    // Laid out: it has a size and sits inside the window (a layout settles on the frame after a step changes).
    return h.shown(name) && item->width() > 0 && item->height() > 0
           && item->mapToScene(QPointF(item->width(), 0)).x() <= h.window()->width();
}

QString makeFolder(Harness &h, const QString &relative, bool git = false) {
    const QString path = h.dir.filePath(relative);
    QDir().mkpath(path);
    if (git)
        QDir().mkpath(path + "/.git");
    return path;
}

void trust(Harness &h, const QStringList &folders) {
    QJsonObject projects;
    for (const QString &folder : folders)
        projects.insert(folder, QJsonObject{{"hasTrustDialogAccepted", true}});
    QVERIFY(testsupport::write(h.claudeJson, QJsonDocument(QJsonObject{{"projects", projects}}).toJson()));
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

// What the window asks before a local chat starts in its project's folder (tickets 277, 288, 289): the
// name and the worktree, the confirmation, and how the start goes. The way in is the new chat
// (newchat_ui_tests, localchat_ui_tests); here the flow is opened as the new chat opens it.
class ClaudeOpenUiTests : public QObject {
    Q_OBJECT

    // The window, signed in, with a repository and a plain folder on this computer.
    struct Open {
        Harness h;
        QString repo;
        QString plain;
        explicit Open(bool silentStart = false) {
            repo = makeFolder(h, "my-repo", true);
            plain = makeFolder(h, "plain-folder");
            if (silentStart)
                h.claudeCode.setOnStart([](FakeClaudeProcess *p) { p->setAnswerControl(false); });
            QVERIFY(h.load());
            QVERIFY(h.signIn());
        }
        void openAt(const QString &folder) {
            QVERIFY(h.claudeOpen.openForProject({"01PROJECT", "Parser", false}, folder));
            QTRY_VERIFY(laidOut(h, "openFolderStart"));
        }
        FakeClaudeProcess *process() { return h.claudeCode.last(); }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void theFlowNamesTheProjectAndEscClosesIt() {
        Open o;
        QVERIFY(!o.h.shown("openFolder"));
        o.openAt(o.plain);
        QCOMPARE(textOf(o.h.find("openFolder"), "openFolderTitle"), QString("New chat in Parser"));
        o.h.key(Qt::Key_Escape);
        QTRY_VERIFY(!o.h.shown("openFolder"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theShortcutIsListedInTheF1Window() {
        Open o;
        o.h.key(Qt::Key_F1);
        QTRY_VERIFY(laidOut(o.h, "shortcut Ctrl + O"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aGitRepositoryShowsItsNameTheNameFieldAndTheWorktreeOption() {
        Open o;
        o.openAt(o.repo);
        QVERIFY(laidOut(o.h, "openFolderName"));
        QCOMPARE(textOf(o.h.find("openFolder"), "openFolderChosen"), QString("my-repo"));
        QTRY_VERIFY(laidOut(o.h, "openFolderWorktree"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aPlainFolderHasNoWorktreeOption() {
        Open o;
        o.openAt(o.plain);
        QVERIFY(laidOut(o.h, "openFolderName"));
        QVERIFY(!o.h.shown("openFolderWorktree"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aKnownRepositoryWithANameAndAWorktreeStartsTheChatAtOnce() {
        Open o;
        trust(o.h, {o.repo});
        o.openAt(o.repo);
        o.h.click(o.h.find("openFolderName"));
        o.h.type("fix the parser");
        QTRY_VERIFY(laidOut(o.h, "openFolderWorktree"));
        o.h.click(o.h.find("openFolderWorktree"));
        QVERIFY(o.h.claudeOpen.useWorktree());
        o.h.click(o.h.find("openFolderStart"));
        QTRY_VERIFY(!o.h.shown("openFolder")); // known: no question
        QTRY_VERIFY(o.process());
        const ClaudeStartOptions &options = o.process()->options();
        QCOMPARE(options.cwd, o.repo);
        QCOMPARE(options.name, QString("fix the parser"));
        QVERIFY(options.useWorktree);
        QCOMPARE(options.worktree, QString("fix-the-parser"));
        QCOMPARE(o.h.chat.activeKind(), QString("claude"));
        QTRY_COMPARE(textOf(o.h.find("chatTab_0"), "chatTabTitle_0"), QString("fix the parser"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aFolderClaudeDoesNotKnowAsksForConfirmationBeforeAnythingStarts() {
        Open o;
        o.openAt(o.plain);
        o.h.click(o.h.find("openFolderStart"));
        QTRY_VERIFY(laidOut(o.h, "openFolderConfirmBody"));
        QCOMPARE(textOf(o.h.find("openFolder"), "openFolderTitle"), QString("Open an unknown folder?"));
        QVERIFY(o.h.claudeCode.processes().isEmpty());
        QCOMPARE(o.h.chat.activeKind(), QString("task"));
        // Back goes to the options; Esc closes everything without starting.
        o.h.click(o.h.find("openFolderConfirmBack"));
        QTRY_VERIFY(laidOut(o.h, "openFolderStart"));
        o.h.click(o.h.find("openFolderStart"));
        QTRY_VERIFY(laidOut(o.h, "openFolderConfirmOpen"));
        o.h.key(Qt::Key_Escape);
        QTRY_VERIFY(!o.h.shown("openFolder"));
        QVERIFY(o.h.claudeCode.processes().isEmpty());
        // And confirming starts it.
        o.openAt(o.plain);
        o.h.click(o.h.find("openFolderStart"));
        QTRY_VERIFY(laidOut(o.h, "openFolderConfirmOpen"));
        o.h.click(o.h.find("openFolderConfirmOpen"));
        QTRY_VERIFY(!o.h.shown("openFolder"));
        QTRY_VERIFY(o.process());
        QCOMPARE(o.process()->options().cwd, o.plain);
        QCOMPARE(o.h.chat.activeKind(), QString("claude"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void whileTheWorktreeIsMadeTheTabSaysSoWithTheElapsedTimeAndStopsSayingItWhenTheProcessSpeaks() {
        Open o(true);
        trust(o.h, {o.repo});
        o.openAt(o.repo);
        QTRY_VERIFY(laidOut(o.h, "openFolderWorktree"));
        o.h.click(o.h.find("openFolderWorktree"));
        o.h.click(o.h.find("openFolderStart"));
        QTRY_VERIFY(laidOut(o.h, "claudeStartStrip"));
        QVERIFY(textOf(o.h.find("claudeStartStrip"), "claudeStartText").contains("worktree"));
        QVERIFY(textOf(o.h.find("claudeStartStrip"), "claudeStartElapsed").contains(" s"));
        // The seconds come from the session's own clock, not from the strip.
        QTRY_VERIFY_WITH_TIMEOUT(textOf(o.h.find("claudeStartStrip"), "claudeStartElapsed") != "0 s", 3000);
        QVERIFY(laidOut(o.h, "claudeStartHint"));
        QVERIFY(!o.h.shown("claudeStartError"));
        o.process()->emitLine({{"type", "system"}, {"subtype", "session_state_changed"}, {"state", "idle"}});
        QTRY_VERIFY(!o.h.shown("claudeStartStrip"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aWorktreeThatCouldNotBeMadeShowsWhyAndTryAgainStartsOver() {
        Open o(true);
        trust(o.h, {o.repo});
        o.openAt(o.repo);
        QTRY_VERIFY(laidOut(o.h, "openFolderWorktree"));
        o.h.click(o.h.find("openFolderWorktree"));
        o.h.click(o.h.find("openFolderStart"));
        QTRY_VERIFY(o.process());
        o.process()->emitStderr("Falha ao preparar a worktree 'my-repo'\n");
        o.process()->finish(1);
        QTRY_VERIFY(laidOut(o.h, "claudeStartError"));
        QVERIFY(textOf(o.h.find("claudeStartStrip"), "claudeStartError").contains("could not make the worktree"));
        QVERIFY(textOf(o.h.find("claudeStartStrip"), "claudeStartDetail").contains("Falha ao preparar"));
        QVERIFY(!o.h.shown("claudeStartElapsed"));
        QTRY_VERIFY(laidOut(o.h, "claudeStartDetail"));
        // The strip grows as the detail appears: press the button again until it was where it was clicked.
        QTRY_VERIFY([&] {
            if (o.h.claudeCode.processes().size() < 2)
                o.h.click(o.h.find("claudeStartRetry"));
            return o.h.claudeCode.processes().size() == 2;
        }());
        QTRY_VERIFY(!o.h.shown("claudeStartError"));
        QTRY_VERIFY(laidOut(o.h, "claudeStartText"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void theWorktreeOptionAndTheButtonsOfTheChoiceWorkFromTheKeyboard() {
        Open o;
        o.openAt(o.repo);
        QTRY_VERIFY(laidOut(o.h, "openFolderWorktree"));
        QQuickItem *worktree = o.h.find("openFolderWorktree");
        QVERIFY(focusOn(worktree));
        QVERIFY(ringShown(worktree));
        o.h.key(Qt::Key_Space);
        QVERIFY(o.h.claudeOpen.useWorktree());
        o.h.key(Qt::Key_Space);
        QVERIFY(!o.h.claudeOpen.useWorktree());
        QQuickItem *cancel = o.h.find("openFolderCancel");
        QVERIFY(focusOn(cancel));
        QVERIFY(ringShown(cancel));
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(!o.h.shown("openFolder"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }
};

QTEST_MAIN(ClaudeOpenUiTests)
#include "claudeopen_ui_tests.moc"
