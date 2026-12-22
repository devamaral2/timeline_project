#include <QDBusConnection>
#include <QDBusContext>
#include <QDBusMessage>
#include <QProcess>
#include <QStandardPaths>
#include <QTemporaryDir>
#include <QtTest>

#include "appearance.h"

// The portal's Settings, as xdg-desktop-portal serves them on Linux Mint.
class FakePortal : public QObject, protected QDBusContext {
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "org.freedesktop.portal.Settings")

public:
    uint scheme = 1;

public slots:
    QDBusVariant Read(const QString &group, const QString &key) {
        if (group != "org.freedesktop.appearance" || key != "color-scheme")
            sendErrorReply("org.freedesktop.portal.Error.NotFound", "Requested setting not found");
        // `Read` wraps the value twice.
        return QDBusVariant(QVariant::fromValue(QDBusVariant(scheme)));
    }
};

class AppearanceTests : public QObject {
    Q_OBJECT

    QProcess m_bus;
    QTemporaryDir m_dir;
    QString m_address;

private slots:
    // A bus of its own, which starts no service: never the session's, nor a portal installed here.
    void initTestCase() {
        const QString daemon = QStandardPaths::findExecutable("dbus-daemon");
        if (daemon.isEmpty())
            QSKIP("no dbus-daemon");
        QFile config(m_dir.filePath("bus.conf"));
        QVERIFY(config.open(QIODevice::WriteOnly));
        config.write(R"(<busconfig><type>session</type><listen>unix:tmpdir=/tmp</listen>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>)");
        config.close();
        m_bus.start(daemon, {"--config-file=" + config.fileName(), "--nofork", "--print-address"});
        QVERIFY(m_bus.waitForReadyRead(5000));
        m_address = QString::fromUtf8(m_bus.readLine()).trimmed();
        QVERIFY(!m_address.isEmpty());
    }

    void cleanupTestCase() {
        m_bus.kill();
        m_bus.waitForFinished(2000);
    }

    void withoutAPortalThereIsNoPreference() {
        Appearance appearance(QDBusConnection::connectToBus(m_address, "app-alone"));
        QSignalSpy changed(&appearance, &Appearance::changed);
        appearance.start();
        QCOMPARE(appearance.scheme(), Appearance::NoPreference);
        QCOMPARE(changed.count(), 0);
    }

    void theSettingIsReadAndFollowedLive() {
        // The portal answers on a thread of its own, since the first read waits for it.
        QThread thread;
        FakePortal portal;
        QDBusConnection server = QDBusConnection::connectToBus(m_address, "portal");
        portal.moveToThread(&thread);
        thread.start();
        QVERIFY(server.registerObject("/org/freedesktop/portal/desktop", &portal, QDBusConnection::ExportAllSlots));
        QVERIFY(server.registerService("org.freedesktop.portal.Desktop"));

        Appearance appearance(QDBusConnection::connectToBus(m_address, "app"));
        appearance.start();
        QCOMPARE(appearance.scheme(), Appearance::PrefersDark);

        auto announce = [&](const QString &group, const QString &key, uint value) {
            QDBusMessage signal = QDBusMessage::createSignal("/org/freedesktop/portal/desktop",
                                                             "org.freedesktop.portal.Settings", "SettingChanged");
            signal << group << key << QVariant::fromValue(QDBusVariant(value));
            QVERIFY(server.send(signal));
        };
        announce("org.freedesktop.appearance", "contrast", 0);
        announce("org.freedesktop.appearance", "color-scheme", 2);
        QTRY_COMPARE(appearance.scheme(), Appearance::PrefersLight);
        announce("org.freedesktop.appearance", "color-scheme", 1);
        QTRY_COMPARE(appearance.scheme(), Appearance::PrefersDark);

        server.unregisterObject("/org/freedesktop/portal/desktop");
        thread.quit();
        QVERIFY(thread.wait(3000));
    }
};

QTEST_GUILESS_MAIN(AppearanceTests)
#include "appearance_tests.moc"
