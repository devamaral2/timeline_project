#include <QBuffer>
#include <QMimeData>
#include <QImage>
#include <QPainter>
#include <QQuickItem>
#include <QQuickWindow>
#include <QtTest>

#include "claudestream.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kSession = "5e55a10e-0271-4271-8271-000000000271"; // tool_trace_session
const QString kCwd = "/home/user/project";
const QString kLsFiles = "git -c core.quotepath=off ls-files -z --cached --others --exclude-standard";

bool laidOut(const Harness &h, const QString &name) {
    QQuickItem *item = h.find(name);
    return h.shown(name) && item->width() > 0 && item->height() > 0;
}

QByteArray pngOf(int width, int height, const QColor &color, const char *format = "PNG") {
    QImage image(width, height, QImage::Format_RGB32);
    image.fill(color);
    QByteArray bytes;
    QBuffer buffer(&bytes);
    buffer.open(QIODevice::WriteOnly);
    image.save(&buffer, format);
    return bytes;
}

QStringList rowsOf(const Harness &h) {
    QStringList out;
    for (const QVariant &row : h.fileMentions.results())
        out << row.toMap().value("path").toString();
    return out;
}

} // namespace

// `@` files and pictures in the composer of a Claude Code Session (ticket 276), in the real
// window with the fake client and a fake git.
class ClaudeAttachUiTests : public QObject {
    Q_OBJECT

    struct Open {
        Harness h;
        QTemporaryDir files;
        Open() {
            ProcessResult listing;
            listing.exitCode = 0;
            listing.out = QStringList({"README.md", "src/main.cpp", "src/parser.cpp", "src/parser.h", "docs/my notes.md"}).join(QChar('\0')) + QChar('\0');
            h.runner.setResult(kLsFiles, listing);
            h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, QDateTime::currentDateTimeUtc().addSecs(-3 * 3600));
            QVERIFY(h.load());
            QVERIFY(h.signIn());
            QVERIFY(QTest::qWaitFor([this] { return h.claudeSessions.loaded(); }, 5000));
            h.workspace.setSidebarMode("claude");
            QTRY_VERIFY_WITH_TIMEOUT(laidOut(h, "claudeRow-" + kSession), 5000);
            h.click(h.find("claudeRow-" + kSession));
            QTRY_VERIFY(!h.chat.activeLoading());
            QTRY_VERIFY(laidOut(h, "composerInput"));
            h.click(h.find("composerInput"));
        }
        QString write(const QString &name, const QByteArray &bytes) {
            const QString path = files.filePath(name);
            QFile file(path);
            if (!file.open(QIODevice::WriteOnly))
                qFatal("temp file");
            file.write(bytes);
            return path;
        }
        FakeClaudeProcess *process() { return h.claudeCode.last(); }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    // ---- @ ----

    void anAtListsTheFilesOfTheFolderAndTypingNarrowsThem() {
        Open o;
        o.h.type("see @");
        QTRY_VERIFY(laidOut(o.h, "mentionList"));
        QCOMPARE(rowsOf(o.h), QStringList({"src", "docs", "README.md"}));
        QCOMPARE(o.h.runner.calls().last().workDir, kCwd);
        o.h.type("pars");
        QTRY_COMPARE(rowsOf(o.h), QStringList({"src/parser.h", "src/parser.cpp"}));
        QTRY_VERIFY(laidOut(o.h, "mentionOption_1"));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void enterPicksTheCurrentFileInsteadOfSendingAndTheCitationReadsLikeClaudeCode() {
        Open o;
        o.h.type("see @pars");
        QTRY_COMPARE(rowsOf(o.h).size(), 2);
        o.h.key(Qt::Key_Down);
        o.h.key(Qt::Key_Return);
        QCOMPARE(o.h.chat.draft(), QString("see @src/parser.cpp "));
        QVERIFY(!o.h.shown("mentionPopover"));
        QVERIFY(!o.process());
        // Enter now sends, with the citation in the text.
        o.h.type("now");
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process() && o.process()->userTexts() == QStringList({"see @src/parser.cpp now"}));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aFolderKeepsTheListOpenAndAPathWithASpaceIsQuoted() {
        Open o;
        o.h.type("@do");
        QTRY_VERIFY(!rowsOf(o.h).isEmpty());
        o.h.key(Qt::Key_Tab);
        QCOMPARE(o.h.chat.draft(), QString("@docs/"));
        QTRY_VERIFY(laidOut(o.h, "mentionList"));
        QTRY_COMPARE(rowsOf(o.h), QStringList({"docs/my notes.md"}));
        o.h.click(o.h.find("mentionOption_0"));
        QCOMPARE(o.h.chat.draft(), QString("@\"docs/my notes.md\" "));
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void escClosesTheListAndDoesNotInterruptTheTurn() {
        Open o;
        o.h.type("go");
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process());
        o.h.type(" @");
        QTRY_VERIFY(laidOut(o.h, "mentionList"));
        o.h.key(Qt::Key_Escape);
        QVERIFY(!o.h.shown("mentionPopover"));
        QCOMPARE(o.process()->requests("interrupt").size(), 0);
        o.h.key(Qt::Key_Escape); // the list is gone: now it interrupts
        QCOMPARE(o.process()->requests("interrupt").size(), 1);
    }

    void aWordWithNoMatchLeavesEnterToSend() {
        Open o;
        o.h.type("@zzzz");
        QTRY_VERIFY(!o.h.fileMentions.loading());
        QVERIFY(!o.h.shown("mentionPopover"));
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process() && o.process()->userTexts() == QStringList({"@zzzz"}));
    }

    void inAChatTaskTheAtStillAttachesArtifacts() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_VERIFY(laidOut(h, "composerInput"));
        h.click(h.find("composerInput"));
        h.type("@");
        QTRY_VERIFY(laidOut(h, "attachPopover"));
        QVERIFY(!h.shown("mentionPopover"));
        QCOMPARE(h.runner.callCount("run", kLsFiles), 0);
        QVERIFY(h.chat.draft().isEmpty());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    // ---- images ----

    void aPastedPictureShowsAsARemovableAttachmentAndGoesWithTheMessage() {
        Open o;
        const QByteArray png = pngOf(32, 32, Qt::red);
        o.h.chat.setClipboardReader([png] {
            Chat::ClipboardContent content;
            content.image.loadFromData(png);
            return content;
        });
        o.h.key(Qt::Key_V, Qt::ControlModifier);
        QTRY_VERIFY(laidOut(o.h, "composerImages"));
        QCOMPARE(o.h.chat.images().size(), 1);
        const QString id = o.h.chat.images().first().toMap().value("id").toString();
        QVERIFY(laidOut(o.h, "composerImage_" + id));
        QVERIFY(laidOut(o.h, "composerImageThumb_" + id));
        QCOMPARE(o.h.find("composerImageThumb_" + id)->property("status").toInt(), 1); // Image.Ready
        QVERIFY(o.h.chat.canSend()); // a picture alone is a message
        o.h.type("What colour is it?");
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process() && !o.process()->userTexts().isEmpty());
        QCOMPARE(o.process()->userTexts(), QStringList({"[Image #1] What colour is it?"}));
        const QList<QJsonObject> images = o.process()->userImages().first();
        QCOMPARE(images.size(), 1);
        QCOMPARE(images.first().value("media_type").toString(), QString("image/png"));
        QCOMPARE(images.first().value("type").toString(), QString("base64"));
        const QImage sent = QImage::fromData(QByteArray::fromBase64(images.first().value("data").toString().toLatin1()));
        QCOMPARE(sent.size(), QSize(32, 32));
        QCOMPARE(sent.pixelColor(5, 5), QColor(Qt::red));
        // The message went out as the API's content array: the picture, then the text.
        const QJsonArray content = o.process()->sent().last().value("message").toObject().value("content").toArray();
        QCOMPARE(content.at(0).toObject().value("type").toString(), QString("image"));
        QCOMPARE(content.at(1).toObject().value("type").toString(), QString("text"));
        QVERIFY(!o.h.shown("composerImages"));
        QCOMPARE(o.h.chat.images().size(), 0);
        QVERIFY_NO_QML_WARNINGS(o.h);
    }

    void aRemovedPictureIsNotSent() {
        Open o;
        o.h.chat.attachImageBytes(pngOf(8, 8, Qt::blue), "a.png");
        o.h.chat.attachImageBytes(pngOf(8, 8, Qt::green), "b.png");
        QTRY_COMPARE(o.h.chat.images().size(), 2);
        const QString first = o.h.chat.images().first().toMap().value("id").toString();
        QTRY_VERIFY(laidOut(o.h, "composerImageRemove_" + first));
        QTRY_VERIFY(o.h.find("composerImages")->height() > 0);
        QQuickItem *remove = o.h.find("composerImageRemove_" + first);
        o.h.click(remove);
        QCOMPARE(o.h.chat.images().size(), 1);
        o.h.type("x");
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process() && !o.process()->userImages().isEmpty());
        QCOMPARE(o.process()->userImages().first().size(), 1);
        const QImage sent = QImage::fromData(QByteArray::fromBase64(o.process()->userImages().first().first().value("data").toString().toLatin1()));
        QCOMPARE(sent.pixelColor(1, 1), QColor(Qt::green));
    }

    void aPictureAloneIsSentWithItsMarkerAndATextPasteIsLeftToTheField() {
        Open o;
        o.h.chat.setClipboardReader([] {
            Chat::ClipboardContent content;
            content.hasText = true;
            content.image = QImage(4, 4, QImage::Format_RGB32); // a page's picture comes with its text
            return content;
        });
        QVERIFY(!o.h.chat.pasteImage());
        QCOMPARE(o.h.chat.images().size(), 0);
        QVERIFY(o.h.chat.attachImageBytes(pngOf(8, 8, Qt::blue), "only.png"));
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process() && !o.process()->userTexts().isEmpty());
        QCOMPARE(o.process()->userTexts(), QStringList({"[Image #1]"}));
    }

    void droppedFilesAreAttachedAndOnlyPicturesAreAccepted() {
        Open o;
        const QString png = o.write("shot.png", pngOf(16, 16, Qt::yellow));
        const QString jpg = o.write("photo.jpg", pngOf(16, 16, Qt::yellow, "JPG"));
        const QString text = o.write("notes.txt", "not a picture");
        QVERIFY(o.h.chat.attachImageFiles({QUrl::fromLocalFile(png), QUrl::fromLocalFile(jpg)}));
        QCOMPARE(o.h.chat.images().size(), 2);
        QVERIFY(!o.h.chat.attachImageFiles({QUrl::fromLocalFile(text)}));
        QCOMPARE(o.h.chat.imageError(), QString("notAnImage"));
        QTRY_VERIFY(laidOut(o.h, "composerImageError"));
        o.h.type("hi");
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process() && !o.process()->userTexts().isEmpty());
        QCOMPARE(o.process()->userTexts(), QStringList({"[Image #1] [Image #2] hi"}));
        const QList<QJsonObject> images = o.process()->userImages().first();
        QCOMPARE(images.at(0).value("media_type").toString(), QString("image/png"));
        QCOMPARE(images.at(1).value("media_type").toString(), QString("image/jpeg"));
    }

    void aDropOnTheBoxAttachesThePicture() {
        Open o;
        const QString png = o.write("drop.png", pngOf(16, 16, Qt::cyan));
        auto *mime = new QMimeData;
        mime->setUrls({QUrl::fromLocalFile(png)});
        const QPointF at = o.h.find("composerInput")->mapToScene(QPointF(20, 10));
        QDragEnterEvent enter(at, Qt::CopyAction, mime, Qt::LeftButton, {});
        QCoreApplication::sendEvent(o.h.window(), &enter);
        QTRY_VERIFY(laidOut(o.h, "composerDropHint"));
        QDropEvent drop(at, Qt::CopyAction, mime, Qt::LeftButton, {});
        QCoreApplication::sendEvent(o.h.window(), &drop);
        QTRY_COMPARE(o.h.chat.images().size(), 1);
        QVERIFY(!o.h.shown("composerDropHint"));
        delete mime;
    }

    void aDropOfRawImageDataAttachesThePictureToo() {
        Open o;
        // A picture dragged out of a web page: image bytes, no file behind them.
        auto *mime = new QMimeData;
        mime->setData("image/png", pngOf(16, 16, Qt::cyan));
        const QPointF at = o.h.find("composerInput")->mapToScene(QPointF(20, 10));
        QDragEnterEvent enter(at, Qt::CopyAction, mime, Qt::LeftButton, {});
        QCoreApplication::sendEvent(o.h.window(), &enter);
        QTRY_VERIFY(laidOut(o.h, "composerDropHint"));
        QDropEvent drop(at, Qt::CopyAction, mime, Qt::LeftButton, {});
        QCoreApplication::sendEvent(o.h.window(), &drop);
        QTRY_COMPARE(o.h.chat.images().size(), 1);
        QVERIFY(!o.h.shown("composerDropHint"));
        delete mime;
    }

    void aDropOfSomethingThatIsNotAPictureIsNotTaken() {
        Open o;
        auto *mime = new QMimeData;
        mime->setText("just words");
        const QPointF at = o.h.find("composerInput")->mapToScene(QPointF(20, 10));
        QDragEnterEvent enter(at, Qt::CopyAction, mime, Qt::LeftButton, {});
        QCoreApplication::sendEvent(o.h.window(), &enter);
        QVERIFY(!o.h.shown("composerDropHint"));
        QDropEvent drop(at, Qt::CopyAction, mime, Qt::LeftButton, {});
        QCoreApplication::sendEvent(o.h.window(), &drop);
        QCOMPARE(o.h.chat.images().size(), 0);
        delete mime;
    }

    void aBigPictureIsScaledDownAndANonPictureIsRefused() {
        Open o;
        QVERIFY(o.h.chat.attachImageBytes(pngOf(4000, 1000, Qt::magenta), "wide.png"));
        QVERIFY(!o.h.chat.attachImageBytes("MZ definitely not a picture", "x.png"));
        o.h.type("x");
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process() && !o.process()->userImages().isEmpty());
        const QImage sent = QImage::fromData(QByteArray::fromBase64(o.process()->userImages().first().first().value("data").toString().toLatin1()));
        QCOMPARE(sent.size(), QSize(2000, 500));
    }

    void aQueuedMessageKeepsItsPictureAndRetryResendsIt() {
        Open o;
        o.h.type("first");
        o.h.key(Qt::Key_Return);
        QTRY_VERIFY(o.process());
        o.h.chat.attachImageBytes(pngOf(8, 8, Qt::red), "q.png");
        o.h.type("second");
        o.h.key(Qt::Key_Return);
        QTRY_COMPARE(o.process()->userTexts(), QStringList({"first", "[Image #1] second"}));
        QCOMPARE(o.process()->userImages().last().size(), 1);
        QCOMPARE(o.process()->userImages().first().size(), 0);
        o.h.chat.retryClaude();
        QTRY_COMPARE(o.process()->userImages().size(), 3);
        QCOMPARE(o.process()->userImages().last().size(), 1);
    }

    void aChatTaskDoesNotTakePictures() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QVERIFY(!h.chat.attachImageBytes(pngOf(8, 8, Qt::red), "t.png"));
        QCOMPARE(h.chat.images().size(), 0);
    }
};

QTEST_MAIN(ClaudeAttachUiTests)
#include "claudeattach_ui_tests.moc"
