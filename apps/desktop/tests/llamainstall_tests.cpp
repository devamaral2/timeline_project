#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QProcess>
#include <QRegularExpression>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "fileserverfake.h"
#include "llamainstall.h"
#include "localmodels.h"
#include "tarbuilder.h"

using namespace tarbuilder;

namespace {

bool write(const QString &path, const QByteArray &contents) {
    QDir().mkpath(QFileInfo(path).absolutePath());
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write(contents) == contents.size();
}

QString hashOf(const QByteArray &body) {
    return QString::fromLatin1(QCryptographicHash::hash(body, QCryptographicHash::Sha256).toHex());
}

// A `.tar.gz` made by gzip, as the release's is.
QByteArray gzipOf(const QByteArray &tar, const QString &scratch) {
    const QString plain = scratch + "/in.tar";
    if (!write(plain, tar))
        return {};
    QProcess gzip;
    gzip.start("gzip", {"-6", "-f", plain});
    if (!gzip.waitForFinished(30000) || gzip.exitCode() != 0)
        return {};
    QFile file(plain + ".gz");
    return file.open(QIODevice::ReadOnly) ? file.readAll() : QByteArray();
}

} // namespace

// The official llama-server package, set up with the person's ok (ticket #531, ADR 0091): pinned, checked, opened safely, ready by one
// rename, never from the internet in a test.
class LlamaInstallTests : public QObject {
    Q_OBJECT

private:
    QTemporaryDir m_dir;
    FakeFileServer m_server;
    QString m_folder;
    QString m_scratch;

    // A package as the release has it: one folder with a program, its libraries and the links between them.
    QByteArray goodArchive() {
        const QByteArray script = "#!/bin/sh\necho 'version: 1.2.0-dev (build 99999, commit fake)' >&2\n";
        return gzipOf(tarOf({{"llama-b99999/", '5', {}, {}, 0755},
                             {"llama-b99999/llama-server", '0', script, {}, 0755},
                             {"llama-b99999/libllama.so.1.2.0", '0', QByteArray(4000, 'l'), {}, 0755},
                             {"llama-b99999/libllama.so.1", '2', {}, "libllama.so.1.2.0"},
                             {"llama-b99999/libllama.so", '2', {}, "libllama.so.1"}}),
                      m_scratch);
    }
    LlamaPackage packageFor(const QByteArray &archive, const QString &variant = "cpu") const {
        return LlamaPackage{"b99999", 99999, variant, "llama-b99999-" + variant + ".tar.gz", archive.size(), hashOf(archive)};
    }
    LlamaInstall::Options options(const QList<LlamaPackage> &packages) const {
        LlamaInstall::Options options;
        options.folder = m_folder;
        options.packages = packages;
        options.arch = "x86_64";
        options.gpu = 0;
        options.vulkan = 0;
        options.policy.allowLoopbackHttp = true;
        options.policy.reserveBytes = 0;
        options.policy.retryDelayMs = 20;
        options.policy.progressMs = 0;
        options.policy.freeSpace = [](const QString &) { return qint64(1) << 40; };
        const QString base = m_server.base();
        options.urlOf = [base](const LlamaPackage &package) { return QUrl(base + "/" + package.file); };
        return options;
    }
    static bool run(LlamaInstall &install) {
        QSignalSpy spy(&install, &LlamaInstall::finished);
        install.install();
        if (spy.isEmpty())
            spy.wait(30000);
        return install.state() == LlamaInstall::State::Ready;
    }
    QStringList folderEntries() const { return QDir(m_folder).entryList(QDir::AllEntries | QDir::NoDotAndDotDot | QDir::Hidden, QDir::Name); }

private slots:
    void initTestCase() {
        QVERIFY(m_dir.isValid());
        QVERIFY(m_server.ok());
    }
    void init() {
        m_folder = m_dir.filePath("llama");
        m_scratch = m_dir.filePath("scratch");
        QDir(m_folder).removeRecursively();
        QDir(m_scratch).removeRecursively();
        QDir().mkpath(m_scratch);
    }

    // ---- Which package ----

    void thePinnedReleaseHasTheValuesReadFromTheOfficialPage() {
        const QList<LlamaPackage> packages = LlamaPackages::pinned();
        QCOMPARE(packages.size(), qsizetype(2));
        for (const LlamaPackage &package : packages) {
            QCOMPARE(package.tag, QString("b13368"));
            QVERIFY(package.build >= LocalModels::kMinServerBuild); // the floor of the catalog
            QVERIFY(QRegularExpression("^[0-9a-f]{64}$").match(package.sha256).hasMatch());
            QVERIFY(package.bytes > 1000000);
            QVERIFY(package.url().toString().startsWith("https://github.com/ggml-org/llama.cpp/releases/download/b13368/"));
            QVERIFY(package.url().toString().endsWith(package.file));
            QCOMPARE(package.top(), QString("llama-b13368"));
        }
        QCOMPARE(packages[0].file, QString("llama-b13368-bin-ubuntu-x64.tar.gz"));
        QCOMPARE(packages[0].sha256, QString("20bc773e5520fd593df1cd7f51d9845f4b7e565296fbda940db739727358ba83"));
        QCOMPARE(packages[0].bytes, qint64(24501903));
        QCOMPARE(packages[1].file, QString("llama-b13368-bin-ubuntu-vulkan-x64.tar.gz"));
        QCOMPARE(packages[1].sha256, QString("cf3808175fe69d93f2b5283a9585638603cb61a7b4e6bb7e03fc2f8994ebddd5"));
        QCOMPARE(packages[1].bytes, qint64(29003767));
    }

    void theVulkanPackageIsForACardWithItsLoaderAndTheCpuOneForTheRest() {
        const QList<LlamaPackage> packages = LlamaPackages::pinned();
        QCOMPARE(LlamaPackages::choose(packages, "x86_64", true, true)->variant, QString("vulkan"));
        QCOMPARE(LlamaPackages::choose(packages, "x86_64", true, false)->variant, QString("cpu"));
        QCOMPARE(LlamaPackages::choose(packages, "x86_64", false, true)->variant, QString("cpu"));
        QCOMPARE(LlamaPackages::choose(packages, "x86_64", false, false)->variant, QString("cpu"));
        // arm64 packages exist and were not run: none is offered.
        QVERIFY(!LlamaPackages::choose(packages, "arm64", true, true));
        QVERIFY(!LlamaPackages::choose(packages, "arm", false, false));
        // No vulkan row: the cpu one.
        QCOMPARE(LlamaPackages::choose({packages[0]}, "x86_64", true, true)->variant, QString("cpu"));
    }

    void aCardIsOneOfAmdOrNvidiaNotIntel() {
        QVERIFY(write(m_dir.filePath("drm/card0/device/vendor"), "0x8086\n"));
        QVERIFY(!LlamaPackages::gpuPresent(m_dir.filePath("drm")));
        QVERIFY(write(m_dir.filePath("drm/card1-DP-1/device/vendor"), "0x1002\n")); // a connector
        QVERIFY(!LlamaPackages::gpuPresent(m_dir.filePath("drm")));
        QVERIFY(write(m_dir.filePath("drm/card1/device/vendor"), "0x1002\n"));
        QVERIFY(LlamaPackages::gpuPresent(m_dir.filePath("drm")));
        QVERIFY(write(m_dir.filePath("drm2/card0/device/vendor"), "0x10DE\n"));
        QVERIFY(LlamaPackages::gpuPresent(m_dir.filePath("drm2")));
        QVERIFY(!LlamaPackages::gpuPresent(m_dir.filePath("nowhere")));
    }

    void theVulkanLoaderIsLookedForInTheSystemsLibraryFolders() {
        QVERIFY(!LlamaPackages::vulkanLoaderPresent({m_dir.filePath("lib")}));
        QVERIFY(write(m_dir.filePath("lib/libvulkan.so.1"), "x"));
        QVERIFY(LlamaPackages::vulkanLoaderPresent({m_dir.filePath("other"), m_dir.filePath("lib")}));
    }

    // ---- Installing ----

    void aGoodPackageIsDownloadedCheckedOpenedAndMadeReadyByARename() {
        const QByteArray archive = goodArchive();
        QVERIFY(!archive.isEmpty());
        m_server.serve("/llama-b99999-cpu.tar.gz", archive);
        LlamaInstall install(options({packageFor(archive)}));
        QVERIFY(!install.installed());
        QVERIFY2(run(install), qPrintable(install.result().kind + " " + install.result().detail));
        QVERIFY(install.installed());
        const QString exe = install.executable();
        QCOMPARE(exe, m_folder + "/b99999-cpu/llama-b99999/llama-server");
        QVERIFY(QFileInfo(exe).isExecutable());
        // The program runs, and the libraries beside it are the package's.
        QProcess program;
        program.setProcessChannelMode(QProcess::MergedChannels);
        program.start(exe, {"--version"});
        QVERIFY(program.waitForFinished(10000));
        QVERIFY(program.readAll().contains("build 99999"));
        QVERIFY(QFileInfo(m_folder + "/b99999-cpu/llama-b99999/libllama.so").isSymLink());
        // What is left: the package's folder, and nothing else (no half-opened folder, no archive, no download folder).
        QCOMPARE(folderEntries(), QStringList{"b99999-cpu"});
        QVERIFY(QFileInfo(m_folder + "/b99999-cpu/.candeia-package").isFile());
        QCOMPARE(QFileInfo(m_folder).permissions() & (QFile::ReadGroup | QFile::ReadOther | QFile::ExeGroup | QFile::ExeOther), QFileDevice::Permissions());
        // A new install is nothing to do.
        QSignalSpy spy(&install, &LlamaInstall::finished);
        install.install();
        QCOMPARE(spy.count(), 1);
        QCOMPARE(install.state(), LlamaInstall::State::Ready);
    }

    void theProgressGoesFromTheDownloadToTheCheckToTheOpening() {
        const QByteArray archive = goodArchive();
        m_server.serve("/llama-b99999-cpu.tar.gz", archive);
        LlamaInstall install(options({packageFor(archive)}));
        QSet<int> seen;
        qint64 total = install.totalBytes();
        QCOMPARE(total, qint64(archive.size()));
        QObject::connect(&install, &LlamaInstall::changed, &install, [&] {
            seen << int(install.state());
            QVERIFY(install.doneBytes() <= install.totalBytes());
        });
        QVERIFY(run(install));
        QVERIFY(seen.contains(int(LlamaInstall::State::Downloading)));
        QVERIFY(seen.contains(int(LlamaInstall::State::Unpacking)));
        QVERIFY(seen.contains(int(LlamaInstall::State::Ready)));
        QCOMPARE(install.doneBytes(), total);
    }

    void aPackageWithAnotherHashIsNotOpened() {
        const QByteArray archive = goodArchive();
        m_server.serve("/llama-b99999-cpu.tar.gz", archive);
        LlamaPackage package = packageFor(archive);
        package.sha256 = QString(64, 'a');
        LlamaInstall install(options({package}));
        QVERIFY(!run(install));
        QCOMPARE(install.state(), LlamaInstall::State::Failed);
        QCOMPARE(install.result().kind, QString("hash"));
        QVERIFY(!install.installed());
        QVERIFY(!QFileInfo::exists(m_folder + "/b99999-cpu"));
        QVERIFY(!QDir(m_folder + "/download").exists() || QDir(m_folder + "/download").isEmpty());
    }

    void aPackageWhoseContentIsHostileIsNotKeptEvenWithTheRightHash() {
        // The hash is the one of THIS archive (a supply chain that was pinned wrongly): the extraction is the second line.
        const QByteArray evil = gzipOf(tarOf({{"llama-b99999/", '5'}, {"llama-b99999/../../escaped", '0', "x"}}), m_scratch);
        m_server.serve("/llama-b99999-cpu.tar.gz", evil);
        LlamaInstall install(options({packageFor(evil)}));
        QVERIFY(!run(install));
        QCOMPARE(install.result().kind, QString("extract"));
        QVERIFY(!QFileInfo::exists(m_dir.filePath("escaped")));
        QVERIFY(!QFileInfo::exists(m_folder + "/escaped"));
        QVERIFY(!install.installed());
        QVERIFY(QDir(m_folder).entryList(QStringList{".new-*"}, QDir::AllEntries | QDir::Hidden).isEmpty()); // no half-opened folder
        QVERIFY(!QFileInfo::exists(m_folder + "/b99999-cpu"));
    }

    void aPackageWithNoServerInItIsNotReady() {
        const QByteArray archive = gzipOf(tarOf({{"llama-b99999/", '5'}, {"llama-b99999/other", '0', "x", {}, 0755}}), m_scratch);
        m_server.serve("/llama-b99999-cpu.tar.gz", archive);
        LlamaInstall install(options({packageFor(archive)}));
        QVERIFY(!run(install));
        QCOMPARE(install.result().kind, QString("extract"));
        QVERIFY(!QFileInfo::exists(m_folder + "/b99999-cpu"));
    }

    void withoutRoomItSaysSoBeforeDownloading() {
        const QByteArray archive = goodArchive();
        m_server.serve("/llama-b99999-cpu.tar.gz", archive);
        LlamaInstall::Options small = options({packageFor(archive)});
        small.policy.reserveBytes = 1000;
        small.policy.freeSpace = [&](const QString &) { return qint64(archive.size()); };
        const int before = int(m_server.requestsFor("/llama-b99999-cpu.tar.gz").size());
        LlamaInstall install(small);
        QVERIFY(!run(install));
        QCOMPARE(install.result().kind, QString("space"));
        QCOMPARE(install.result().needed, qint64(archive.size()) + 1000);
        QCOMPARE(int(m_server.requestsFor("/llama-b99999-cpu.tar.gz").size()), before);
    }

    void stoppingTheDownloadLeavesNothing() {
        const QByteArray archive = goodArchive();
        FakeFileServer::Route route;
        route.body = archive;
        route.pieceBytes = 20; // the package is a few hundred bytes: slow enough to stop in the middle
        route.pauseMs = 40;
        m_server.serve("/llama-b99999-cpu.tar.gz", route);
        LlamaInstall install(options({packageFor(archive)}));
        install.install();
        QTRY_VERIFY_WITH_TIMEOUT(install.state() == LlamaInstall::State::Downloading && install.doneBytes() > 0, 10000);
        install.stop();
        QCOMPARE(install.state(), LlamaInstall::State::Idle);
        QCOMPARE(install.result().kind, QString("stopped"));
        QTest::qWait(100);
        QVERIFY(!QFileInfo::exists(m_folder + "/b99999-cpu"));
        QVERIFY(!QFileInfo::exists(m_folder + "/download/llama-b99999-cpu.tar.gz.part"));
    }

    void aComputerWithNoOfficialPackageIsToldSo() {
        LlamaInstall::Options arm = options({packageFor(goodArchive())});
        arm.arch = "arm64";
        LlamaInstall install(arm);
        QVERIFY(!install.package());
        QVERIFY(!run(install));
        QCOMPARE(install.result().kind, QString("unsupported"));
        QCOMPARE(install.result().detail, QString("arm64"));
    }

    // ---- A new version of the app ----

    void aPackageOfAnOlderVersionIsNotUsedAndIsRemovedWhenTheNewOneIsReady() {
        // The folder of version b1, from an older app, marked with its own hash.
        QVERIFY(write(m_folder + "/b1-cpu/llama-b1/llama-server", "#!/bin/sh\n"));
        QFile::setPermissions(m_folder + "/b1-cpu/llama-b1/llama-server", QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
        QVERIFY(write(m_folder + "/b1-cpu/.candeia-package", "b1 cpu abc\n"));
        QVERIFY(write(m_folder + "/.new-leftover/x", "half"));
        const QByteArray archive = goodArchive();
        m_server.serve("/llama-b99999-cpu.tar.gz", archive);
        LlamaInstall install(options({packageFor(archive)}));
        QVERIFY(!install.installed()); // the old one is not this app's
        QVERIFY(install.executable().isEmpty());
        QVERIFY(run(install));
        QCOMPARE(folderEntries(), QStringList{"b99999-cpu"}); // the old one and the half-opened one are gone
    }

    void aPackageWhoseFolderWasTamperedWithIsNotInstalled() {
        const QByteArray archive = goodArchive();
        m_server.serve("/llama-b99999-cpu.tar.gz", archive);
        LlamaInstall install(options({packageFor(archive)}));
        QVERIFY(run(install));
        QVERIFY(install.installed());
        // A mark of another hash (the app's package was swapped), the program gone, or the program a link: none is a package.
        QVERIFY(QFile::remove(m_folder + "/b99999-cpu/.candeia-package"));
        QVERIFY(!install.installed());
        QVERIFY(write(m_folder + "/b99999-cpu/.candeia-package", "b99999 cpu 0000\n"));
        QVERIFY(!install.installed());
        QVERIFY(write(m_folder + "/b99999-cpu/.candeia-package", "b99999 cpu " + packageFor(archive).sha256.toLatin1() + "\n"));
        QVERIFY(install.installed());
        QVERIFY(QFile::remove(m_folder + "/b99999-cpu/llama-b99999/llama-server"));
        QVERIFY(!install.installed());
        QVERIFY(QFile::link("/bin/sh", m_folder + "/b99999-cpu/llama-b99999/llama-server"));
        QVERIFY(!install.installed());
    }

    void aComputerThatNowPrefersTheOtherPackageKeepsAndUsesTheOneThatWorks() {
        const QByteArray archive = goodArchive();
        m_server.serve("/llama-b99999-cpu.tar.gz", archive);
        const QList<LlamaPackage> both{packageFor(archive, "cpu"), packageFor(archive, "vulkan")};
        {
            LlamaInstall first(options(both)); // no card: the CPU one
            QVERIFY(run(first));
        }
        // Later the computer has a card and its Vulkan loader: the Vulkan package is the one chosen now, and it is not installed.
        LlamaInstall::Options changed = options(both);
        changed.gpu = 1;
        changed.vulkan = 1;
        LlamaInstall second(changed);
        QCOMPARE(second.package()->variant, QString("vulkan"));
        QVERIFY(!second.installed());
        second.sweepStale(); // what the app does at every start
        QCOMPARE(folderEntries(), QStringList{"b99999-cpu"}); // the one that works is not swept away
        QVERIFY(second.executable().startsWith(m_folder + "/b99999-cpu/"));
        QVERIFY(QFileInfo(second.executable()).isExecutable());
    }

    void theStaleSweepTakesOnlyWhatTheAppMadeAndNeverThroughALink() {
        LlamaInstall install(options({packageFor(goodArchive())}));
        QVERIFY(write(m_folder + "/b1-cpu/x", "old"));
        QVERIFY(write(m_folder + "/mine/notes.txt", "the person's"));
        install.sweepStale();
        QCOMPARE(folderEntries(), QStringList{"mine"});

        QTemporaryDir elsewhere;
        QVERIFY(write(elsewhere.path() + "/b1-cpu/x", "somebody's own"));
        QVERIFY(QDir(m_folder).removeRecursively());
        QVERIFY(QFile::link(elsewhere.path(), m_folder));
        install.sweepStale();
        QVERIFY(QFileInfo::exists(elsewhere.path() + "/b1-cpu/x"));
        QVERIFY(QFile::remove(m_folder));
    }

    void theStaleSweepKeepsTheDownloadAndTheCurrentPackage() {
        const QByteArray archive = goodArchive();
        m_server.serve("/llama-b99999-cpu.tar.gz", archive);
        LlamaInstall install(options({packageFor(archive)}));
        QVERIFY(run(install));
        QVERIFY(write(m_folder + "/download/x.part", "half"));
        QVERIFY(write(m_folder + "/b0-vulkan/y", "old"));
        QVERIFY(write(m_folder + "/.new-1/z", "half"));
        install.sweepStale();
        QCOMPARE(folderEntries(), (QStringList{"b99999-cpu", "download"}));
        QVERIFY(install.installed());
    }
};

QTEST_MAIN(LlamaInstallTests)
#include "llamainstall_tests.moc"
