#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QRandomGenerator>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QTimer>
#include <QtTest>

#include <signal.h>
#include <sys/resource.h>
#include <unistd.h>

#include "filedownload.h"
#include "fileserverfake.h"

namespace {

QByteArray bodyOf(qint64 size, quint32 seed = 1) {
    QByteArray body(int(size), 0);
    QRandomGenerator generator(seed);
    auto *words = reinterpret_cast<quint32 *>(body.data());
    for (qint64 i = 0; i < size / 4; ++i)
        words[i] = generator.generate();
    return body;
}

QString hashOf(const QByteArray &body) {
    return QString::fromLatin1(QCryptographicHash::hash(body, QCryptographicHash::Sha256).toHex());
}

QByteArray readAll(const QString &path) {
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? file.readAll() : QByteArray("<missing>");
}

bool put(const QString &path, const QByteArray &contents) {
    QDir().mkpath(QFileInfo(path).absolutePath());
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write(contents) == contents.size();
}

} // namespace

// The one downloader (ticket #531, ADR 0091): what it does against a file server that misbehaves. Nothing here goes to the internet.
class FileDownloadTests : public QObject {
    Q_OBJECT

private:
    QTemporaryDir m_dir;
    FakeFileServer m_server;
    QByteArray m_body;
    QString m_folder;

    DownloadSpec specFor(const QString &path, const QByteArray &body) const {
        DownloadSpec spec;
        spec.url = m_server.url(path);
        spec.folder = m_folder;
        spec.name = "model.gguf";
        spec.bytes = body.size();
        spec.sha256 = hashOf(body);
        spec.markName = "model.gguf.verified";
        spec.markText = "the mark\n";
        return spec;
    }
    static DownloadPolicy policy() {
        DownloadPolicy policy;
        policy.allowLoopbackHttp = true;
        policy.reserveBytes = 0;
        policy.retryDelayMs = 20;
        policy.maxFailures = 4;
        policy.stallMs = 5000;
        policy.progressMs = 0;
        policy.freeSpace = [](const QString &) { return qint64(1) << 40; };
        return policy;
    }
    // Starts it and waits for its end; `finished` may come before start() returns.
    static DownloadResult run(FileDownload &download, int timeoutMs = 30000) {
        QSignalSpy spy(&download, &FileDownload::finished);
        download.start();
        if (spy.isEmpty())
            spy.wait(timeoutMs);
        return download.result();
    }
    QString finalPath() const { return m_folder + "/model.gguf"; }
    QString partialPath() const { return m_folder + "/model.gguf.part"; }
    QString markPath() const { return m_folder + "/model.gguf.verified"; }

private slots:
    void initTestCase() {
        QVERIFY(m_dir.isValid());
        QVERIFY(m_server.ok());
        m_body = bodyOf(300 * 1024);
        m_server.serve("/ok", m_body);
    }
    void init() {
        m_folder = m_dir.filePath("models/test");
        QDir(m_dir.filePath("models")).removeRecursively();
    }

    // ---- The way it ends ----

    void aFileOnlyGetsItsNameAndMarkAfterItsHashIsRight() {
        FileDownload download(specFor("/ok", m_body), policy());
        QList<qint64> seen;
        QObject::connect(&download, &FileDownload::progressed, &download, [&] {
            seen << download.doneBytes();
            // Before the end the file has no name, and the mark does not exist.
            if (download.state() != FileDownload::State::Done) {
                QVERIFY(!QFileInfo::exists(finalPath()));
                QVERIFY(!QFileInfo::exists(markPath()));
            }
        });
        const DownloadResult result = run(download);
        QVERIFY2(result.ok, qPrintable(result.kind + " " + result.detail));
        QCOMPARE(download.state(), FileDownload::State::Done);
        QCOMPARE(readAll(finalPath()), m_body);
        QCOMPARE(readAll(markPath()), QByteArray("the mark\n"));
        QVERIFY(!QFileInfo::exists(partialPath()));
        QVERIFY(!QFileInfo::exists(markPath() + ".tmp"));
        QCOMPARE(seen.last(), qint64(m_body.size()));
        QVERIFY(std::is_sorted(seen.cbegin(), seen.cend()));
    }

    void theFolderAndTheFileAreForTheirOwnerAlone() {
        FileDownload download(specFor("/ok", m_body), policy());
        QVERIFY(run(download).ok);
        QCOMPARE(QFileInfo(m_folder).permissions() & (QFile::ReadGroup | QFile::WriteGroup | QFile::ReadOther | QFile::WriteOther | QFile::ExeOther),
                 QFileDevice::Permissions());
        QCOMPARE(QFileInfo(finalPath()).permissions() & (QFile::ReadGroup | QFile::WriteGroup | QFile::ReadOther | QFile::WriteOther),
                 QFileDevice::Permissions());
    }

    void aWrongHashDeletesTheFileAndSaysSo() {
        const QByteArray other = bodyOf(m_body.size(), 99); // the size the catalog says, not its content
        m_server.serve("/other", other);
        DownloadSpec spec = specFor("/other", other);
        spec.sha256 = hashOf(m_body);
        FileDownload download(spec, policy());
        const DownloadResult result = run(download);
        QVERIFY(!result.ok);
        QCOMPARE(result.kind, QString("hash"));
        QVERIFY(!result.keepsPartial);
        QVERIFY(!QFileInfo::exists(finalPath()));
        QVERIFY(!QFileInfo::exists(partialPath()));
        QVERIFY(!QFileInfo::exists(markPath()));
    }

    void theCheckRunsOffTheWindowsThread() {
        // A big file: hashing it on this thread would keep a 1 ms timer from ticking until the end.
        const QByteArray big = bodyOf(160LL * 1024 * 1024, 7);
        m_server.serve("/big", big);
        FileDownload download(specFor("/big", big), policy());
        int ticks = 0;
        QTimer timer;
        timer.setInterval(1);
        QObject::connect(&timer, &QTimer::timeout, [&] {
            if (download.state() == FileDownload::State::Verifying)
                ++ticks;
        });
        timer.start();
        const DownloadResult result = run(download, 60000);
        QVERIFY2(result.ok, qPrintable(result.kind));
        QVERIFY2(ticks >= 3, qPrintable(QString::number(ticks)));
        QCOMPARE(download.verifiedBytes(), qint64(big.size()));
    }

    // ---- Going on from where it stopped ----

    void itGoesOnWithARangeAfterTheConnectionDrops() {
        FakeFileServer::Route route;
        route.body = m_body;
        route.dropAfter = 100 * 1024;
        route.dropRequests = 2;
        m_server.serve("/drops", route);
        FileDownload download(specFor("/drops", m_body), policy());
        const DownloadResult result = run(download);
        QVERIFY2(result.ok, qPrintable(result.kind + " " + result.detail));
        QCOMPARE(readAll(finalPath()), m_body);
        const auto requests = m_server.requestsFor("/drops");
        QVERIFY(requests.size() >= 3);
        QCOMPARE(requests[0].rangeStart, qint64(-1));
        QVERIFY(requests[1].rangeStart > 0);
        // It never goes back. The same start may come twice in a row: on a busy computer Qt itself repeats a request whose connection
        // closed before the answer.
        for (int i = 2; i < requests.size(); ++i)
            QVERIFY(requests[i].rangeStart >= requests[i - 1].rangeStart);
    }

    void itGoesOnFromAPartialLeftByAClosedApp() {
        QVERIFY(put(partialPath(), m_body.left(100000)));
        FileDownload download(specFor("/ok", m_body), policy());
        const int before = int(m_server.requestsFor("/ok").size());
        QVERIFY(run(download).ok);
        QCOMPARE(readAll(finalPath()), m_body);
        const auto requests = m_server.requestsFor("/ok");
        QCOMPARE(requests[before].rangeStart, qint64(100000));
    }

    void aServerThatIgnoresTheRangeStartsOverFromZero() {
        FakeFileServer::Route route;
        route.body = m_body;
        route.ignoreRange = true;
        m_server.serve("/ignores", route);
        QVERIFY(put(partialPath(), m_body.left(100000)));
        FileDownload download(specFor("/ignores", m_body), policy());
        QVERIFY(run(download).ok);
        QCOMPARE(readAll(finalPath()), m_body); // not 100000 bytes of the start, twice
    }

    void aRangeNotSatisfiableStartsOverOnce() {
        FakeFileServer::Route route;
        route.body = m_body;
        route.always416 = true; // for a request with a range; one without gets the file
        m_server.serve("/416", route);
        QVERIFY(put(partialPath(), m_body.left(100000)));
        FileDownload download(specFor("/416", m_body), policy());
        QVERIFY(run(download).ok);
        QCOMPARE(readAll(finalPath()), m_body);
        const auto requests = m_server.requestsFor("/416");
        QCOMPARE(requests.size(), qsizetype(2));
        QCOMPARE(requests[1].rangeStart, qint64(-1));
    }

    void aContentRangeThatIsNotWhatWasAskedStartsOverOnce() {
        FakeFileServer::Route route;
        route.body = m_body;
        route.contentRange = "bytes 5-" + QByteArray::number(m_body.size() - 1) + "/" + QByteArray::number(m_body.size());
        m_server.serve("/badrange", route);
        QVERIFY(put(partialPath(), m_body.left(100000)));
        FileDownload download(specFor("/badrange", m_body), policy());
        QVERIFY(run(download).ok);
        QCOMPARE(readAll(finalPath()), m_body);
    }

    void aPartialBiggerThanTheCatalogIsNotAPrefix() {
        QVERIFY(put(partialPath(), m_body + QByteArray(5000, 'x')));
        FileDownload download(specFor("/ok", m_body), policy());
        const int before = int(m_server.requestsFor("/ok").size());
        QVERIFY(run(download).ok);
        QCOMPARE(readAll(finalPath()), m_body);
        QCOMPARE(m_server.requestsFor("/ok")[before].rangeStart, qint64(-1));
    }

    void aPartialThatIsAlreadyWholeIsCheckedWithoutAskingTheServer() {
        QVERIFY(put(partialPath(), m_body));
        FileDownload download(specFor("/never", m_body), policy());
        QVERIFY(run(download).ok);
        QCOMPARE(readAll(finalPath()), m_body);
        QVERIFY(m_server.requestsFor("/never").isEmpty());
    }

    void aSilentConnectionTimesOutAndGoesOn() {
        FakeFileServer::Route route;
        route.body = m_body;
        route.stallAfter = 50000;
        m_server.serve("/silent", route);
        DownloadPolicy quick = policy();
        quick.stallMs = 300;
        FileDownload download(specFor("/silent", m_body), quick);
        QSignalSpy spy(&download, &FileDownload::finished);
        download.start();
        QTRY_VERIFY_WITH_TIMEOUT(m_server.requestsFor("/silent").size() == 1 && download.doneBytes() >= 50000, 5000);
        m_server.unstall("/silent");
        QVERIFY(spy.wait(20000));
        QVERIFY2(download.result().ok, qPrintable(download.result().kind));
        QCOMPARE(readAll(finalPath()), m_body);
        QVERIFY(m_server.requestsFor("/silent").last().rangeStart >= 50000);
    }

    // ---- Never past the catalog's size ----

    void aServerThatSendsMoreThanTheCatalogSaysIsCutOffAndNothingIsKept() {
        const QByteArray more = m_body + bodyOf(40000, 5);
        FakeFileServer::Route route;
        route.body = more;
        route.chunked = true; // no Content-Length to catch it at the start
        m_server.serve("/more", route);
        DownloadSpec spec = specFor("/more", m_body);
        FileDownload download(spec, policy());
        qint64 mostOnDisk = 0;
        QObject::connect(&download, &FileDownload::progressed, &download, [&] {
            mostOnDisk = qMax(mostOnDisk, QFileInfo(partialPath()).size());
            QVERIFY(download.doneBytes() <= spec.bytes);
        });
        const DownloadResult result = run(download);
        QVERIFY(!result.ok);
        QCOMPARE(result.kind, QString("size"));
        QVERIFY(mostOnDisk <= spec.bytes);
        QVERIFY(!QFileInfo::exists(partialPath()));
        QVERIFY(!QFileInfo::exists(finalPath()));
    }

    void aContentLengthThatIsNotTheCatalogsIsRefusedAtOnce() {
        const QByteArray other = bodyOf(m_body.size() + 1000, 3);
        m_server.serve("/bigger", other);
        FileDownload download(specFor("/bigger", m_body), policy());
        const DownloadResult result = run(download);
        QCOMPARE(result.kind, QString("size"));
        QVERIFY(!QFileInfo::exists(partialPath()));
    }

    // ---- Where it goes and what it sends ----

    void aRedirectIsFollowedWhenItStaysOnHttps() {
        // The tests' own address is http on the loopback: allowed there and nowhere else.
        FakeFileServer::Route hop;
        hop.redirectTo = "/ok";
        m_server.serve("/hop", hop);
        FileDownload download(specFor("/hop", m_body), policy());
        QVERIFY(run(download).ok);
        QCOMPARE(readAll(finalPath()), m_body);
    }

    void aRedirectToPlainHttpIsRefused() {
        FakeFileServer::Route hop;
        hop.redirectTo = "http://example.org/model.gguf";
        m_server.serve("/to-http", hop);
        FileDownload download(specFor("/to-http", m_body), policy());
        const DownloadResult result = run(download);
        QCOMPARE(result.kind, QString("insecure"));
        QVERIFY(!QFileInfo::exists(finalPath()));
    }

    void aRedirectToAnAddressWithAPasswordIsRefused() {
        FakeFileServer::Route hop;
        hop.redirectTo = "http://user:pass@127.0.0.1:" + QString::number(m_server.port()) + "/ok";
        m_server.serve("/to-user", hop);
        FileDownload download(specFor("/to-user", m_body), policy());
        QCOMPARE(run(download).kind, QString("insecure"));
    }

    void tooManyRedirectsAreRefused() {
        for (int i = 0; i < 8; ++i) {
            FakeFileServer::Route hop;
            hop.redirectTo = "/loop" + QString::number(i + 1);
            m_server.serve("/loop" + QString::number(i), hop);
        }
        FileDownload download(specFor("/loop0", m_body), policy());
        QCOMPARE(run(download).kind, QString("http"));
    }

    void withTheAppsOwnPolicyPlainHttpIsNeverEvenTried() {
        const int before = int(m_server.requests().size());
        DownloadPolicy production; // what main.cpp builds: nothing is loosened
        production.freeSpace = [](const QString &) { return qint64(1) << 40; };
        FileDownload download(specFor("/ok", m_body), production);
        const DownloadResult result = run(download);
        QCOMPARE(result.kind, QString("insecure"));
        QCOMPARE(int(m_server.requests().size()), before);
        QVERIFY(!QFileInfo::exists(partialPath()));
        // Not even the loopback by name, nor another scheme.
        QVERIFY(!FileDownload::urlAllowed(QUrl("http://127.0.0.1/x"), production));
        QVERIFY(!FileDownload::urlAllowed(QUrl("http://localhost/x"), policy()));
        QVERIFY(!FileDownload::urlAllowed(QUrl("ftp://127.0.0.1/x"), policy()));
        QVERIFY(!FileDownload::urlAllowed(QUrl("file:///etc/passwd"), policy()));
        QVERIFY(!FileDownload::urlAllowed(QUrl("https://user:pass@huggingface.co/x"), production));
        QVERIFY(!FileDownload::urlAllowed(QUrl("https:///x"), production));
        QVERIFY(FileDownload::urlAllowed(QUrl("https://huggingface.co/x"), production));
    }

    void noCookieNoCredentialAndNoHeaderThatNamesThePersonIsSent() {
        // The server sets a cookie; the next request, to the same address, must not carry it back.
        qputenv("HTTP_PROXY", "http://proxy.invalid:3128");
        qputenv("http_proxy", "http://proxy.invalid:3128");
        FileDownload first(specFor("/ok", m_body), policy());
        QVERIFY(run(first).ok);
        QDir(m_dir.filePath("models")).removeRecursively();
        FileDownload second(specFor("/ok", m_body), policy());
        QVERIFY(run(second).ok);
        qunsetenv("HTTP_PROXY");
        qunsetenv("http_proxy");
        for (const auto &request : m_server.requestsFor("/ok")) {
            QVERIFY(!request.headers.contains("cookie"));
            QVERIFY(!request.headers.contains("authorization"));
            QVERIFY(!request.headers.contains("proxy-authorization"));
            QVERIFY(!request.headers.contains("referer"));
            QVERIFY(!request.headers.contains("origin"));
            QCOMPARE(request.headers.value("user-agent"), QByteArray("Candeia"));
            QCOMPARE(request.headers.value("accept-encoding"), QByteArray("identity"));
        }
    }

    void anAddressWithAPasswordIsRefusedBeforeAnyRequest() {
        DownloadSpec spec = specFor("/ok", m_body);
        spec.url = QUrl("http://user:secret@127.0.0.1:" + QString::number(m_server.port()) + "/ok");
        const int before = int(m_server.requests().size());
        FileDownload download(spec, policy());
        QCOMPARE(run(download).kind, QString("insecure"));
        QCOMPARE(int(m_server.requests().size()), before);
    }

    // ---- The server says no ----

    void aMissingFileIsAnHttpErrorAndIsNotRetried() {
        const int before = int(m_server.requestsFor("/missing").size());
        FileDownload download(specFor("/missing", m_body), policy());
        const DownloadResult result = run(download);
        QCOMPARE(result.kind, QString("http"));
        QCOMPARE(result.status, 404);
        QCOMPARE(int(m_server.requestsFor("/missing").size()), before + 1);
    }

    void aServerThatKeepsFailingIsGivenUpOnAndTheProgressStays() {
        FakeFileServer::Route down;
        down.status = 503;
        m_server.serve("/down", down);
        FileDownload download(specFor("/down", m_body), policy());
        const DownloadResult result = run(download);
        QCOMPARE(result.kind, QString("network"));
        QVERIFY(result.keepsPartial || !QFileInfo::exists(partialPath()));
        QCOMPARE(int(m_server.requestsFor("/down").size()), 5); // the first and four more
    }

    // ---- The disk ----

    void withoutRoomItSaysSoBeforeTheFirstByte() {
        DownloadPolicy small = policy();
        small.reserveBytes = 1000;
        small.freeSpace = [&](const QString &) { return qint64(m_body.size()) + 999; };
        const int before = int(m_server.requests().size());
        FileDownload download(specFor("/ok", m_body), small);
        const DownloadResult result = run(download);
        QCOMPARE(result.kind, QString("space"));
        QCOMPARE(result.needed, qint64(m_body.size()) + 1000);
        QCOMPARE(result.available, qint64(m_body.size()) + 999);
        QCOMPARE(int(m_server.requests().size()), before);
        QVERIFY(!QFileInfo::exists(partialPath())); // an empty partial is not left behind
    }

    void thePartialIsDiscountedFromWhatIsNeeded() {
        QVERIFY(put(partialPath(), m_body.left(200000)));
        DownloadPolicy small = policy();
        small.reserveBytes = 1000;
        const qint64 remaining = m_body.size() - 200000;
        small.freeSpace = [&](const QString &) { return remaining + 1000; };
        FileDownload download(specFor("/ok", m_body), small);
        QVERIFY2(run(download).ok, qPrintable(download.result().kind));
        QCOMPARE(readAll(finalPath()), m_body);
        // One byte less and it refuses, keeping the partial it has.
        QDir(m_dir.filePath("models")).removeRecursively();
        QVERIFY(put(partialPath(), m_body.left(200000)));
        small.freeSpace = [&](const QString &) { return remaining + 999; };
        FileDownload refused(specFor("/ok", m_body), small);
        const DownloadResult result = run(refused);
        QCOMPARE(result.kind, QString("space"));
        QVERIFY(result.keepsPartial);
        QCOMPARE(QFileInfo(partialPath()).size(), qint64(200000));
    }

    void aDiskThatFillsUpOnTheWayHasItsOwnMessageAndKeepsThePartial() {
        DownloadPolicy filling = policy();
        filling.reserveBytes = 4096;
        filling.checkEveryBytes = 1; // every piece
        int looks = 0;
        filling.freeSpace = [&](const QString &) { return ++looks <= 1 ? (qint64(1) << 40) : qint64(100); }; // fine at the start, nothing left later
        FakeFileServer::Route route;
        route.body = m_body;
        route.pieceBytes = 20000;
        route.pauseMs = 5;
        m_server.serve("/paced", route);
        FileDownload download(specFor("/paced", m_body), filling);
        const DownloadResult result = run(download);
        QCOMPARE(result.kind, QString("diskFull"));
        QVERIFY(result.keepsPartial);
        QVERIFY(QFileInfo(partialPath()).size() > 0);
        QVERIFY(QFileInfo(partialPath()).size() < m_body.size());
        QVERIFY(result.needed > 0);
        QCOMPARE(result.available, qint64(100));
        QVERIFY(!QFileInfo::exists(finalPath()));
    }

    void aWriteThatTheSystemRefusesIsADiskFullToo() {
        // The limit on the size of a file makes the write fail (EFBIG): the same message as a full disk, and the partial stays.
        struct rlimit old;
        QVERIFY(getrlimit(RLIMIT_FSIZE, &old) == 0);
        signal(SIGXFSZ, SIG_IGN);
        struct rlimit tight = old;
        tight.rlim_cur = 100 * 1024;
        QVERIFY(setrlimit(RLIMIT_FSIZE, &tight) == 0);
        FileDownload download(specFor("/ok", m_body), policy());
        const DownloadResult result = run(download);
        setrlimit(RLIMIT_FSIZE, &old);
        QCOMPARE(result.kind, QString("diskFull"));
        QVERIFY(result.keepsPartial);
        QVERIFY(QFileInfo(partialPath()).size() <= 100 * 1024);
    }

    // ---- Stopping ----

    void stoppingDeletesThePartial() {
        FakeFileServer::Route route;
        route.body = m_body;
        route.pieceBytes = 10000;
        route.pauseMs = 20;
        m_server.serve("/slow", route);
        FileDownload download(specFor("/slow", m_body), policy());
        QSignalSpy spy(&download, &FileDownload::finished);
        download.start();
        QTRY_VERIFY_WITH_TIMEOUT(QFileInfo(partialPath()).size() > 20000, 10000);
        download.stop();
        QCOMPARE(download.state(), FileDownload::State::Stopped);
        QCOMPARE(spy.count(), 1);
        QCOMPARE(download.result().kind, QString("stopped"));
        QVERIFY(!QFileInfo::exists(partialPath()));
        QVERIFY(!QFileInfo::exists(finalPath()));
        // Nothing comes back after it: the old connection is gone.
        QTest::qWait(150);
        QVERIFY(!QFileInfo::exists(partialPath()));
        QCOMPARE(spy.count(), 1);
    }

    void stoppingWhileItIsBeingCheckedLeavesNothing() {
        FileDownload download(specFor("/ok", m_body), policy());
        QSignalSpy spy(&download, &FileDownload::finished);
        bool stopped = false;
        QObject::connect(&download, &FileDownload::progressed, &download, [&] {
            if (download.state() == FileDownload::State::Verifying && !stopped) {
                stopped = true;
                download.stop();
            }
        });
        download.start();
        QTRY_VERIFY_WITH_TIMEOUT(stopped, 10000);
        QTest::qWait(300); // the check ends; what it found is not used
        QCOMPARE(download.state(), FileDownload::State::Stopped);
        QCOMPARE(spy.count(), 1);
        QVERIFY(!QFileInfo::exists(finalPath()));
        QVERIFY(!QFileInfo::exists(partialPath()));
        QVERIFY(!QFileInfo::exists(markPath()));
    }

    void afterAStopItStartsFromNothingAgain() {
        FileDownload download(specFor("/ok", m_body), policy());
        QSignalSpy spy(&download, &FileDownload::finished);
        bool stopped = false;
        auto stopOnce = QObject::connect(&download, &FileDownload::progressed, &download, [&] {
            if (download.state() == FileDownload::State::Verifying && !stopped) {
                stopped = true;
                download.stop();
            }
        });
        download.start();
        QTRY_VERIFY_WITH_TIMEOUT(stopped, 10000);
        QObject::disconnect(stopOnce);
        QVERIFY(run(download).ok);
        QCOMPARE(readAll(finalPath()), m_body);
    }

    // ---- What is on disk ----

    void aLinkWhereThePartialGoesIsNeverFollowed() {
        const QString victim = m_dir.filePath("victim.txt");
        QVERIFY(put(victim, "do not touch"));
        QDir().mkpath(m_folder);
        QVERIFY(QFile::link(victim, partialPath()));
        FileDownload download(specFor("/ok", m_body), policy());
        QVERIFY(run(download).ok);
        QCOMPARE(readAll(victim), QByteArray("do not touch"));
        QCOMPARE(readAll(finalPath()), m_body);
        QVERIFY(!QFileInfo(finalPath()).isSymLink());
    }

    void aLinkAsTheFinalNameIsRemovedNotFollowed() {
        const QString victim = m_dir.filePath("victim2.txt");
        QVERIFY(put(victim, "keep"));
        QDir().mkpath(m_folder);
        QVERIFY(QFile::link(victim, finalPath()));
        FileDownload download(specFor("/ok", m_body), policy());
        QVERIFY(run(download).ok);
        QCOMPARE(readAll(victim), QByteArray("keep"));
        QVERIFY(!QFileInfo(finalPath()).isSymLink());
        QCOMPARE(readAll(finalPath()), m_body);
    }

    void aFolderThatIsALinkIsNotUsed() {
        const QString elsewhere = m_dir.filePath("elsewhere");
        QVERIFY(QDir().mkpath(elsewhere));
        QVERIFY(QDir().mkpath(QFileInfo(m_folder).absolutePath()));
        QVERIFY(QFile::link(elsewhere, m_folder));
        FileDownload download(specFor("/ok", m_body), policy());
        QCOMPARE(run(download).kind, QString("file"));
        QVERIFY(QDir(elsewhere).isEmpty());
    }

    void aFinalFileWithNoMarkIsCheckedAgainNotTrusted() {
        // A rename that was finished before the mark: the file is whole, the server is not asked.
        QVERIFY(put(finalPath(), m_body));
        const int before = int(m_server.requestsFor("/never2").size());
        FileDownload download(specFor("/never2", m_body), policy());
        QVERIFY(run(download).ok);
        QCOMPARE(int(m_server.requestsFor("/never2").size()), before);
        QCOMPARE(readAll(markPath()), QByteArray("the mark\n"));
        // The same name with other bytes of the right size: the hash says no and it is removed.
        QDir(m_dir.filePath("models")).removeRecursively();
        QVERIFY(put(finalPath(), bodyOf(m_body.size(), 77)));
        FileDownload wrong(specFor("/never2", m_body), policy());
        QCOMPARE(run(wrong).kind, QString("hash"));
        QVERIFY(!QFileInfo::exists(finalPath()));
        // The wrong size is not even looked at: removed, then downloaded.
        QVERIFY(put(finalPath(), "short"));
        FileDownload another(specFor("/ok", m_body), policy());
        QVERIFY(run(another).ok);
        QCOMPARE(readAll(finalPath()), m_body);
    }

    void thePartialSizeHelperTellsWhatIsOnDisk() {
        QCOMPARE(FileDownload::partialSize(m_folder, "model.gguf"), qint64(0));
        QVERIFY(put(partialPath(), "12345"));
        QCOMPARE(FileDownload::partialSize(m_folder, "model.gguf"), qint64(5));
        QCOMPARE(FileDownload::partialPath(m_folder, "model.gguf"), partialPath());
    }
};

QTEST_MAIN(FileDownloadTests)
#include "filedownload_tests.moc"
