#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QProcess>
#include <QRandomGenerator>
#include <QTemporaryDir>
#include <QtTest>

#include "tarbuilder.h"
#include "tarextract.h"

using namespace tarbuilder;

namespace {

bool write(const QString &path, const QByteArray &contents) {
    QDir().mkpath(QFileInfo(path).absolutePath());
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write(contents) == contents.size();
}

QByteArray readAll(const QString &path) {
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? file.readAll() : QByteArray("<missing>");
}

} // namespace

// Opening the llama.cpp package without trusting it (ticket #531, ADR 0091): the gzip and the tar are read by the app itself and every
// name, link and size is checked. Whatever is refused leaves nothing outside the extraction folder.
class TarExtractTests : public QObject {
    Q_OBJECT

private:
    QTemporaryDir m_dir;
    QString m_work;
    QString m_root;

    QString tarPath() const { return m_work + "/package.tar"; }
    // Extracts `tar` and says whether it was accepted; afterwards only `root` (and the archive) may be in the work folder.
    TarResult extract(const QByteArray &tar, const TarLimits &limits = {}) {
        write(tarPath(), tar);
        return TarExtract::extract(tarPath(), m_root, "top", limits);
    }
    void nothingOutside() {
        QStringList names = QDir(m_work).entryList(QDir::AllEntries | QDir::NoDotAndDotDot | QDir::Hidden, QDir::Name);
        names.removeAll("package.tar");
        names.removeAll("root");
        QVERIFY2(names.isEmpty(), qPrintable(names.join(',')));
        QVERIFY2(!QFileInfo::exists(m_work + "/root.tar"), "the decompressed copy was left behind");
        QVERIFY(!QFileInfo::exists(m_dir.filePath("escaped")));
        QVERIFY(!QFileInfo::exists("/tmp/candeia-tar-escape"));
    }
    void rejected(const QList<Item> &items, const QString &needle, const TarLimits &limits = {}) {
        QDir(m_work).removeRecursively();
        QDir().mkpath(m_work);
        const TarResult result = extract(tarOf(items), limits);
        QVERIFY2(!result.ok, qPrintable("accepted, wanted: " + needle));
        QVERIFY2(result.error.contains(needle), qPrintable(result.error + " / wanted: " + needle));
        nothingOutside();
    }

private slots:
    void initTestCase() { QVERIFY(m_dir.isValid()); }
    void init() {
        m_work = m_dir.filePath("work");
        m_root = m_work + "/root";
        QDir(m_work).removeRecursively();
        QDir().mkpath(m_work);
    }

    // ---- What it opens ----

    void aPackageOpensWithItsFilesItsExecutablesAndItsLinks() {
        const QByteArray program(3000, 'p');
        const TarResult result = extract(tarOf({
            {"top/", '5', {}, {}, 0755},
            {"top/llama-server", '0', program, {}, 0755},
            {"top/libllama.so.1.2.0", '0', "library", {}, 0755},
            {"top/libllama.so.1", '2', {}, "libllama.so.1.2.0"},
            {"top/libllama.so", '2', {}, "libllama.so.1"},
            {"top/sub/", '5', {}, {}, 0755},
            {"top/sub/readme.txt", '0', "hello", {}, 0644},
            {"top/sub/up", '2', {}, "../llama-server"},
        }));
        QVERIFY2(result.ok, qPrintable(result.error));
        QCOMPARE(result.entries, 8);
        QCOMPARE(result.bytes, qint64(3000 + 7 + 5));
        QCOMPARE(readAll(m_root + "/top/llama-server"), program);
        QCOMPARE(readAll(m_root + "/top/sub/readme.txt"), QByteArray("hello"));
        QCOMPARE(QFile::symLinkTarget(m_root + "/top/libllama.so"), QFileInfo(m_root + "/top/libllama.so.1").absoluteFilePath());
        QVERIFY(QFileInfo(m_root + "/top/llama-server").isExecutable());
        QVERIFY(!QFileInfo(m_root + "/top/sub/readme.txt").isExecutable());
        // The folder and what is in it are for the owner alone.
        QCOMPARE(QFileInfo(m_root).permissions() & (QFile::ReadGroup | QFile::WriteGroup | QFile::ExeGroup | QFile::ReadOther | QFile::ExeOther),
                 QFileDevice::Permissions());
        QCOMPARE(QFileInfo(m_root + "/top/llama-server").permissions() & (QFile::ReadGroup | QFile::ReadOther | QFile::ExeOther),
                 QFileDevice::Permissions());
        nothingOutside();
    }

    void aFolderEntryIsNotNeededForItsFilesToBeMade() {
        QVERIFY(extract(tarOf({{"top/deep/er/file", '0', "x"}})).ok);
        QCOMPARE(readAll(m_root + "/top/deep/er/file"), QByteArray("x"));
    }

    void aDotSlashAndAPosixPrefixAreOrdinaryNames() {
        QVERIFY(extract(tarOf({{"./top/", '5'}, {"./top/a", '0', "a"}, {"c", '0', "c", {}, 0644, "top/b"}})).ok);
        QCOMPARE(readAll(m_root + "/top/a"), QByteArray("a"));
        QCOMPARE(readAll(m_root + "/top/b/c"), QByteArray("c"));
    }

    void aPaxHeaderMayGiveALongNameAndASize() {
        const QByteArray longName = "top/" + QByteArray(150, 'n') + "/file";
        Item pax{"pax", 'x', paxRecord("path", longName)};
        QVERIFY(extract(tarOf({{"top/", '5'}, pax, {"short", '0', "data"}})).ok);
        QCOMPARE(readAll(m_root + "/" + longName), QByteArray("data"));
    }

    void thePathOfAPaxHeaderIsCheckedLikeAnyOther() {
        rejected({{"p", 'x', paxRecord("path", "top/../../escaped")}, {"short", '0', "data"}}, "goes up");
        rejected({{"p", 'x', paxRecord("path", "/etc/escaped")}, {"short", '0', "data"}}, "absolute");
        rejected({{"p", 'x', paxRecord("linkpath", "/etc/passwd")}, {"top/l", '2', {}, "x"}}, "absolute");
    }

    // ---- What it refuses ----

    void anAbsoluteNameIsRefused() {
        rejected({{"/tmp/candeia-tar-escape", '0', "x"}}, "absolute");
    }

    void aNameThatGoesUpIsRefused() {
        rejected({{"top/../../escaped", '0', "x"}}, "goes up");
        rejected({{"../escaped", '0', "x"}}, "goes up");
        rejected({{"top/a/../../../escaped", '0', "x"}}, "goes up");
        rejected({{"top/..", '5'}}, "goes up");
    }

    void aNameOutsideThePackagesFolderIsRefused() {
        rejected({{"other/file", '0', "x"}}, "outside");
        rejected({{"top2/file", '0', "x"}}, "outside");
        rejected({{"file", '0', "x"}}, "outside");
    }

    void aNameWithAnEmptyPartOrABackslashIsRefused() {
        rejected({{"top//file", '0', "x"}}, "empty");
        rejected({{"top\\file", '0', "x"}}, "not allowed");
        rejected({{"", '0', "x"}}, "empty");
    }

    void aHardLinkADeviceAPipeAndAGnuLongNameAreRefused() {
        rejected({{"top/", '5'}, {"top/h", '1', {}, "top/x"}}, "not a file");
        rejected({{"top/", '5'}, {"top/c", '3'}}, "not a file");
        rejected({{"top/", '5'}, {"top/b", '4'}}, "not a file");
        rejected({{"top/", '5'}, {"top/f", '6'}}, "not a file");
        rejected({{"top/", '5'}, {"top/@LongLink", 'L', "top/long"}}, "not a file");
    }

    void anAbsoluteLinkIsRefused() {
        rejected({{"top/", '5'}, {"top/l", '2', {}, "/etc/passwd"}}, "link");
    }

    void aLinkThatLeavesTheFolderIsRefused() {
        rejected({{"top/", '5'}, {"top/l", '2', {}, "../escaped"}}, "link");
        rejected({{"top/", '5'}, {"top/a/", '5'}, {"top/a/l", '2', {}, "../../escaped"}}, "link");
        rejected({{"top/", '5'}, {"top/a/", '5'}, {"top/a/l", '2', {}, "x/../../../escaped"}}, "link");
        rejected({{"top/", '5'}, {"top/l", '2', {}, ""}}, "link");
        // Up again through another link: by its text it stays inside, on the disk it would not.
        rejected({{"top/", '5'}, {"top/a/", '5'}, {"top/a/up", '2', {}, "../"}, {"top/a/l", '2', {}, "up/../.."}}, "link");
    }

    void aLinkThatStaysInsideIsFine() {
        QVERIFY(extract(tarOf({{"top/", '5'}, {"top/a/", '5'}, {"top/a/l", '2', {}, "../b"}, {"top/b", '0', "b"}})).ok);
        QDir(m_root).removeRecursively();
        QVERIFY(extract(tarOf({{"top/", '5'}, {"top/a/", '5'}, {"top/a/l", '2', {}, "../b/x"}})).ok);
    }

    void aPathThroughALinkIsRefused() {
        // A link to a folder inside, then a file "in" it: written through the link it would land somewhere else.
        rejected({{"top/", '5'}, {"top/real/", '5'}, {"top/l", '2', {}, "real"}, {"top/l/file", '0', "x"}}, "link");
        rejected({{"top/", '5'}, {"top/real/", '5'}, {"top/l", '2', {}, "real"}, {"top/l/sub/", '5'}}, "link");
    }

    void aNameThatIsThereAlreadyIsRefused() {
        rejected({{"top/f", '0', "1"}, {"top/f", '0', "2"}}, "already");
        rejected({{"top/f", '0', "1"}, {"top/f", '2', {}, "x"}}, "already");
        rejected({{"top/f", '2', {}, "x"}, {"top/f", '0', "1"}}, "already");
        rejected({{"top/f", '0', "1"}, {"top/f/", '5'}}, "folder");
    }

    void aSizeThatIsNotANumberIsRefused() {
        QByteArray tar = tarOf({{"top/f", '0', "x"}});
        tar.replace(124, 12, QByteArray("zzzzzzzzzzz\0", 12));
        // The checksum no longer matches, so make it match again: the size is what is wrong.
        for (int i = 148; i < 156; ++i)
            tar[i] = ' ';
        qint64 sum = 0;
        for (int i = 0; i < 512; ++i)
            sum += static_cast<uchar>(tar[i]);
        tar.replace(148, 8, QByteArray::number(sum, 8).rightJustified(6, '0') + QByteArray("\0 ", 2));
        const TarResult result = extract(tar);
        QVERIFY(!result.ok);
        QVERIFY2(result.error.contains("size"), qPrintable(result.error));
        nothingOutside();
    }

    void aBase256SizeIsRefused() {
        QByteArray tar = tarOf({{"top/f", '0', "x"}});
        tar[124] = char(0x80);
        const TarResult result = extract(tar);
        QVERIFY(!result.ok);
        nothingOutside();
    }

    void aWrongChecksumIsRefused() {
        QByteArray tar = headerOf({"top/f", '0', "x"}, 1, true) + padded("x") + QByteArray(1024, '\0');
        const TarResult result = extract(tar);
        QVERIFY(!result.ok);
        QVERIFY2(result.error.contains("checksum"), qPrintable(result.error));
        nothingOutside();
    }

    void anArchiveThatIsNotUstarIsRefused() {
        QByteArray tar = tarOf({{"top/f", '0', "x"}});
        tar.replace(257, 5, "nope!");
        for (int i = 148; i < 156; ++i)
            tar[i] = ' ';
        qint64 sum = 0;
        for (int i = 0; i < 512; ++i)
            sum += static_cast<uchar>(tar[i]);
        tar.replace(148, 8, QByteArray::number(sum, 8).rightJustified(6, '0') + QByteArray("\0 ", 2));
        QVERIFY(!extract(tar).ok);
        nothingOutside();
    }

    void anArchiveThatEndsInTheMiddleOfAFileIsRefused() {
        QByteArray tar = tarOf({{"top/big", '0', QByteArray(5000, 'z')}}, false);
        tar.truncate(512 + 1500);
        const TarResult result = extract(tar);
        QVERIFY(!result.ok);
        QVERIFY2(result.error.contains("early"), qPrintable(result.error));
        nothingOutside();
    }

    void anEmptyArchiveIsRefused() {
        QVERIFY(!extract(QByteArray(1024, '\0')).ok);
        nothingOutside();
    }

    void theLimitsAreEnforced() {
        TarLimits few;
        few.maxEntries = 3;
        rejected({{"top/a", '0', "1"}, {"top/b", '0', "2"}, {"top/c", '0', "3"}, {"top/d", '0', "4"}}, "entries", few);
        TarLimits small;
        small.maxEntryBytes = 100;
        rejected({{"top/a", '0', QByteArray(101, 'x')}}, "bytes", small);
        TarLimits total;
        total.maxTotalBytes = 150;
        rejected({{"top/a", '0', QByteArray(100, 'x')}, {"top/b", '0', QByteArray(100, 'y')}}, "bytes", total);
    }

    void theFolderMustNotExistYet() {
        QVERIFY(QDir().mkpath(m_root));
        QVERIFY(write(m_root + "/mine", "mine"));
        const TarResult result = extract(tarOf({{"top/f", '0', "x"}}));
        QVERIFY(!result.ok);
        QCOMPARE(readAll(m_root + "/mine"), QByteArray("mine"));
    }

    // ---- gzip ----

    // The tar of a package-like tree: text (compresses with dynamic codes), noise (stored blocks) and a tiny file (fixed codes).
    QByteArray mixedTar() {
        QByteArray text;
        for (int i = 0; i < 40000; ++i)
            text += "line " + QByteArray::number(i % 97) + " of the library with some words that repeat\n";
        QByteArray noise(300000, 0);
        QRandomGenerator generator(11);
        for (int i = 0; i < noise.size(); ++i)
            noise[i] = char(generator.generate() & 0xFF);
        return tarOf({{"top/", '5'}, {"top/text", '0', text}, {"top/noise", '0', noise}, {"top/tiny", '0', "hi"}, {"top/l", '2', {}, "tiny"}});
    }
    bool gzipTo(const QByteArray &tar, const QString &gz, const QString &level) {
        const QString plain = gz.chopped(3);
        if (!write(plain, tar))
            return false;
        QFile::remove(gz);
        QProcess gzip;
        gzip.start("gzip", {level, "-f", plain});
        return gzip.waitForFinished(30000) && gzip.exitCode() == 0 && QFileInfo::exists(gz);
    }

    void gzipAtEveryLevelRoundTrips() {
        const QByteArray tar = mixedTar();
        for (const QString &level : {"-1", "-6", "-9"}) {
            const QString gz = m_work + "/package.tar.gz";
            QVERIFY(gzipTo(tar, gz, level));
            const QString out = m_work + "/out.tar";
            QFile::remove(out);
            QString error;
            QVERIFY2(TarExtract::gunzipToFile(gz, out, 1LL << 30, &error), qPrintable(level + ": " + error));
            QVERIFY2(readAll(out) == tar, qPrintable(level));
        }
    }

    void aGzipPackageIsExtractedByTheTarInIt() {
        const QString gz = m_work + "/package.tar.gz";
        QVERIFY(gzipTo(mixedTar(), gz, "-6"));
        const TarResult result = TarExtract::extract(gz, m_root, "top");
        QVERIFY2(result.ok, qPrintable(result.error));
        QCOMPARE(readAll(m_root + "/top/tiny"), QByteArray("hi"));
        QVERIFY(QFileInfo(m_root + "/top/text").size() > 1000000);
        QCOMPARE(QFileInfo(m_root + "/top/noise").size(), qint64(300000));
        QVERIFY(QFileInfo(m_root + "/top/l").isSymLink());
        QVERIFY(!QFileInfo::exists(m_root + ".tar")); // the decompressed copy is gone
    }

    void gzipThatIsDamagedTruncatedOrFollowedByMoreIsRefused() {
        const QString gz = m_work + "/package.tar.gz";
        QVERIFY(gzipTo(mixedTar(), gz, "-6"));
        const QByteArray good = readAll(gz);
        QString error;
        const QString out = m_work + "/out.tar";
        auto bad = [&](const QByteArray &data, const QString &needle) {
            QFile::remove(out);
            QVERIFY(write(gz, data));
            QVERIFY2(!TarExtract::gunzipToFile(gz, out, 1LL << 30, &error), qPrintable(needle));
            QVERIFY2(error.contains(needle), qPrintable(error + " / " + needle));
        };
        bad(good.left(good.size() / 2), "early");
        bad(good + "extra", "after");
        QByteArray damaged = good;
        damaged[good.size() / 2] = char(damaged[good.size() / 2] ^ 0x55);
        QFile::remove(out);
        QVERIFY(write(gz, damaged));
        QVERIFY(!TarExtract::gunzipToFile(gz, out, 1LL << 30, &error)); // a code that is not valid, or a checksum that is wrong
        QByteArray crc = good;
        crc[crc.size() - 8] = char(crc[crc.size() - 8] ^ 1);
        bad(crc, "checksum");
        bad("not gzip at all, just text, long enough to pass the size check", "not a gzip");
    }

    void aGzipThatGrowsPastTheLimitIsStopped() {
        // A bomb: a megabyte of zeros is a few hundred bytes.
        const QString gz = m_work + "/bomb.tar.gz";
        QVERIFY(gzipTo(QByteArray(8 * 1024 * 1024, '\0'), gz, "-9"));
        QString error;
        const QString out = m_work + "/bomb.tar";
        QVERIFY(!TarExtract::gunzipToFile(gz, out, 1024 * 1024, &error));
        QVERIFY2(error.contains("limit"), qPrintable(error));
        QVERIFY(QFileInfo(out).size() <= 1024 * 1024 + 1);
    }
};

QTEST_MAIN(TarExtractTests)
#include "tarextract_tests.moc"
