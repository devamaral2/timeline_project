#include <QBuffer>
#include <QImage>
#include <QQmlComponent>
#include <QQuickItem>
#include <QQuickWindow>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;
using testsupport::HttpStub;

namespace {

// A text of an agent with an image on a server of its choosing: the stub, on this machine, sees any
// request made for it.
QString remoteImage(const HttpStub &server) {
    return "![x](" + server.url() + "/pixel.png?leak=1)";
}

// Time for the engine's image reader thread to reach the stub.
constexpr int kSettleMs = 500;

} // namespace

// Nothing in the window reaches the network by itself: the QML engine has no network at all, whatever
// screen shows the text. What the app fetches on purpose goes through its own C++ clients.
class NetworkTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void anAnswerWithARemoteImageAsksTheNetworkForNothing() {
        HttpStub server;
        Harness h;
        RequestDto request;
        request.id = "01CHAT";
        request.kind = "chat";
        request.route = "steps";
        request.status = "completed";
        request.title = "Pixel";
        request.project = {"01PROJ", "diario", true};
        Turn turn;
        turn.id = "turn-1";
        turn.route = "steps";
        turn.status = "completed";
        turn.text = "oi";
        turn.message = "Pronto. " + remoteImage(server);
        request.turns << turn;
        h.api.setRequests({request});
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.openConversation("01CHAT", "Pixel");
        QTRY_VERIFY(h.shown("turnMessage"));
        QTest::qWait(kSettleMs);
        QCOMPARE(server.requests().size(), 0);
    }

    void anArtifactWithARemoteImageAsksTheNetworkForNothing() {
        HttpStub server;
        Harness h;
        Artifact artifact;
        artifact.id = "01ART";
        artifact.name = "Notas";
        artifact.type = "text";
        artifact.body = "# Notas\n\n" + remoteImage(server) + "\n\n<img src=\"" + server.url() + "/html.png\">";
        artifact.projectName = "diario";
        artifact.personal = true;
        h.api.setArtifacts({artifact});
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.openArtifact("01ART");
        QTRY_VERIFY(h.shown("artifactBody"));
        QTRY_VERIFY(!h.find("artifactBody")->property("text").toString().isEmpty());
        QTest::qWait(kSettleMs);
        QCOMPARE(server.requests().size(), 0);
    }

    // Any other screen, also one that does not exist yet, and a text with no textFormat (Qt then reads
    // what looks like HTML as HTML).
    void noItemOfTheWindowAsksTheNetworkForAnything_data() {
        QTest::addColumn<QString>("qml");
        QTest::newRow("markdown") << QStringLiteral("Text { textFormat: Text.MarkdownText; text: '![x](%1/a.png)' }");
        QTest::newRow("rich") << QStringLiteral("Text { textFormat: Text.RichText; text: '<img src=\"%1/b.png\">' }");
        QTest::newRow("label, no textFormat") << QStringLiteral("Label { text: '<b>x</b><img src=\"%1/c.png\">' }");
        QTest::newRow("styled") << QStringLiteral("Text { textFormat: Text.StyledText; text: '<img src=\"%1/d.png\">' }");
        QTest::newRow("image") << QStringLiteral("Image { source: '%1/e.png' }");
        QTest::newRow("request") << QStringLiteral(
            "Item { Component.onCompleted: { const x = new XMLHttpRequest(); x.open('GET', '%1/f'); x.send(); } }");
    }

    void noItemOfTheWindowAsksTheNetworkForAnything() {
        QFETCH(QString, qml);
        HttpStub server;
        Harness h;
        QVERIFY(h.load());
        QQmlComponent component(qmlEngine(h.window()));
        component.setData(("import QtQuick\nimport QtQuick.Controls\n" + qml.arg(server.url())).toUtf8(),
                          QUrl("qrc:/probe.qml"));
        std::unique_ptr<QObject> made(component.create());
        auto *item = qobject_cast<QQuickItem *>(made.get());
        QVERIFY2(item, qPrintable(component.errorString()));
        item->setParentItem(h.window()->contentItem());
        QTest::qWait(kSettleMs);
        QCOMPARE(server.requests().size(), 0);
    }

    // What the app shows on purpose keeps loading: the thumbnails of the composer are data: URLs and
    // the icon is compiled in.
    void whatIsInsideTheAppStillLoads_data() {
        QImage pixel(2, 2, QImage::Format_ARGB32);
        pixel.fill(Qt::red);
        QByteArray png;
        QBuffer buffer(&png);
        buffer.open(QIODevice::WriteOnly);
        pixel.save(&buffer, "PNG");
        QTest::addColumn<QString>("source");
        QTest::newRow("data") << QString("data:image/png;base64," + png.toBase64());
        QTest::newRow("resource") << QString("qrc:/candeia.svg");
    }

    void whatIsInsideTheAppStillLoads() {
        QFETCH(QString, source);
        Harness h;
        QVERIFY(h.load());
        QQmlComponent component(qmlEngine(h.window()));
        component.setData(("import QtQuick\nImage { source: '" + source + "' }").toUtf8(), QUrl("qrc:/probe.qml"));
        std::unique_ptr<QObject> made(component.create());
        QVERIFY2(made, qPrintable(component.errorString()));
        QTRY_COMPARE(made->property("status").toInt(), 1); // Image.Ready
    }
};

QTEST_MAIN(NetworkTests)
#include "network_tests.moc"
