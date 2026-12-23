#include <QDir>
#include <QFile>
#include <QQuickItem>
#include <QtTest>

#include "links.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const char *const kRefused = "file:///nonexistent/secret";
const char *const kAllowed = "https://example.invalid/page";

void activate(QQuickItem *text, const QString &link) {
    QVERIFY(QMetaObject::invokeMethod(text, "linkActivated", Q_ARG(QString, link)));
}

} // namespace

// A link in a text of an agent reaches the system only when it is http, https or mailto.
class LinksTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void onlyWebAndMailLinksAreOpened_data() {
        QTest::addColumn<QString>("link");
        QTest::addColumn<bool>("opens");
        const auto row = [](const char *link, bool opens) { QTest::newRow(link) << QString(link) << opens; };
        row("https://example.com/a?b=1#c", true);
        row("http://example.com", true);
        row("HTTPS://Example.com", true);
        row("mailto:ana@example.com?subject=oi", true);
        row("mailto:ana@example.com?body=oi&cc=b@example.com&bcc=c@example.com", true);
        row("mailto:ana@example.com?attach=/etc/passwd", false);
        row("mailto:ana@example.com?subject=oi&attach=/etc/passwd", false);
        row("mailto:?subject=oi", false);
        row("file:///etc/passwd", false);
        row("FILE:///etc/passwd", false);
        row("/etc/passwd", false);
        row("page.html", false);
        row("//example.com/a", false);
        row("qrc:/Main.qml", false);
        row("data:text/html,<b>x</b>", false);
        row("javascript:alert(1)", false);
        row("smb://server/share", false);
        row("ssh://server", false);
        row("vscode://file/etc/passwd", false);
        row("https:/etc/passwd", false);
        row("http:", false);
        row("mailto:", false);
        row("", false);
    }

    void onlyWebAndMailLinksAreOpened() {
        QFETCH(QString, link);
        QFETCH(bool, opens);
        QList<QUrl> opened;
        Links links;
        links.setOpener([&](const QUrl &url) {
            opened << url;
            return true;
        });
        QCOMPARE(links.open(link), opens);
        QCOMPARE(opened.size(), opens ? 1 : 0);
    }

    void anAnswerOpensOnlyThroughTheFilter() {
        Harness h;
        RequestDto request;
        request.id = "01CHAT";
        request.kind = "chat";
        request.route = "steps";
        request.status = "completed";
        request.title = "Link";
        request.project = {"01PROJ", "diario", true};
        Turn turn;
        turn.id = "turn-1";
        turn.route = "steps";
        turn.status = "completed";
        turn.text = "oi";
        turn.message = "[aqui](file:///nonexistent/secret)";
        request.turns << turn;
        h.api.setRequests({request});
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.openConversation("01CHAT", "Link");
        QTRY_VERIFY(h.shown("turnMessage"));
        activate(h.find("turnMessage"), kRefused);
        QCOMPARE(h.openedUrls, QList<QUrl>());
        activate(h.find("turnMessage"), kAllowed);
        QCOMPARE(h.openedUrls, QList<QUrl>{QUrl(kAllowed)});
    }

    void anArtifactOpensOnlyThroughTheFilter() {
        Harness h;
        Artifact artifact;
        artifact.id = "01ART";
        artifact.name = "Notas";
        artifact.type = "text";
        artifact.body = "[aqui](file:///nonexistent/secret)";
        artifact.projectName = "diario";
        artifact.personal = true;
        h.api.setArtifacts({artifact});
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.openArtifact("01ART");
        QTRY_VERIFY(h.shown("artifactBody"));
        activate(h.find("artifactBody"), kRefused);
        QCOMPARE(h.openedUrls, QList<QUrl>());
        activate(h.find("artifactBody"), kAllowed);
        QCOMPARE(h.openedUrls, QList<QUrl>{QUrl(kAllowed)});
    }

    // The other screens (the plan card, the trace of Claude Code, and the ones to come) are held to the
    // same filter by what their source says: nobody opens a link by itself.
    void noScreenOpensALinkByItself() {
        const QDir sources(QFileInfo(QFINDTESTDATA("../src/Main.qml")).absolutePath());
        const QStringList files = sources.entryList({"*.qml"}, QDir::Files);
        QVERIFY(files.size() > 20);
        int handlers = 0;
        for (const QString &name : files) {
            QFile file(sources.filePath(name));
            QVERIFY(file.open(QIODevice::ReadOnly));
            for (const QByteArray &line : file.readAll().split('\n')) {
                const QByteArray where = name.toUtf8() + ": " + line.trimmed();
                QVERIFY2(!line.contains("openUrlExternally"), where.constData());
                if (line.contains("onLinkActivated")) {
                    ++handlers;
                    QVERIFY2(line.contains("links.open("), where.constData());
                }
            }
        }
        QVERIFY(handlers >= 4);
    }
};

QTEST_MAIN(LinksTests)
#include "links_tests.moc"
