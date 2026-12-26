#include <QDir>
#include <QFile>
#include <QSettings>
#include <QTemporaryDir>
#include <QtTest>

#include <sys/stat.h>

#include "privatefiles.h"

namespace {

// The permission bits as `ls -l` shows them.
int mode(const QString &path) {
    struct stat info {};
    return ::stat(QFile::encodeName(path).constData(), &info) == 0 ? int(info.st_mode & 0777) : -1;
}

} // namespace

// What the app keeps on disk (settings with the folders and the unsent chat text, the catalog of the
// server) can be read by the user alone.
class PrivateFilesTests : public QObject {
    Q_OBJECT

private slots:
    // The usual umask: what nobody closes is born readable by the other users.
    void initTestCase() { ::umask(022); }

    void aNewFileIsBornTheOwnersInAFolderOfItsOwn() {
        QTemporaryDir dir;
        const QString file = dir.filePath("config/candeia/candeia.conf");
        QVERIFY(keepPrivate(file));
        QCOMPARE(mode(dir.filePath("config/candeia")), 0700);
        QCOMPARE(mode(file), 0600);
    }

    void whatAlreadyExistedIsClosedAndKeepsItsContent() {
        QTemporaryDir dir;
        const QString folder = dir.filePath("candeia");
        const QString file = folder + "/candeia.conf";
        QVERIFY(QDir().mkpath(folder));
        {
            QFile old(file);
            QVERIFY(old.open(QIODevice::WriteOnly));
            old.write("[server]\nurl=https://auth.example.com\n");
        }
        QCOMPARE(mode(folder), 0755);
        QCOMPARE(mode(file), 0644);
        QVERIFY(keepPrivate(file));
        QCOMPARE(mode(folder), 0700);
        QCOMPARE(mode(file), 0600);
        QSettings settings(file, QSettings::IniFormat);
        QCOMPARE(settings.value("server/url").toString(), QString("https://auth.example.com"));
    }

    // QSettings replaces the file when it writes.
    void theFileStaysTheOwnersAfterSettingsAreWritten() {
        QTemporaryDir dir;
        const QString file = dir.filePath("candeia/candeia.conf");
        QVERIFY(keepPrivate(file));
        QSettings settings(file, QSettings::IniFormat);
        for (const QString value : {"one", "two"}) {
            settings.setValue("server/url", value);
            settings.sync();
            QCOMPARE(settings.status(), QSettings::NoError);
            QCOMPARE(mode(file), 0600);
        }
        QCOMPARE(QSettings(file, QSettings::IniFormat).value("server/url").toString(), QString("two"));
    }
};

QTEST_GUILESS_MAIN(PrivateFilesTests)
#include "privatefiles_tests.moc"
