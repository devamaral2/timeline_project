#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "machinereporter.h"
#include "remotefolders.h"
#include "remoteturnrunner.h"
#include "testsupport.h"

using testsupport::Harness;

// The window that closes and the app that stays (ADR 0101), on the real Main.qml.
class BackgroundUiTests : public QObject {
    Q_OBJECT

private slots:
    void closingTheWindowHidesItAndOpeningAgainBringsItBack() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.background.setEnabled(true);
        QSignalSpy quit(&h.chat, &Chat::quitApproved);
        h.window()->close();
        QTRY_VERIFY(!h.window()->isVisible());
        QCOMPARE(quit.count(), 0);
        emit h.background.showRequested();
        QTRY_VERIFY(h.window()->isVisible());
        h.key(Qt::Key_Q, Qt::ControlModifier); // Ctrl+Q quits even so
        QCOMPARE(quit.count(), 1);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void turnedOffTheWindowQuits() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QSignalSpy quit(&h.chat, &Chat::quitApproved);
        h.window()->close();
        QCOMPARE(quit.count(), 1);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void withoutASessionTheWindowQuits() {
        Harness h;
        QVERIFY(h.load());
        h.session.restore();
        QTRY_COMPARE(h.session.state(), QString("signedOut"));
        h.background.setEnabled(true);
        QSignalSpy quit(&h.chat, &Chat::quitApproved);
        h.window()->close();
        QCOMPARE(quit.count(), 1);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    // The end of the desktop's session is not held by a window that would hide or ask.
    void theEndOfTheDesktopClosesTheWindow() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.background.setEnabled(true);
        h.background.setEnding();
        QVERIFY(h.window()->close());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theSwitchIsInTheFooter() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_VERIFY(h.shown("sidebarBackground"));
        h.click(h.find("sidebarBackground"));
        QVERIFY(QFile::exists(h.autostartFile));
        QTRY_VERIFY(h.find("sidebarBackground")->property("active").toBool());
        h.click(h.find("sidebarBackground"));
        QVERIFY(!QFile::exists(h.autostartFile));
        QTRY_VERIFY(!h.find("sidebarBackground")->property("active").toBool());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    // Started at login: no window, and the computer still tells about itself and answers the web.
    void withNoWindowTheComputerStillAnswersTheWeb() {
        const QString machine = QStringLiteral("00000000-0000-4000-8000-0000000000aa");
        Harness h(true);
        QVERIFY(h.load());
        LlamaHost host;
        MachineReporter reporter(&h.api, &h.session, &h.settings, {"mesa", "me", "0.4.0"}, {});
        RemoteTurnRunner runner(&h.api, &h.session, &host, &h.localChats, machine);
        runner.setPollGap(10);
        RemoteFolders folders(&h.api, &h.session, &h.folderLinks, machine);
        folders.setHome(h.dir.path());
        connect(&runner, &RemoteTurnRunner::folderRequested, &folders, &RemoteFolders::handle);
        h.api.setOrderWait(20);
        QVERIFY(h.signIn());
        MachineOrder order;
        order.requestId = "request-1";
        order.kind = "folders";
        h.api.pushFolderRequest(order);
        QTRY_VERIFY_WITH_TIMEOUT(h.api.folderAnswer("request-1").has_value(), 5000);
        QCOMPARE(h.api.folderAnswer("request-1")->value("result").toString(), QString("folders"));
        QTRY_VERIFY(h.api.machineReports().size() > 0);
        QVERIFY(!h.window()->isVisible());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void withNoWindowAndNoSessionTheLoginIsShown() {
        Harness h(true);
        QVERIFY(h.load());
        h.session.restore();
        QTRY_VERIFY(h.window()->isVisible());
        QVERIFY(h.shown("loginView"));
        QVERIFY_NO_QML_WARNINGS(h);
    }
};

QTEST_MAIN(BackgroundUiTests)
#include "background_ui_tests.moc"
