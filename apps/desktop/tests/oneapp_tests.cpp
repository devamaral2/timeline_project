#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QProcess>
#include <QTemporaryDir>
#include <QtTest>

// The real program, offscreen, in a home of its own and with no server and no keyring.
class OneAppTests : public QObject {
    Q_OBJECT

private slots:
    void init() {
        m_dir = std::make_unique<QTemporaryDir>();
        for (const QString &folder : {"run", "config", "cache", "data"})
            QDir().mkpath(m_dir->filePath(folder));
        QFile::setPermissions(m_dir->filePath("run"), QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    }

    void openingItAgainEndsAtOnceAndAKilledOneIsReplaced() {
        QProcess first;
        start(first, {"--background"});
        QTRY_VERIFY_WITH_TIMEOUT(QFile::exists(m_dir->filePath("run/candeia.sock")), 20000);

        // What a site can put in the link changes nothing: the second one only says "show" and ends.
        for (const QStringList &arguments : {QStringList{}, QStringList{"--background"},
                                             QStringList{"candeia://open?server=https://evil.example&run=touch%20/tmp/x"}}) {
            QProcess second;
            start(second, arguments);
            QVERIFY(second.waitForFinished(20000));
            QCOMPARE(second.exitStatus(), QProcess::NormalExit);
            QCOMPARE(second.exitCode(), 0);
        }
        QCOMPARE(first.state(), QProcess::Running);
        QFile settings(m_dir->filePath("config/candeia/candeia.conf"));
        QVERIFY(settings.open(QIODevice::ReadOnly));
        QVERIFY(!settings.readAll().contains("evil"));

        first.kill();
        QVERIFY(first.waitForFinished());
        QProcess next;
        start(next, {"--background"});
        QTest::qWait(1500);
        QCOMPARE(next.state(), QProcess::Running);
        next.kill();
        QVERIFY(next.waitForFinished());
    }

private:
    void start(QProcess &process, const QStringList &arguments) {
        QProcessEnvironment environment = QProcessEnvironment::systemEnvironment();
        environment.remove("CANDEIA_URL");
        environment.insert("HOME", m_dir->path());
        environment.insert("XDG_RUNTIME_DIR", m_dir->filePath("run"));
        environment.insert("XDG_CONFIG_HOME", m_dir->filePath("config"));
        environment.insert("XDG_CACHE_HOME", m_dir->filePath("cache"));
        environment.insert("XDG_DATA_HOME", m_dir->filePath("data"));
        environment.insert("QT_QPA_PLATFORM", "offscreen");
        process.setProcessEnvironment(environment);
        process.setProcessChannelMode(QProcess::ForwardedChannels);
        process.start(CANDEIA_BINARY, arguments);
        QVERIFY(process.waitForStarted());
    }

    std::unique_ptr<QTemporaryDir> m_dir;
};

QTEST_MAIN(OneAppTests)
#include "oneapp_tests.moc"
