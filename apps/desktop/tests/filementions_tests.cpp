#include <QtTest>

#include "fakerunner.h"
#include "filementions.h"

namespace {

const QString kFolder = "/home/user/project";
const QString kLsFiles = "git -c core.quotepath=off ls-files --cached --others --exclude-standard";

ProcessResult listing(const QStringList &paths) {
    ProcessResult result;
    result.out = paths.join('\n') + '\n';
    result.exitCode = 0;
    return result;
}

QStringList pathsOf(const FileMentions &mentions) {
    QStringList out;
    for (const QVariant &row : mentions.results())
        out << row.toMap().value("path").toString();
    return out;
}

} // namespace

// The `@` list of a Claude Code Session (ticket 276), without a window.
class FileMentionsTests : public QObject {
    Q_OBJECT

    struct Setup {
        FakeLocalRunner runner;
        FileMentions mentions{&runner};
        Setup() {
            runner.setResult(kLsFiles, listing({"README.md", "package.json", "src/main.cpp", "src/parser.cpp", "src/parser.h",
                                                "src/util/paths.cpp", "docs/my notes.md", "tests/parser_tests.cpp"}));
        }
        // Types `text` with the cursor at its end and waits for the list.
        void at(const QString &text) {
            mentions.update(text, int(text.size()), kFolder);
            QTRY_VERIFY(!mentions.loading());
        }
    };

private slots:
    void anAtAtTheStartOfAWordListsTheTopOfTheFolderFoldersFirst() {
        Setup s;
        s.at("look at @");
        QVERIFY(s.mentions.active());
        QVERIFY(s.mentions.visible());
        QCOMPARE(pathsOf(s.mentions), QStringList({"src", "docs", "tests", "README.md", "package.json"}));
        QVERIFY(s.mentions.results().first().toMap().value("isDir").toBool());
        // git was asked, in the session's folder, for what is tracked or not ignored.
        QCOMPARE(s.runner.callCount("run", kLsFiles), 1);
        QCOMPARE(s.runner.calls().first().workDir, kFolder);
    }

    void typingNarrowsTheListNameFirst() {
        Setup s;
        s.at("@pars");
        QCOMPARE(pathsOf(s.mentions).first(), QString("src/parser.h"));
        QCOMPARE(pathsOf(s.mentions), QStringList({"src/parser.h", "src/parser.cpp", "tests/parser_tests.cpp"}));
        s.at("@src/");
        QCOMPARE(pathsOf(s.mentions).first(), QString("src/util")); // folders ahead of files
        QVERIFY(pathsOf(s.mentions).contains("src/main.cpp"));
        s.at("@zzzz");
        QVERIFY(s.mentions.active());
        QVERIFY(!s.mentions.visible()); // nothing to show: Enter sends
    }

    void scatteredLettersMatchLast() {
        Setup s;
        s.at("@spc");
        QCOMPARE(pathsOf(s.mentions).first(), QString("src/parser.cpp"));
    }

    void acceptingAFileWritesTheCitationAndAspace() {
        Setup s;
        s.mentions.update("read @pars now", 10, kFolder); // the cursor is at the end of the word
        QTRY_VERIFY(!s.mentions.loading());
        QCOMPARE(s.mentions.query(), QString("pars"));
        const QVariantMap done = s.mentions.accept("read @pars now", 10, 1);
        QCOMPARE(done.value("text").toString(), QString("read @src/parser.cpp  now"));
        QCOMPARE(done.value("cursor").toInt(), 21);
    }

    void aPathWithASpaceIsQuoted() {
        Setup s;
        s.at("@my");
        QCOMPARE(pathsOf(s.mentions).first(), QString("docs/my notes.md"));
        QCOMPARE(s.mentions.accept("@my", 3).value("text").toString(), QString("@\"docs/my notes.md\" "));
    }

    void aFolderKeepsTheWordOpenToGoOnInside() {
        Setup s;
        s.at("@sr");
        const QVariantMap done = s.mentions.accept("@sr", 3);
        QCOMPARE(done.value("text").toString(), QString("@src/"));
        s.mentions.update(done.value("text").toString(), done.value("cursor").toInt(), kFolder);
        QVERIFY(s.mentions.visible());
        QCOMPARE(pathsOf(s.mentions).first(), QString("src/util"));
    }

    void anAtInsideAWordIsNotAMention() {
        Setup s;
        s.at("mail me@x.io");
        QVERIFY(!s.mentions.active());
        QVERIFY(!s.mentions.visible());
        QCOMPARE(s.runner.callCount("run"), 0);
        // And a folder-less box (a chat task) never opens it.
        s.mentions.update("@", 1, QString());
        QVERIFY(!s.mentions.active());
    }

    void closingHidesTheListUntilAnotherWordStarts() {
        Setup s;
        s.at("@pars");
        s.mentions.close();
        QVERIFY(!s.mentions.visible());
        s.mentions.update("@parse", 6, kFolder);
        QVERIFY(!s.mentions.visible());
        s.mentions.update("@parse and @", 12, kFolder);
        QVERIFY(s.mentions.visible());
    }

    void theListIsReadOnceWhileItIsFreshAndMovesWrap() {
        Setup s;
        s.at("@a");
        s.at("@ab");
        QCOMPARE(s.runner.callCount("run", kLsFiles), 1);
        s.at("@src/");
        const int count = int(s.mentions.results().size());
        s.mentions.move(-1);
        QCOMPARE(s.mentions.current(), count - 1);
        s.mentions.move(1);
        QCOMPARE(s.mentions.current(), 0);
    }

    void aFolderThatIsNotARepositoryIsWalkedWithoutDotAndBuildFolders() {
        FakeLocalRunner runner;
        FileMentions mentions(&runner);
        runner.setDir(kFolder, {{".git", true, false, 0}, {"node_modules", true, false, 0}, {"src", true, false, 0}, {"notes.txt", false, false, 5}});
        runner.setDir(kFolder + "/src", {{"app.js", false, false, 3}});
        mentions.update("@", 1, kFolder);
        QTRY_VERIFY(!mentions.loading());
        mentions.update("@a", 2, kFolder);
        QCOMPARE(pathsOf(mentions), QStringList({"src/app.js"}));
        mentions.update("@no", 3, kFolder);
        QCOMPARE(pathsOf(mentions), QStringList({"notes.txt"}));
    }
};

QTEST_GUILESS_MAIN(FileMentionsTests)
#include "filementions_tests.moc"
