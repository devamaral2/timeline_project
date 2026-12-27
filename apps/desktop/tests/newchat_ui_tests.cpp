#include <QQuickItem>
#include <QQuickWindow>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

namespace {

QString textOf(QQuickItem *from, const QString &name) {
    QQuickItem *found = testsupport::item(from, name);
    return found ? found->property("text").toString() : QStringLiteral("<missing %1>").arg(name);
}

const Project kDiario{"01PROJDIARIO", "diario", true};
const Project kCasa{"01PROJCASA", "Casa", false};
const Project kTimeline{"01PROJTIMELINE", "timeline_project", false};

// The last `sendRequest` the app made to the fake server.
QVariantMap lastSend(const Harness &h) {
    QVariantMap last;
    for (const FakeApiClient::Call &call : h.api.calls())
        if (call.method == "sendRequest")
            last = call.args;
    return last;
}

} // namespace

// The new chat flow in the real window (ticket 285): the three ways in, the choice of the Project
// (an existing one or a new one), what the first message carries and the card in the execution
// drawer. Everything against the fake server; nothing here has a folder (that is another ticket).
class NewChatUiTests : public QObject {
    Q_OBJECT

    // The window, signed in, on a server that has three projects.
    struct Window {
        Harness h;
        explicit Window() {
            h.api.setProjects({kDiario, kCasa, kTimeline});
            h.chat.setPollInterval(20);
            QVERIFY(h.load());
            QVERIFY(h.signIn());
        }
        // The flow, open and with its projects listed.
        void open() {
            h.key(Qt::Key_T, Qt::AltModifier);
            QTRY_VERIFY(h.shown("newChat"));
            QTRY_VERIFY(h.shown("newChatProject-2"));
        }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void theIconThePlusAndAltTOpenTheSameFlowAndEscClosesIt() {
        Window w;
        QVERIFY(!w.h.shown("newChat"));
        w.h.click(w.h.find("newChatButton"));
        QTRY_VERIFY(w.h.shown("newChat"));
        w.h.key(Qt::Key_Escape);
        QTRY_VERIFY(!w.h.shown("newChat"));
        w.h.click(w.h.find("newTabButton"));
        QTRY_VERIFY(w.h.shown("newChat"));
        w.h.key(Qt::Key_Escape);
        QTRY_VERIFY(!w.h.shown("newChat"));
        w.h.key(Qt::Key_T, Qt::AltModifier);
        QTRY_VERIFY(w.h.shown("newChat"));
        // The same one: it lists the projects of the server, the personal one first.
        QTRY_VERIFY(w.h.shown("newChatProject-2"));
        QCOMPARE(textOf(w.h.find("newChat"), "newChatProjectName-0"), QString("diario"));
        QCOMPARE(textOf(w.h.find("newChat"), "newChatProjectName-1"), QString("Casa"));
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    // Ticket 289: Ctrl+O is one more way into the same flow; there is no "open a folder" of its own.
    void controlOOpensTheNewChatToo() {
        Window w;
        w.h.key(Qt::Key_O, Qt::ControlModifier);
        QTRY_VERIFY(w.h.shown("newChat"));
        QVERIFY(!w.h.find("openFolder"));
        w.h.key(Qt::Key_Escape);
        QTRY_VERIFY(!w.h.shown("newChat"));
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void anExistingProjectOpensATabInItAndTheFirstMessageCarriesItsId() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatProject-1"));
        w.h.click(w.h.find("newChatStart"));
        QTRY_VERIFY(w.h.find("composerInput")->hasActiveFocus()); // the message can be typed at once
        QTRY_VERIFY(!w.h.shown("newChat"));
        QCOMPARE(w.h.chat.activeConversationId(), QString());
        QTRY_COMPARE(w.h.workspace.activeProjectName(), QString("Casa"));
        QCOMPARE(w.h.chat.tabs().first().toMap().value("projectName").toString(), QString("Casa"));

        w.h.click(w.h.find("composerInput"));
        w.h.type("quanto custa a reforma");
        w.h.key(Qt::Key_Return);
        QTRY_COMPARE(w.h.api.callCount("sendRequest"), 1);
        QCOMPARE(lastSend(w.h).value("projectId").toString(), kCasa.id);
        // The tab keeps the project the user chose once the conversation exists.
        QTRY_VERIFY(!w.h.chat.activeConversationId().isEmpty());
        QCOMPARE(w.h.workspace.activeProjectName(), QString("Casa"));
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void aMessageSentLaterInTheSameConversationDoesNotAskForAProjectAgain() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatProject-1"));
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        w.h.click(w.h.find("composerInput"));
        w.h.type("primeira");
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.chat.activeConversationId().isEmpty());
        w.h.api.finishRequest(w.h.chat.activeConversationId(), "ok");
        w.h.click(w.h.find("composerInput"));
        w.h.type("segunda");
        w.h.key(Qt::Key_Return);
        QTRY_COMPARE(w.h.api.callCount("sendRequest"), 2);
        QCOMPARE(lastSend(w.h).value("projectId").toString(), QString());
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    // ---- The Project: a new one, or the one the name already is ----

    void aNewProjectIsMadeFromANameAndTheFirstMessageCarriesItsId() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatNew"));
        QTRY_VERIFY(w.h.shown("newChatName"));
        w.h.type("Reforma");
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        QCOMPARE(w.h.api.callCount("createProject"), 1);
        QCOMPARE(w.h.api.calls().last().args.value("name").toString(), QString("Reforma"));
        QCOMPARE(w.h.api.projects().last().name, QString("Reforma"));
        QTRY_COMPARE(w.h.workspace.activeProjectName(), QString("Reforma"));
        w.h.click(w.h.find("composerInput"));
        w.h.type("orcamento");
        w.h.key(Qt::Key_Return);
        QTRY_COMPARE(w.h.api.callCount("sendRequest"), 1);
        QCOMPARE(lastSend(w.h).value("projectId").toString(), w.h.api.projects().last().id);
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void aNameThatIsAProjectWhateverTheCaseIsReusedAndNothingIsCreated() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatNew"));
        QTRY_VERIFY(w.h.shown("newChatName"));
        w.h.type("  CASA ");
        QTRY_VERIFY(w.h.shown("newChatReuse"));
        QVERIFY(textOf(w.h.find("newChat"), "newChatReuse").contains("Casa"));
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        QCOMPARE(w.h.api.callCount("createProject"), 0);
        QCOMPARE(w.h.api.projects().size(), 3);
        QTRY_COMPARE(w.h.workspace.activeProjectName(), QString("Casa"));
        w.h.click(w.h.find("composerInput"));
        w.h.type("oi");
        w.h.key(Qt::Key_Return);
        QTRY_COMPARE(w.h.api.callCount("sendRequest"), 1);
        QCOMPARE(lastSend(w.h).value("projectId").toString(), kCasa.id);
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void theNameOfTheServersListThatThisAppDidNotKnowIsReusedToo() {
        Window w;
        w.open();
        // Another device made it after this window read the list: the server answers 409.
        w.h.api.setProjects({kDiario, kCasa, kTimeline, {"01PROJOUTRO", "Outro", false}});
        w.h.click(w.h.find("newChatNew"));
        QTRY_VERIFY(w.h.shown("newChatName"));
        w.h.type("outro");
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        QTRY_COMPARE(w.h.workspace.activeProjectName(), QString("Outro"));
        w.h.click(w.h.find("composerInput"));
        w.h.type("oi");
        w.h.key(Qt::Key_Return);
        QTRY_COMPARE(w.h.api.callCount("sendRequest"), 1);
        QCOMPARE(lastSend(w.h).value("projectId").toString(), QString("01PROJOUTRO"));
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void aNameThatIsNotValidWarnsAndCreatesNothing() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatNew"));
        QTRY_VERIFY(w.h.shown("newChatName"));
        // Only spaces: nothing to name.
        w.h.type("   ");
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(w.h.shown("newChatError"));
        QVERIFY(textOf(w.h.find("newChat"), "newChatError").contains("name"));
        QVERIFY(w.h.shown("newChat"));
        // 61 characters: one too many (a character counts once, whatever it takes to write).
        w.h.type("a");
        QTRY_VERIFY(!w.h.shown("newChatError")); // typing again takes the warning away
        w.h.find("newChatName")->setProperty("text", QString(60, 'b') + QString::fromUtf8("\xF0\x9F\x98\x80"));
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(w.h.shown("newChatError"));
        QVERIFY(textOf(w.h.find("newChat"), "newChatError").contains("60"));
        QCOMPARE(w.h.api.callCount("createProject"), 0);
        QVERIFY(w.h.shown("newChat"));
        // Sixty is fine (an emoji is one).
        w.h.find("newChatName")->setProperty("text", QString(59, 'b') + QString::fromUtf8("\xF0\x9F\x98\x80"));
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        QCOMPARE(w.h.api.callCount("createProject"), 1);
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void whenTheServerFailsTheFlowStaysOpenWithTheWarning() {
        Window w;
        w.open();
        w.h.api.failNext("createProject", {ApiError::Unavailable, 503, 0, {}});
        w.h.click(w.h.find("newChatNew"));
        QTRY_VERIFY(w.h.shown("newChatName"));
        w.h.type("Reforma");
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(w.h.shown("newChatError"));
        QVERIFY(w.h.shown("newChat"));
        QCOMPARE(w.h.chat.tabs().size(), 1);
        // Again, and it works.
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        QTRY_COMPARE(w.h.workspace.activeProjectName(), QString("Reforma"));
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    // ---- Few keys ----

    void theLastProjectUsedComesChosenAndTheKeysAreEnough() {
        Window w;
        w.open();
        // The first time the personal one is chosen.
        QCOMPARE(w.h.newChat.current(), 0);
        w.h.key(Qt::Key_Down);
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        QTRY_COMPARE(w.h.workspace.activeProjectName(), QString("Casa"));
        // The next time Casa is already chosen: Alt+T and Enter.
        w.h.key(Qt::Key_T, Qt::AltModifier);
        QTRY_VERIFY(w.h.shown("newChatProject-2"));
        QCOMPARE(w.h.newChat.current(), 1);
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        QCOMPARE(w.h.chat.tabs().size(), 1); // the empty tab nobody typed in is reused
        QCOMPARE(w.h.workspace.activeProjectName(), QString("Casa"));
        w.h.click(w.h.find("composerInput"));
        w.h.type("oi");
        w.h.key(Qt::Key_Return);
        QTRY_COMPARE(w.h.api.callCount("sendRequest"), 1);
        QCOMPARE(lastSend(w.h).value("projectId").toString(), kCasa.id);
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void aProjectMadeHereIsTheNextOneChosenAndAStaleLastProjectFallsBackToThePersonalOne() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatNew"));
        QTRY_VERIFY(w.h.shown("newChatName"));
        w.h.type("Reforma");
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        w.h.key(Qt::Key_T, Qt::AltModifier);
        QTRY_VERIFY(w.h.shown("newChatProject-3"));
        QCOMPARE(w.h.newChat.current(), 3);
        w.h.key(Qt::Key_Escape);
        // The project was removed on the server (it could be): the personal one is chosen.
        w.h.api.setProjects({kDiario, kCasa});
        w.h.key(Qt::Key_T, Qt::AltModifier);
        QTRY_VERIFY(w.h.shown("newChatProject-1"));
        QTRY_COMPARE(w.h.newChat.current(), 0);
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    // ---- The card of the chat made ----

    void theCardIsInTheExecutionDrawerAtOnceAsPreparingAndTheTaskOfTheApiTakesItOverWithoutADuplicate() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatProject-1"));
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        QVERIFY(!w.h.shown("executionDrawer"));
        w.h.click(w.h.find("composerInput"));
        w.h.type("quanto custa a reforma");
        // The server has not answered yet.
        w.h.api.holdReplies(true);
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(w.h.shown("executionDrawer"));
        QVERIFY(w.h.api.heldCount() > 0);
        QCOMPARE(textOf(w.h.find("executionDrawer"), "executionCount"), QString("1"));
        QCOMPARE(textOf(w.h.find("executionDrawer"), "executionStatus"), QString("Preparing"));
        // Still the server's slowness: the card is there, the list is empty.
        QCOMPARE(w.h.api.callCount("sendRequest"), 1);
        w.h.api.holdReplies(false);
        QTRY_VERIFY(!w.h.chat.activeConversationId().isEmpty());
        const QString id = w.h.chat.activeConversationId();
        // Known by its id, still the card of the message ("preparing"), and just one.
        QTRY_VERIFY(w.h.shown("executionRow-" + id));
        QCOMPARE(textOf(w.h.find("executionDrawer"), "executionCount"), QString("1"));
        QCOMPARE(textOf(w.h.find("executionRow-" + id), "executionStatus"), QString("Preparing"));
        // The API lists the thread with the same id: it takes the row, there is still one.
        ThreadItem thread;
        thread.id = id;
        thread.kind = "chat";
        thread.status = "running";
        thread.title = "quanto custa a reforma";
        thread.projectId = kCasa.id;
        w.h.api.setThreads({thread});
        w.h.threads.refresh();
        QTRY_COMPARE(textOf(w.h.find("executionRow-" + id), "executionStatus"), QString("Running"));
        QCOMPARE(textOf(w.h.find("executionDrawer"), "executionCount"), QString("1"));
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void aChatThatFailedToSendLeavesNoCard() {
        Window w;
        w.open();
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(!w.h.shown("newChat"));
        w.h.api.failNext("sendRequest", {ApiError::Unavailable, 503, 0, {}});
        w.h.api.holdReplies(true);
        w.h.click(w.h.find("composerInput"));
        w.h.type("oi");
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(w.h.shown("executionDrawer"));
        w.h.api.holdReplies(false);
        QTRY_VERIFY(!w.h.shown("executionDrawer"));
        QVERIFY_NO_QML_WARNINGS(w.h);
    }
};

QTEST_MAIN(NewChatUiTests)
#include "newchat_ui_tests.moc"
