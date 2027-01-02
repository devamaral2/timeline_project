#include <QJsonArray>
#include <QJsonDocument>
#include <QScopeGuard>
#include <QSemaphore>
#include <QThreadPool>
#include <QtTest>

#include "remotefolders.h"
#include "generationrunner.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kMachine = QStringLiteral("00000000-0000-4000-8000-0000000000aa");
const Project kCasa{"01PROJCASA", "Casa", false, "pentagon", 196};

QStringList names(const MachineFolderAnswer &answer) {
    QStringList out;
    for (const MachineFolderAnswer::Folder &folder : answer.folders)
        out << folder.name;
    return out;
}

// A home folder made for the test, with an "outside" beside it.
struct Disk {
    QTemporaryDir root;
    QString home = root.filePath("home");
    QString outside = root.filePath("outside");

    Disk() {
        for (const QString &folder : {"home/projetos/braid/.git", "home/projetos/site", "home/Documentos", "home/.ssh/keys", "outside/secreto"})
            QDir().mkpath(root.filePath(folder));
        testsupport::write(home + "/nota.txt", "x");
    }
    void symlink(const QString &target, const QString &name) { QVERIFY(QFile::link(target, home + '/' + name)); }
};

// The real poll and the real folder links over a fake API: what the web asks is `api.pushFolderRequest`.
struct Rig {
    Disk disk;
    LlamaHost host;
    Harness h;
    std::unique_ptr<GenerationRunner> runner;
    std::unique_ptr<RemoteFolders> folders;
    int asked = 0;

    Rig() {
        h.api.setProjects({kCasa});
        h.api.setOrderWait(20);
        QVERIFY(h.signIn());
        runner = std::make_unique<GenerationRunner>(&h.api, &h.session, &host, kMachine);
        runner->setPollGap(10);
        runner->setRetryInterval(30);
        folders = std::make_unique<RemoteFolders>(&h.api, &h.session, &h.folderLinks, kMachine);
        folders->setHome(disk.home);
        QObject::connect(runner.get(), &GenerationRunner::folderRequested, folders.get(), &RemoteFolders::handle);
    }
    QString ask(const QString &kind, const QString &path, const QString &projectId = {}, bool replace = false) {
        MachineOrder order;
        order.id = QStringLiteral("request-%1").arg(++asked);
        order.kind = kind;
        order.path = path;
        order.projectId = projectId;
        order.replace = replace;
        h.api.pushFolderRequest(order);
        return order.id;
    }
    // Asks and waits for what the web gets.
    QJsonObject answerTo(const QString &kind, const QString &path, const QString &projectId = {}, bool replace = false) {
        const QString id = ask(kind, path, projectId, replace);
        [this, id] { QTRY_VERIFY_WITH_TIMEOUT(h.api.folderAnswer(id).has_value(), 5000); }();
        return h.api.folderAnswer(id).value_or(QJsonObject());
    }
};

QJsonObject refusal(const QString &reason) {
    return {{"result", "refused"}, {"reason", reason}};
}

} // namespace

// What the person sees and opens of this computer from the web or the phone (ADR 0102): folders of the home, by name, never a hidden one nor
// one outside it, and the folder link is the only thing that is written.
class RemoteFoldersTests : public QObject {
    Q_OBJECT

private slots:
    void theFoldersOfTheHomeAreShownWithoutFilesOrHiddenOnes() {
        Disk disk;
        const MachineFolderAnswer home = RemoteFolders::read(disk.home, "", {});
        QCOMPARE(home.result, QString("folders"));
        QCOMPARE(names(home), QStringList({"Documentos", "projetos"}));
        QVERIFY(!home.repository && !home.truncated);

        const MachineFolderAnswer inside = RemoteFolders::read(disk.home, "projetos", {{"p2", disk.home + "/projetos/site"}, {"p9", "/gone"}});
        QCOMPARE(names(inside), QStringList({"braid", "site"}));
        QVERIFY(inside.folders.at(0).repository);
        QVERIFY(!inside.folders.at(1).repository);
        QCOMPARE(inside.folders.at(0).projectId, QString());
        QCOMPARE(inside.folders.at(1).projectId, QString("p2"));
        QVERIFY(RemoteFolders::read(disk.home, "projetos/braid", {}).repository);
        // No answer says where the home is.
        QVERIFY(!QJsonDocument(inside.toJson()).toJson().contains(disk.root.path().toUtf8()));
    }

    void aWorktreeWhoseGitIsAFileIsARepository() {
        Disk disk;
        QVERIFY(testsupport::write(disk.home + "/Documentos/.git", "gitdir: /x"));
        QVERIFY(RemoteFolders::read(disk.home, "Documentos", {}).repository);
    }

    void nothingOutsideTheHomeIsReadOrOpened_data() {
        QTest::addColumn<QString>("path");
        for (const char *path : {"..", "../outside", "projetos/../../outside", "/etc", "/", "~", "~/projetos", ".ssh", ".ssh/keys", "projetos/braid/.git",
                                 "projetos//braid", "projetos/", "./projetos", "a\\b", "sumiu", "nota.txt", "fora", "fora/secreto", "chaves", "chaves/keys"})
            QTest::newRow(path) << QString::fromUtf8(path);
        QTest::newRow("control") << QStringLiteral("a\nb");
        QTest::newRow("null") << QString(QChar(0)) + "projetos";
        QTest::newRow("long") << QString(1025, 'a');
    }
    void nothingOutsideTheHomeIsReadOrOpened() {
        QFETCH(QString, path);
        Disk disk;
        disk.symlink(disk.outside, "fora");
        disk.symlink(disk.home + "/.ssh", "chaves");
        QCOMPARE(RemoteFolders::resolve(disk.home, path), QString());
        QCOMPARE(RemoteFolders::read(disk.home, path, {}).toJson(), refusal("folder_not_found"));
    }

    void aLinkThatLeavesTheHomeIsNotShownAndOneInsideIs() {
        Disk disk;
        disk.symlink(disk.outside, "fora");
        disk.symlink(disk.home + "/.ssh", "chaves");
        disk.symlink(disk.home + "/projetos/braid", "atalho");
        const MachineFolderAnswer home = RemoteFolders::read(disk.home, "", {{"p1", disk.home + "/projetos/braid"}});
        QCOMPARE(names(home), QStringList({"atalho", "Documentos", "projetos"}));
        QVERIFY(home.folders.first().repository);
        QCOMPARE(home.folders.first().projectId, QString("p1"));
    }

    void aHomeThatIsItselfALinkWorks() {
        Disk disk;
        const QString link = disk.root.filePath("casa");
        QVERIFY(QFile::link(disk.home, link));
        QCOMPARE(names(RemoteFolders::read(link, "", {})), QStringList({"Documentos", "projetos"}));
    }

    void aHugeFolderIsCutByCountAndBySize() {
        Disk disk;
        for (int i = 0; i < 310; ++i)
            QDir().mkpath(disk.home + QStringLiteral("/muitas/p%1").arg(i, 3, 10, QChar('0')));
        const MachineFolderAnswer many = RemoteFolders::read(disk.home, "muitas", {});
        QCOMPARE(many.folders.size(), 300);
        QVERIFY(many.truncated);
        QCOMPARE(many.folders.last().name, QString("p299"));

        for (int i = 0; i < 200; ++i)
            QDir().mkpath(disk.home + QStringLiteral("/longas/%1%2").arg(i, 3, 10, QChar('0')).arg(QString(200, 'n')));
        const MachineFolderAnswer longer = RemoteFolders::read(disk.home, "longas", {});
        QVERIFY(longer.truncated);
        QVERIFY(longer.folders.size() > 50);
        QVERIFY(QJsonDocument(longer.toJson()).toJson(QJsonDocument::Compact).size() <= RemoteFolders::kMaxAnswerBytes);
    }

    void theWebGetsTheFoldersThroughThePoll() {
        Rig rig;
        const QJsonObject answer = rig.answerTo("folders", "projetos");
        QCOMPARE(answer, QJsonObject({{"result", "folders"},
                                      {"repository", false},
                                      {"projectId", QJsonValue::Null},
                                      {"folders", QJsonArray{QJsonObject{{"name", "braid"}, {"repository", true}, {"projectId", QJsonValue::Null}},
                                                             QJsonObject{{"name", "site"}, {"repository", false}, {"projectId", QJsonValue::Null}}}},
                                      {"truncated", false}}));
        QCOMPARE(rig.h.api.callCount("acceptMachineOrder"), 0);
        QCOMPARE(rig.answerTo("folders", "../outside"), refusal("folder_not_found"));
    }

    void openingAFolderLinksTheProjectOnThisComputer() {
        Rig rig;
        QCOMPARE(rig.answerTo("link_folder", "projetos/braid", kCasa.id), QJsonObject({{"result", "linked"}}));
        QCOMPARE(rig.h.folderLinks.folderOf(kCasa.id), rig.disk.home + "/projetos/braid");
        QCOMPARE(rig.answerTo("folders", "projetos/braid").value("projectId").toString(), kCasa.id);
        // Again is the same link; nothing was written in the folder.
        QCOMPARE(rig.answerTo("link_folder", "projetos/braid", kCasa.id), QJsonObject({{"result", "linked"}}));
        QCOMPARE(QDir(rig.disk.home + "/projetos/braid").entryList(QDir::AllEntries | QDir::Hidden | QDir::NoDotAndDotDot), QStringList({".git"}));
    }

    void theOtherFolderOfAProjectOnlyChangesWithThePersonsYes() {
        Rig rig;
        QVERIFY(rig.h.folderLinks.link(kCasa.id, rig.disk.home + "/projetos/site"));
        QCOMPARE(rig.answerTo("link_folder", "projetos/braid", kCasa.id), refusal("project_has_folder"));
        QCOMPARE(rig.h.folderLinks.folderOf(kCasa.id), rig.disk.home + "/projetos/site");
        QCOMPARE(rig.answerTo("link_folder", "projetos/braid", kCasa.id, true), QJsonObject({{"result", "linked"}}));
        QCOMPARE(rig.h.folderLinks.folderOf(kCasa.id), rig.disk.home + "/projetos/braid");
    }

    void aFolderThatIsGoneDoesNotHoldTheProject() {
        Rig rig;
        QVERIFY(rig.h.folderLinks.link(kCasa.id, rig.disk.home + "/projetos/site"));
        QVERIFY(QDir().rmdir(rig.disk.home + "/projetos/site"));
        QCOMPARE(rig.answerTo("link_folder", "projetos/braid", kCasa.id), QJsonObject({{"result", "linked"}}));
    }

    void theHomeAndWhatIsOutsideAreNeverLinked() {
        Rig rig;
        rig.disk.symlink(rig.disk.outside, "fora");
        QCOMPARE(rig.answerTo("link_folder", "", kCasa.id), refusal("folder_failed"));
        for (const char *path : {"fora", "../outside", ".ssh", "sumiu"})
            QCOMPARE(rig.answerTo("link_folder", path, kCasa.id), refusal("folder_not_found"));
        QCOMPARE(rig.h.folderLinks.folderOf(kCasa.id), QString());
    }

    void anAnswerThatDidNotArriveIsSentAgainAndOneNobodyWaitsForIsNot() {
        Rig rig;
        rig.h.api.failNext("answerMachineFolder", {ApiError::Network, 0, 0, "down"}, 1);
        QCOMPARE(rig.answerTo("folders", "").value("result").toString(), QString("folders"));
        QCOMPARE(rig.h.api.callCount("answerMachineFolder"), 2);

        rig.h.api.failNext("answerMachineFolder", {ApiError::NotFound, 404, 0, "gone"}, 1);
        const QString id = rig.ask("folders", "");
        QTRY_COMPARE(rig.h.api.callCount("answerMachineFolder"), 3);
        const int polls = rig.h.api.callCount("pollMachineOrders");
        QTRY_VERIFY(rig.h.api.callCount("pollMachineOrders") > polls + 1); // it came again
        QCOMPARE(rig.h.api.callCount("answerMachineFolder"), 3);
        QVERIFY(!rig.h.api.folderAnswer(id).has_value());
    }

    void whatOneAccountAskedIsNotLinkedForTheNext() {
        Rig rig;
        MachineOrder order;
        order.id = "request-x";
        order.kind = "link_folder";
        order.path = "projetos/braid";
        order.projectId = kCasa.id;
        // The disk is only read after the sign-out: the one thread of the pool is held until then.
        QThreadPool *pool = QThreadPool::globalInstance();
        const int threads = pool->maxThreadCount();
        pool->waitForDone();
        pool->setMaxThreadCount(1);
        QSemaphore signedOut;
        const auto letGo = qScopeGuard([&] {
            signedOut.release();
            pool->waitForDone();
            pool->setMaxThreadCount(threads);
        });
        pool->start([&signedOut] {
            signedOut.acquire();
            signedOut.release();
        });
        rig.folders->handle(order);
        rig.h.session.logout();
        QTRY_COMPARE(rig.h.session.state(), QString("signedOut"));
        signedOut.release();
        pool->waitForDone();
        QCoreApplication::processEvents(); // what the read handed back to the window's thread
        QCOMPARE(rig.h.api.callCount("answerMachineFolder"), 0);
        QVERIFY(rig.h.folderLinks.linkedFolders().isEmpty());
    }
};

QTEST_MAIN(RemoteFoldersTests)
#include "remotefolders_tests.moc"
