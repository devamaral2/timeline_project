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

QString makeFolder(Harness &h, const QString &relative) {
    const QString path = h.dir.filePath(relative);
    QDir().mkpath(path);
    return path;
}

QByteArray savedLine(const QString &id, const QString &cwd) {
    return QByteArray("{\"type\":\"user\",\"uuid\":\"u1\",\"sessionId\":\"") + id.toUtf8() + "\",\"cwd\":\"" + cwd.toUtf8()
           + "\",\"message\":{\"role\":\"user\",\"content\":\"hi\"}}\n";
}

// Types a path into a field of the window and presses Enter in it.
void enterPath(Harness &h, const QString &field, const QString &path) {
    QQuickItem *item = h.find(field);
    QVERIFY2(item, qPrintable(field));
    h.click(item);
    item->setProperty("text", path);
    h.key(Qt::Key_Return);
}

// Opens the chooser behind a button: asks again until it is on screen (a click that lands while the
// panel is still being placed can miss).
void openChooser(Harness &h, const QString &button, const QString &field) {
    for (int attempt = 0; attempt < 8 && !h.shown(field); ++attempt) {
        if (QQuickItem *item = h.find(button); item && item->width() > 0)
            h.click(item);
        QTest::qWait(100);
    }
}

} // namespace

// The folder link in the real window (ticket 286): choosing a folder in the new chat, linking,
// changing and unlinking in the project panel, what survives a restart, what a folder that
// vanished does. Everything against the fake server and temporary folders; the link is only
// ever in the (temporary) settings.
class FolderLinkUiTests : public QObject {
    Q_OBJECT

    // The window, signed in, on a server that has three projects.
    struct Window {
        Harness h;
        QString repo;
        QString other;
        explicit Window() {
            h.api.setProjects({kDiario, kCasa, kTimeline});
            h.chat.setPollInterval(20);
            repo = makeFolder(h, "work/casa-app");
            other = makeFolder(h, "work/outro");
            // Folders Claude Code knows, so a local chat starts in them without the trust question.
            testsupport::write(h.claudeJson, "{\"projects\":{\"" + repo.toUtf8() + "\":{\"hasTrustDialogAccepted\":true},\""
                                                 + h.dir.filePath("work/CASA").toUtf8() + "\":{\"hasTrustDialogAccepted\":true}}}");
            h.claudeFolder.addTranscriptText("5e55a10e-0286-4286-8286-000000000286", repo,
                                             savedLine("5e55a10e-0286-4286-8286-000000000286", repo),
                                             QDateTime::currentDateTimeUtc().addSecs(-3600));
            QVERIFY(h.load());
            QVERIFY(h.signIn());
        }
        void open() {
            h.key(Qt::Key_T, Qt::AltModifier);
            QTRY_VERIFY(h.shown("newChat"));
            QTRY_VERIFY(h.shown("newChatProject-2"));
        }
        // A chat of a project with a folder is a local one: its options come next (ticket 288).
        void startLocalChat() {
            QTRY_VERIFY(h.shown("openFolderStart"));
            h.click(h.find("openFolderStart"));
            QTRY_VERIFY(!h.shown("openFolder"));
        }
        // The project panel of the tab in front, which has the project chosen in the new chat.
        void panelOf(int row) {
            open();
            h.click(h.find(QString("newChatProject-%1").arg(row)));
            h.click(h.find("newChatStart"));
            QTRY_VERIFY(!h.shown("newChat"));
            if (h.folderLinks.folderExists(h.api.projects().value(row).id))
                startLocalChat();
            h.workspace.openTool("project");
            QTRY_VERIFY(h.shown("projectFolder"));
        }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    // ---- The new chat: a folder becomes the project ----

    void aFolderChosenInTheNewChatMakesAProjectNamedLikeItAndLinksIt() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatFolder"));
        QTRY_VERIFY(w.h.shown("newChatFolderPath"));
        QVERIFY(!w.h.shown("newChatFolderName")); // no folder yet
        enterPath(w.h, "newChatFolderPath", w.repo);
        QTRY_VERIFY(w.h.shown("newChatFolderName"));
        QCOMPARE(textOf(w.h.find("newChat"), "newChatFolderName"), QString("casa-app"));
        w.h.click(w.h.find("newChatStart"));
        QTRY_VERIFY(!w.h.shown("newChat"));
        QCOMPARE(w.h.api.callCount("createProject"), 1);
        QCOMPARE(w.h.api.calls().last().args.value("name").toString(), QString("casa-app"));
        const QString id = w.h.api.projects().last().id;
        QCOMPARE(w.h.folderLinks.folderOf(id), w.repo);
        // The chat is in that project, a local one in that folder.
        w.startLocalChat();
        QTRY_VERIFY(w.h.claudeCode.last());
        QCOMPARE(w.h.claudeCode.last()->options().cwd, w.repo);
        QTRY_COMPARE(w.h.workspace.activeProjectName(), QString("casa-app"));
        QCOMPARE(w.h.chat.tabs().first().toMap().value("folder").toString(), w.repo);
        // Next time the project is listed as linked, with its folder.
        w.h.key(Qt::Key_T, Qt::AltModifier);
        QTRY_VERIFY(w.h.shown("newChatLinked-3"));
        QVERIFY(!w.h.shown("newChatLinked-1"));
        QVERIFY(textOf(w.h.find("newChat"), "newChatFolderText-3").endsWith("work/casa-app"));
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void theNameOfTheProjectCanBeEditedBeforeConfirming() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatFolder"));
        enterPath(w.h, "newChatFolderPath", w.repo);
        QTRY_VERIFY(w.h.shown("newChatFolderName"));
        w.h.find("newChatFolderName")->setProperty("text", "Reforma da casa");
        w.h.click(w.h.find("newChatStart"));
        QTRY_VERIFY(!w.h.shown("newChat"));
        QCOMPARE(w.h.api.calls().last().args.value("name").toString(), QString("Reforma da casa"));
        QCOMPARE(w.h.folderLinks.folderOf(w.h.api.projects().last().id), w.repo);
    }

    void aFolderNamedLikeAProjectReusesItWhateverTheCase() {
        Window w;
        const QString casa = makeFolder(w.h, "work/CASA");
        w.open();
        w.h.click(w.h.find("newChatFolder"));
        enterPath(w.h, "newChatFolderPath", casa);
        QTRY_VERIFY(w.h.shown("newChatFolderReuse"));
        QVERIFY(textOf(w.h.find("newChat"), "newChatFolderReuse").contains("Casa"));
        w.h.click(w.h.find("newChatStart"));
        QTRY_VERIFY(!w.h.shown("newChat"));
        QCOMPARE(w.h.api.callCount("createProject"), 0);
        QCOMPARE(w.h.api.projects().size(), 3);
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), casa);
        w.startLocalChat();
        QTRY_COMPARE(w.h.workspace.activeProjectName(), QString("Casa"));
    }

    void aRecentFolderCanBeChosenInsteadOfTyped() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatFolder"));
        QTRY_VERIFY(w.h.shown("newChatFolderRecent-0"));
        QCOMPARE(textOf(w.h.find("newChat"), "newChatFolderRecentLabel-0"), QString("casa-app"));
        w.h.click(w.h.find("newChatFolderRecent-0"));
        QTRY_VERIFY(w.h.shown("newChatFolderName"));
        QCOMPARE(textOf(w.h.find("newChat"), "newChatFolderName"), QString("casa-app"));
    }

    void aPathThatIsNotAFolderWarnsAndLinksNothing() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatFolder"));
        enterPath(w.h, "newChatFolderPath", w.h.dir.filePath("nao-existe"));
        QTRY_VERIFY(w.h.shown("newChatFolderError"));
        QVERIFY(!w.h.shown("newChatFolderName"));
        QVERIFY(w.h.shown("newChat"));
        QCOMPARE(w.h.api.callCount("createProject"), 0);
    }

    void aProjectAlreadyLinkedIsMarkedAndStartsTheChatWithItsFolder() {
        Window w;
        QVERIFY(w.h.folderLinks.link(kCasa.id, w.repo));
        w.open();
        QVERIFY(w.h.shown("newChatLinked-1"));
        QVERIFY(!w.h.shown("newChatLinked-0"));
        QVERIFY(!w.h.shown("newChatLinked-2"));
        QCOMPARE(textOf(w.h.find("newChat"), "newChatFolderText-1").contains("casa-app"), true);
        w.h.click(w.h.find("newChatProject-1"));
        w.h.click(w.h.find("newChatStart"));
        QTRY_VERIFY(!w.h.shown("newChat"));
        w.startLocalChat();
        QTRY_COMPARE(w.h.workspace.activeProjectName(), QString("Casa"));
        QCOMPARE(w.h.chat.tabs().first().toMap().value("folder").toString(), w.repo);
        QCOMPARE(w.h.api.callCount("createProject"), 0);
    }

    void aProjectWithoutALinkStartsWithoutAFolder() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatProject-1"));
        w.h.click(w.h.find("newChatStart"));
        QTRY_VERIFY(!w.h.shown("newChat"));
        QCOMPARE(w.h.chat.tabs().first().toMap().value("folder").toString(), QString());
    }

    void aFolderCanBeLinkedChangedAndUnlinkedFromTheNewChatOnAnExistingProject() {
        Window w;
        w.open();
        w.h.click(w.h.find("newChatProject-1"));
        QTRY_VERIFY(w.h.shown("newChatRowLink"));
        QVERIFY(!w.h.shown("newChatRowUnlink"));
        w.h.click(w.h.find("newChatRowLink"));
        QTRY_VERIFY(w.h.shown("newChatRowPath"));
        enterPath(w.h, "newChatRowPath", w.repo);
        QTRY_VERIFY(w.h.shown("newChatLinked-1"));
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), w.repo);
        QVERIFY(w.h.shown("newChat"));
        // The keyboard is the window's again: Enter goes on in the folder.
        w.h.key(Qt::Key_Return);
        QTRY_VERIFY(w.h.shown("openFolderChosen"));
        QCOMPARE(w.h.claudeOpen.folder(), w.repo);
        w.h.key(Qt::Key_Escape);
        QTRY_VERIFY(!w.h.shown("openFolder"));
        w.open();
        // Another folder.
        w.h.click(w.h.find("newChatRowLink"));
        QTRY_VERIFY(w.h.shown("newChatRowPath"));
        enterPath(w.h, "newChatRowPath", w.other);
        QTRY_COMPARE(w.h.folderLinks.folderOf(kCasa.id), w.other);
        // And none.
        w.h.click(w.h.find("newChatRowUnlink"));
        QTRY_VERIFY(!w.h.shown("newChatLinked-1"));
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), QString());
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    // ---- The project panel: link, change, unlink ----

    void theProjectPanelLinksChangesAndUnlinksTheFolder() {
        Window w;
        w.panelOf(1);
        QVERIFY(w.h.shown("projectFolderNone"));
        QVERIFY(!w.h.shown("projectFolderUnlink"));
        openChooser(w.h, "projectFolderLink", "projectFolderPickPath");
        QTRY_VERIFY(w.h.shown("projectFolderPickPath"));
        enterPath(w.h, "projectFolderPickPath", w.repo);
        QTRY_VERIFY(w.h.shown("projectFolderPathText"));
        QVERIFY(textOf(w.h.find("projectFolder"), "projectFolderPathText").endsWith("work/casa-app"));
        QVERIFY(!w.h.shown("projectFolderPickPath")); // the chooser closes by itself
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), w.repo);
        // The tab is a new chat with nothing in it: it goes on in the folder, not on the server.
        QTRY_VERIFY(w.h.shown("openFolderChosen"));
        QCOMPARE(w.h.claudeOpen.folder(), w.repo);
        w.h.claudeOpen.cancel();
        QTRY_VERIFY(!w.h.shown("openFolder"));
        // And whenever it is asked for.
        w.h.click(w.h.find("projectFolderChat"));
        QTRY_VERIFY(w.h.shown("openFolderChosen"));
        QCOMPARE(w.h.claudeOpen.projectName(), QString("Casa"));
        w.h.claudeOpen.cancel();
        QTRY_VERIFY(!w.h.shown("openFolder"));

        openChooser(w.h, "projectFolderLink", "projectFolderPickPath"); // now "Change"
        QTRY_VERIFY(w.h.shown("projectFolderPickPath"));
        enterPath(w.h, "projectFolderPickPath", w.other);
        QTRY_VERIFY(textOf(w.h.find("projectFolder"), "projectFolderPathText").endsWith("work/outro"));
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), w.other);
        w.h.claudeOpen.cancel();
        QTRY_VERIFY(!w.h.shown("openFolder"));

        w.h.click(w.h.find("projectFolderUnlink"));
        QTRY_VERIFY(w.h.shown("projectFolderNone"));
        QVERIFY(!w.h.shown("projectFolderChat"));
        QVERIFY(!w.h.shown("projectFolderPathText"));
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), QString());
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void aPathThatIsNotAFolderIsRefusedInThePanelAndTheLinkStays() {
        Window w;
        QVERIFY(w.h.folderLinks.link(kCasa.id, w.repo));
        w.panelOf(1);
        openChooser(w.h, "projectFolderLink", "projectFolderPickPath");
        enterPath(w.h, "projectFolderPickPath", w.h.dir.filePath("nao-existe"));
        QTRY_VERIFY(w.h.shown("projectFolderPickError"));
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), w.repo);
    }

    void theLinkSurvivesClosingAndReopeningTheApp() {
        Window w;
        w.panelOf(1);
        openChooser(w.h, "projectFolderLink", "projectFolderPickPath");
        enterPath(w.h, "projectFolderPickPath", w.repo);
        QTRY_VERIFY(w.h.shown("projectFolderPathText"));
        w.h.settings.sync();
        // A new run of the app: the same file, read by new objects.
        QSettings again(w.h.dir.filePath("settings.ini"), QSettings::IniFormat);
        FolderLinks fresh(&w.h.session, &w.h.workspace, &again);
        QCOMPARE(fresh.folderOf(kCasa.id), w.repo);
        // Only on this machine: the file the app keeps holds the folder, the API never heard of it.
        QCOMPARE(w.h.api.callCount("createProject"), 0);
        for (const FakeApiClient::Call &call : w.h.api.calls())
            QVERIFY2(!QString(QJsonDocument::fromVariant(call.args).toJson()).contains("casa-app"), qPrintable(call.method));
    }

    void theLinkIsSeparateForEachUserAndServer() {
        Window w;
        QVERIFY(w.h.folderLinks.link(kCasa.id, w.repo));
        w.open();
        QVERIFY(w.h.shown("newChatLinked-1"));
        w.h.key(Qt::Key_Escape);
        // Another user on the same server.
        w.h.store.put({"other-access", "other-refresh", "01USER99999999999999999999", "other@x.io", "Other", w.h.session.baseUrl()});
        w.h.session.restore();
        QTRY_COMPARE(w.h.session.userId(), QString("01USER99999999999999999999"));
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), QString());
        w.open();
        QVERIFY(!w.h.shown("newChatLinked-1"));
        w.h.key(Qt::Key_Escape);
        // The first one again.
        w.h.store.put({"stored-access", "stored-refresh", "01USER00000000000000000000", "me@x.io", "Me", w.h.session.baseUrl()});
        w.h.session.restore();
        QTRY_COMPARE(w.h.folderLinks.folderOf(kCasa.id), w.repo);
        // Another server, the same user.
        const QString url = w.h.session.baseUrl();
        w.h.session.logout();
        QTRY_COMPARE(w.h.session.state(), QString("signedOut"));
        w.h.session.setBaseUrl("https://other.invalid");
        w.h.store.put({"o-access", "o-refresh", "01USER00000000000000000000", "me@x.io", "Me", "https://other.invalid"});
        w.h.session.restore();
        QTRY_COMPARE(w.h.session.state(), QString("signedIn"));
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), QString());
        QVERIFY(w.h.folderLinks.link(kCasa.id, w.other));
        w.h.session.logout();
        QTRY_COMPARE(w.h.session.state(), QString("signedOut"));
        w.h.session.setBaseUrl(url);
        w.h.store.put({"stored-access", "stored-refresh", "01USER00000000000000000000", "me@x.io", "Me", url});
        w.h.session.restore();
        QTRY_COMPARE(w.h.session.state(), QString("signedIn"));
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), w.repo);
    }

    // ---- A folder that vanished ----

    void aFolderThatVanishedWarnsInThePanelAndOffersAnotherOne() {
        Window w;
        const QString gone = makeFolder(w.h, "work/gone");
        w.panelOf(1); // a chat of Casa made before it had a folder
        QVERIFY(w.h.folderLinks.link(kCasa.id, gone));
        QVERIFY(QDir(gone).removeRecursively());
        w.h.folderLinks.refresh(); // as a panel does when it opens
        QTRY_VERIFY(w.h.shown("projectFolderMissing"));
        QVERIFY(textOf(w.h.find("projectFolder"), "projectFolderPathText").endsWith("work/gone"));
        openChooser(w.h, "projectFolderLink", "projectFolderPickPath"); // "Choose another folder"
        QTRY_VERIFY(w.h.shown("projectFolderPickPath"));
        enterPath(w.h, "projectFolderPickPath", w.repo);
        QTRY_VERIFY(!w.h.shown("projectFolderMissing"));
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), w.repo);
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void aFolderThatVanishedWarnsInTheNewChatAndOffersAnotherOne() {
        Window w;
        const QString gone = makeFolder(w.h, "work/gone");
        QVERIFY(w.h.folderLinks.link(kCasa.id, gone));
        QVERIFY(QDir(gone).removeRecursively());
        w.open();
        QVERIFY(w.h.shown("newChatMissing-1"));
        QVERIFY(!w.h.shown("newChatMissing-0"));
        w.h.click(w.h.find("newChatProject-1"));
        QTRY_VERIFY(w.h.shown("newChatRowLink"));
        w.h.click(w.h.find("newChatRowLink"));
        QTRY_VERIFY(w.h.shown("newChatRowPath"));
        enterPath(w.h, "newChatRowPath", w.repo);
        QTRY_VERIFY(!w.h.shown("newChatMissing-1"));
        QCOMPARE(w.h.folderLinks.folderOf(kCasa.id), w.repo);
    }

    // A project linked to a folder is a chat on this computer: with the folder gone, no server chat takes its place.
    void aFolderThatVanishedStartsNoChatUntilAnotherOneIsChosenOrTheLinkIsGone() {
        Window w;
        const QString gone = makeFolder(w.h, "work/gone");
        QVERIFY(w.h.folderLinks.link(kCasa.id, gone));
        QVERIFY(QDir(gone).removeRecursively());
        w.open();
        w.h.click(w.h.find("newChatProject-1"));
        const int tabs = int(w.h.chat.tabs().size());
        w.h.click(w.h.find("newChatStart"));
        w.h.key(Qt::Key_Return);
        QTest::qWait(50);
        QVERIFY(w.h.shown("newChat"));
        QCOMPARE(int(w.h.chat.tabs().size()), tabs);
        QVERIFY(w.h.chat.tabs().first().toMap().value("projectName").toString().isEmpty());
        QVERIFY(w.h.shown("newChatMissing-1"));
        QVERIFY(w.h.shown("newChatRowLink"));
        QVERIFY(!w.h.find("newChatStart")->property("enabled").toBool());
        // Without the link it is an ordinary project with no folder.
        QTRY_VERIFY(w.h.shown("newChatRowUnlink"));
        w.h.click(w.h.find("newChatRowUnlink"));
        QTRY_VERIFY(w.h.find("newChatStart")->property("enabled").toBool());
        w.h.click(w.h.find("newChatStart"));
        QTRY_VERIFY(!w.h.shown("newChat"));
        QCOMPARE(w.h.chat.tabs().first().toMap().value("projectName").toString(), QString("Casa"));
        QVERIFY(w.h.chat.tabs().first().toMap().value("folder").toString().isEmpty());
        QVERIFY(w.h.claudeCode.processes().isEmpty());
    }

    // The same through the folder row's own name of an existing project.
    void typingTheNameOfAProjectWhoseFolderVanishedShowsItInsteadOfStarting() {
        Window w;
        const QString gone = makeFolder(w.h, "work/gone");
        QVERIFY(w.h.folderLinks.link(kCasa.id, gone));
        QVERIFY(QDir(gone).removeRecursively());
        w.open();
        w.h.click(w.h.find("newChatNew"));
        QTRY_VERIFY(w.h.shown("newChatName"));
        w.h.type("casa"); // the field has the focus
        QTRY_COMPARE(w.h.find("newChatName")->property("text").toString(), QString("casa"));
        w.h.key(Qt::Key_Return);
        QTest::qWait(50);
        QVERIFY(w.h.shown("newChat"));
        QTRY_VERIFY(w.h.shown("newChatRowUnlink"));
        QVERIFY(w.h.chat.tabs().first().toMap().value("projectName").toString().isEmpty());
    }
};

QTEST_MAIN(FolderLinkUiTests)
#include "folderlink_ui_tests.moc"
