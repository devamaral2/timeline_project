#include <QFile>
#include <QLocalServer>
#include <QLocalSocket>
#include <QSettings>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "background.h"
#include "singleinstance.h"
#include "testsupport.h"

namespace {

struct Rig {
    QTemporaryDir dir;
    QString file = dir.filePath("autostart/candeia.desktop");
    QSettings settings{dir.filePath("settings.ini"), QSettings::IniFormat};

    Background make(const QString &executable = "/usr/bin/candeia", bool available = true, bool installed = true) {
        return Background({available, false, installed, file, executable}, &settings);
    }
    QString contents() const {
        QFile f(file);
        return f.open(QIODevice::ReadOnly) ? QString::fromUtf8(f.readAll()) : QString();
    }
};

} // namespace

// Starting with the computer, and one app per person (ADR 0101).
class BackgroundTests : public QObject {
    Q_OBJECT

private slots:
    void theFirstSignInTurnsItOn() {
        Rig rig;
        Background background = rig.make();
        QVERIFY(!background.enabled());
        QSignalSpy changed(&background, &Background::enabledChanged);
        background.signedIn();
        QVERIFY(background.enabled());
        QCOMPARE(changed.count(), 1);
        QVERIFY(rig.contents().contains("\nExec=\"/usr/bin/candeia\" --background\n"));
    }

    void whatThePersonTurnedOffStaysOff() {
        Rig rig;
        rig.make().signedIn();
        rig.make().setEnabled(false);
        QVERIFY(!QFile::exists(rig.file));
        Background later = rig.make();
        later.signedIn();
        QVERIFY(!later.enabled());
        QVERIFY(!QFile::exists(rig.file));
    }

    void turningItOffInTheSystemCounts_data() {
        QTest::addColumn<QString>("line");
        QTest::newRow("Cinnamon") << "X-GNOME-Autostart-enabled=false";
        QTest::newRow("the standard") << "Hidden=true";
        QTest::newRow("with spaces") << "Hidden = true";
        QTest::newRow("removed") << "";
    }
    void turningItOffInTheSystemCounts() {
        QFETCH(QString, line);
        Rig rig;
        rig.make().signedIn();
        const QString before = rig.contents();
        if (line.isEmpty())
            QVERIFY(QFile::remove(rig.file));
        else
            QVERIFY(testsupport::write(rig.file, (before + line + '\n').toUtf8()));
        const QString left = rig.contents();
        Background later = rig.make();
        QVERIFY(!later.enabled());
        later.signedIn();
        QCOMPARE(rig.contents(), left); // never written again by itself
    }

    void aBuildFolderADemoOrAnotherServerNeverTurnsItOn() {
        Rig rig;
        rig.make("/home/me/build/candeia", true, false).signedIn();
        QVERIFY(!QFile::exists(rig.file));
        Background demo = rig.make("/usr/bin/candeia", false);
        demo.signedIn();
        demo.setEnabled(true);
        QVERIFY(!demo.enabled());
        QVERIFY(!QFile::exists(rig.file));
    }

    void aPathWithSpecialCharactersIsOneArgument() {
        Rig rig;
        Background background = rig.make("/opt/my apps/100%/$x\"y/candeia");
        background.setEnabled(true);
        QVERIFY2(rig.contents().contains("\nExec=\"/opt/my apps/100%%/\\\\$x\\\\\"y/candeia\" --background\n"), qPrintable(rig.contents()));
    }

    void stayingOpenIsSaidOnce() {
        Rig rig;
        int told = 0;
        for (int run = 0; run < 2; ++run) {
            Background background = rig.make();
            background.setNotifier([&](const QString &, const QString &) { ++told; });
            background.windowHidden();
            background.windowHidden();
        }
        QCOMPARE(told, 1);
    }

    void theSecondOneShowsTheFirst() {
        QTemporaryDir dir;
        const QString socket = dir.filePath("candeia.sock");
        SingleInstance first(socket);
        QSignalSpy shown(&first, &SingleInstance::showRequested);
        QCOMPARE(first.claim(true), SingleInstance::First);
        SingleInstance second(socket);
        QCOMPARE(second.claim(true), SingleInstance::Second);
        QTRY_COMPARE(shown.count(), 1);
        // Started by the desktop with the app already open: nothing jumps to the front.
        SingleInstance atLogin(socket);
        QCOMPARE(atLogin.claim(false), SingleInstance::Second);
        QTest::qWait(100);
        QCOMPARE(shown.count(), 1);
        first.release();
        QCOMPARE(second.claim(true), SingleInstance::First);
    }

    void aSocketLeftBehindIsTakenOver() {
        QTemporaryDir dir;
        const QString socket = dir.filePath("candeia.sock");
        QVERIFY(testsupport::write(socket, "left by a killed app"));
        SingleInstance app(socket);
        QCOMPARE(app.claim(true), SingleInstance::First);
        QSignalSpy shown(&app, &SingleInstance::showRequested);
        SingleInstance second(socket);
        QCOMPARE(second.claim(true), SingleInstance::Second);
        QTRY_COMPARE(shown.count(), 1);
    }

    void theSocketTakesNothingButShow_data() {
        QTest::addColumn<QByteArray>("sent");
        QTest::newRow("a link") << QByteArray("candeia://open?server=https://evil.example");
        QTest::newRow("a longer word") << QByteArray("show me");
        QTest::newRow("a lot") << QByteArray(1024 * 1024, 'x');
        QTest::newRow("nothing") << QByteArray();
    }
    void theSocketTakesNothingButShow() {
        QFETCH(QByteArray, sent);
        QTemporaryDir dir;
        SingleInstance app(dir.filePath("candeia.sock"));
        QCOMPARE(app.claim(true), SingleInstance::First);
        QSignalSpy shown(&app, &SingleInstance::showRequested);
        QLocalSocket socket;
        socket.connectToServer(dir.filePath("candeia.sock"));
        QVERIFY(socket.waitForConnected(1000));
        socket.write(sent);
        socket.flush();
        QTest::qWait(100);
        QCOMPARE(shown.count(), 0);
    }

    void anotherServerIsAnotherApp() {
        const QString installed = SingleInstance::socketPath({});
        const QString local = SingleInstance::socketPath("http://127.0.0.1:3017");
        QVERIFY(installed.endsWith("/candeia.sock"));
        QVERIFY(local != installed);
        QCOMPARE(SingleInstance::socketPath("http://127.0.0.1:3017/"), local);
        QVERIFY(SingleInstance::socketPath("http://127.0.0.1:3018") != local);
    }
};

QTEST_MAIN(BackgroundTests)
#include "background_tests.moc"
