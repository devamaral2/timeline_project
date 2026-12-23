#include <QJsonArray>
#include <QJsonDocument>
#include <QSettings>
#include <QTemporaryDir>
#include <QtTest>

#include "httpapiclient.h"
#include "markcatalog.h"
#include "testsupport.h"

using testsupport::HttpStub;

namespace {

// A catalog as GET /api/projects/mark-catalog sends it; `glyphs` is its JSON array.
QJsonObject catalog(const char *version, const char *glyphs) {
    return QJsonDocument::fromJson(QByteArray(R"({"version":")") + version
                                   + R"(","grid":16,"strokeWidth":1.4,"categories":[],"colors":[],"glyphs":)" + glyphs
                                   + "}")
        .object();
}

const char *const kTarget = R"([{"id":"target","label":"Alvo","category":"shapes","paths":["M2 8h12","M8 2v12"]}])";
const char *const kTargetAndKite =
    R"([{"id":"target","paths":["M2 8h12","M8 2v12"]},{"id":"kite","paths":["M8 2L14 8Z","m1 1l2 2"]}])";

// A signed-in app: the fake server, a session and the catalog on `settings`.
struct App {
    FakeApiClient api;
    MemorySessionStore store;
    Session session;
    MarkCatalog marks;

    App(QSettings *settings, const QString &url = "https://fake.invalid")
        : api(url), session(&api, &store, settings, url), marks(&api, &session, settings) {}

    bool signIn() {
        store.put({"a", "r", "01USER", "me@x.io", "Me", session.baseUrl()});
        session.restore();
        return QTest::qWaitFor([this] { return session.state() == "signedIn"; }, 5000);
    }
    // Lets every queued call and answer happen.
    static void settle() { QTest::qWait(30); }
    int asked() const { return api.callCount("markCatalog"); }
};

} // namespace

class MarkCatalogTests : public QObject {
    Q_OBJECT

    QTemporaryDir m_dir;
    int m_files = 0;
    QString freshFile() { return m_dir.filePath(QString("marks-%1.ini").arg(++m_files)); }

private slots:
    void theHttpReadIsConditionalOnTheVersionHeld() {
        HttpStub stub;
        stub.setHandler([](const HttpStub::Request &request) {
            if (request.headers.value("if-none-match") == "\"v1\"")
                return HttpStub::Response{304, {}, {{"ETag", "\"v1\""}}};
            return HttpStub::Response{200, QJsonDocument(catalog("v1", kTarget)).toJson(), {{"ETag", "\"v1\""}}};
        });
        HttpApiClient client(stub.url());
        client.setSession({"access", "refresh", "01U", "me@x.io", "Me", stub.url()});

        std::optional<ApiReply<MarkCatalogAnswer>> first, second;
        client.markCatalog({}, [&first](const ApiReply<MarkCatalogAnswer> &reply) { first = reply; });
        QTRY_VERIFY(first.has_value());
        QVERIFY(first->ok());
        QVERIFY(!first->value.notModified);
        QCOMPARE(first->value.catalog.value("version").toString(), QString("v1"));

        client.markCatalog("v1", [&second](const ApiReply<MarkCatalogAnswer> &reply) { second = reply; });
        QTRY_VERIFY(second.has_value());
        QVERIFY(second->ok());
        QVERIFY(second->value.notModified);

        const auto requests = stub.requestsTo("/api/projects/mark-catalog");
        QCOMPARE(requests.size(), 2);
        QVERIFY(!requests[0].headers.contains("if-none-match"));
        QCOMPARE(requests[1].headers.value("authorization"), QByteArray("Bearer access"));
    }

    void drawsTheGlyphsOfTheServersCatalog() {
        QSettings settings(freshFile(), QSettings::IniFormat);
        App app(&settings);
        app.api.setMarkCatalog(catalog("v1", kTarget));
        QVERIFY(app.signIn());
        QTRY_COMPARE(app.marks.pathOf("target"), QString("M2 8h12 M8 2v12"));
        QCOMPARE(app.marks.version(), QString("v1"));
        QCOMPARE(app.marks.grid(), 16.0);
        QCOMPARE(app.marks.strokeWidth(), 1.4);
        app.settle();
        QCOMPARE(app.asked(), 1);
    }

    void withoutACatalogThereIsNoDrawingAndALaterReferenceAsksAgain() {
        QSettings settings(freshFile(), QSettings::IniFormat);
        App app(&settings);
        app.api.failNext("markCatalog", {ApiError::Network, 0, 0, {}});
        app.api.setMarkCatalog(catalog("v1", kTarget));
        QVERIFY(app.signIn());
        app.settle();
        QCOMPARE(app.marks.pathOf("target"), QString());
        QCOMPARE(app.marks.pathOf(""), QString());
        QCOMPARE(app.marks.grid(), 16.0);
        QTRY_COMPARE(app.marks.pathOf("target"), QString("M2 8h12 M8 2v12"));
        QCOMPARE(app.asked(), 2);
    }

    void anUnknownGlyphFetchesTheCatalogAgain() {
        QSettings settings(freshFile(), QSettings::IniFormat);
        App app(&settings);
        app.api.setMarkCatalog(catalog("v1", kTarget));
        QVERIFY(app.signIn());
        QTRY_VERIFY(!app.marks.pathOf("target").isEmpty());

        app.api.setMarkCatalog(catalog("v2", kTargetAndKite));
        QCOMPARE(app.marks.pathOf("kite"), QString());
        QCOMPARE(app.marks.pathOf("kite"), QString());
        // A path that starts relative keeps its meaning after the one before it.
        QTRY_COMPARE(app.marks.pathOf("kite"), QString("M8 2L14 8Z M0 0 m1 1l2 2"));
        QCOMPARE(app.asked(), 2);
    }

    void aGlyphTheServerDoesNotHaveIsAskedOnlyOnce() {
        QSettings settings(freshFile(), QSettings::IniFormat);
        App app(&settings);
        app.api.setMarkCatalog(catalog("v1", kTarget));
        QVERIFY(app.signIn());
        QTRY_VERIFY(!app.marks.pathOf("target").isEmpty());

        for (int i = 0; i < 3; ++i) {
            QCOMPARE(app.marks.pathOf("nowhere"), QString());
            app.settle();
        }
        QCOMPARE(app.asked(), 2);
    }

    void theCopyOnDiskServesWithoutTheNetworkAndIsRevalidated() {
        const QString file = freshFile();
        {
            QSettings settings(file, QSettings::IniFormat);
            App app(&settings);
            app.api.setMarkCatalog(catalog("v1", kTarget));
            QVERIFY(app.signIn());
            QTRY_VERIFY(!app.marks.pathOf("target").isEmpty());
        }
        QSettings settings(file, QSettings::IniFormat);
        {
            App offline(&settings);
            offline.api.failNext("markCatalog", {ApiError::Network, 0, 0, {}}, -1);
            QVERIFY(offline.signIn());
            QCOMPARE(offline.marks.pathOf("target"), QString("M2 8h12 M8 2v12"));
            offline.settle();
            QCOMPARE(offline.marks.pathOf("target"), QString("M2 8h12 M8 2v12"));
        }
        App again(&settings);
        again.api.setMarkCatalog(catalog("v1", kTarget)); // unchanged: a 304
        QVERIFY(again.signIn());
        again.settle();
        QCOMPARE(again.asked(), 1);
        QCOMPARE(again.api.calls().last().args.value("version").toString(), QString("v1"));
        QCOMPARE(again.marks.pathOf("target"), QString("M2 8h12 M8 2v12"));

        // Each server has its own copy.
        App other(&settings, "https://other.invalid");
        other.api.failNext("markCatalog", {ApiError::Network, 0, 0, {}}, -1);
        QVERIFY(other.signIn());
        QCOMPARE(other.marks.pathOf("target"), QString());
    }
};

QTEST_MAIN(MarkCatalogTests)
#include "markcatalog_tests.moc"
