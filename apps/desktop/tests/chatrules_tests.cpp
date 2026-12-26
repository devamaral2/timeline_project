#include <QAbstractItemModelTester>
#include <QImage>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QtTest>

#include "brandart.h"
#include "brandmarks.h"
#include "chatrules.h"
#include "keyedrows.h"

using namespace ChatRules;

// What a message is, and the pieces the model sheet is drawn with, against what the web's own code answers
// (apps/mobile/app/src/test/resources/fixtures). A fixture that is not there is a failure.
class ChatRulesTests : public QObject {
    Q_OBJECT

    static QJsonObject fixture(const QString &name) {
        QFile file(QStringLiteral(CANDEIA_WEB_FIXTURES "/%1.json").arg(name));
        return file.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(file.readAll()).object() : QJsonObject();
    }

private slots:
    void theCommandsOfTheWeb() {
        const QJsonArray cases = fixture("chat-functions").value("parseChatCommand").toArray();
        QVERIFY(!cases.isEmpty());
        for (const QJsonValue &item : cases) {
            const QString text = item.toObject().value("args").toArray().first().toString();
            const QJsonObject expected = item.toObject().value("result").toObject();
            const QString kind = expected.value("kind").toString();
            const Command mine = parseCommand(text);
            QVERIFY2(mine.kind == (kind == "agent" ? QString("model") : kind) && mine.provider == expected.value("provider").toString()
                         && mine.text == expected.value("text").toString(),
                     qPrintable(text));
        }
        QCOMPARE(parseCommand(" /MODEL ").kind, QString("picker"));
        QCOMPARE(parseCommand("/model x").kind, QString());
    }

    void onlyTheLinkOfAVideoAsksForItsTranscription() {
        const QJsonArray cases = fixture("transcription-functions").value("soleYouTubeVideoLink").toArray();
        QVERIFY(!cases.isEmpty());
        for (const QJsonValue &item : cases) {
            const QString text = item.toObject().value("args").toArray().first().toString();
            QVERIFY2(soleYouTubeLink(text) == item.toObject().value("result").toString(), qPrintable(text));
        }
    }

    void theRouteFollowsTheModeTheConversationAndTheProvider() {
        // A new conversation: the assistant, unless the Claude of the subscription answers (ADR 0037).
        QCOMPARE(routeOf(Mode::Follow, {}, "openai"), QString("steps"));
        QCOMPARE(routeOf(Mode::Follow, {}, {}), QString("steps"));
        QCOMPARE(routeOf(Mode::Follow, {}, "claude_code"), QString("model"));
        QCOMPARE(routeOf(Mode::Model, {}, "openai"), QString("model"));
        // An open one stays where it is.
        QCOMPARE(routeOf(Mode::Follow, "steps", "claude_code"), QString("steps"));
        QCOMPARE(routeOf(Mode::Follow, "hermes", "openai"), QString("steps"));
        QCOMPARE(routeOf(Mode::Follow, "model", "openai"), QString("model"));
        QCOMPARE(routeOf(Mode::App, "model", "openai"), QString("steps"));
        QCOMPARE(routeOf(Mode::App, "model", "claude_code"), QString("model"));
        QCOMPARE(routeOf(Mode::Model, "steps", "openai"), QString("model"));
    }

    void theRowsChangeOnlyWhereTheListDid() {
        const auto row = [](const QString &id, int value = 0) { return QVariant(QVariantMap{{"id", id}, {"value", value}}); };
        KeyedRows rows;
        QAbstractItemModelTester tester(&rows, QAbstractItemModelTester::FailureReportingMode::QtTest);
        rows.setRows({row("a"), row("b"), row("c"), row("d")});
        QSignalSpy removed(&rows, &QAbstractItemModel::rowsRemoved), inserted(&rows, &QAbstractItemModel::rowsInserted),
            changed(&rows, &QAbstractItemModel::dataChanged), reset(&rows, &QAbstractItemModel::modelReset);
        rows.setRows({row("a"), row("c", 1), row("d")});
        QCOMPARE(removed.size(), 1);
        QCOMPARE(inserted.size(), 0);
        QCOMPARE(changed.size(), 1);
        rows.setRows({row("a"), row("x"), row("y"), row("d")});
        QCOMPARE(rows.rows(), QVariantList({row("a"), row("x"), row("y"), row("d")}));
        QCOMPARE(rows.find("id", "y"), 2);
        QCOMPARE(rows.find("id", "c"), -1);
        rows.setRows({});
        QCOMPARE(rows.rowCount(), 0);
        QCOMPARE(reset.size(), 0);
    }

    void theLogosAreTheOnesOfTheWeb() {
        const QJsonObject web = fixture("model-picker");
        // Another drawing on the web: run `pnpm --filter @repo/mobile run generate:marks`.
        QCOMPARE(BrandArt::kSource, web.value("marksSource").toString());
        const QJsonArray marks = web.value("marks").toArray();
        QVERIFY(!marks.isEmpty());
        for (const QJsonValue &item : marks) {
            const QString id = item.toObject().value("id").toString();
            QVERIFY2(BrandMarks::company(id) == item.toObject().value("company").toString()
                         && BrandMarks::provider(id) == item.toObject().value("provider").toString(),
                     qPrintable(id));
        }
        for (auto it = BrandArt::kLogos.begin(); it != BrandArt::kLogos.end(); ++it) {
            QVERIFY2(!QImage(":/marks/" + it.key() + ".png").isNull(), qPrintable(it.key()));
            QVERIFY2(!it->dark || !QImage(":/marks/" + it.key() + "-dark.png").isNull(), qPrintable(it.key()));
        }
        QVERIFY(!BrandMarks::agentIcon("conversation").isEmpty());
        QVERIFY(BrandMarks::agentIcon("other").isEmpty());
    }

    void aLogoOfOneColourTakesTheTexts() {
        BrandMarkProvider provider;
        const auto inkOf = [&provider](const QString &id) {
            QSize size;
            const QImage image = provider.requestImage(id, &size, {});
            for (int y = 0; y < image.height(); ++y)
                for (int x = 0; x < image.width(); ++x)
                    if (image.pixelColor(x, y).alpha() == 255)
                        return image.pixelColor(x, y);
            return QColor();
        };
        QVERIFY(BrandArt::kLogos.value("grok").tinted);
        QCOMPARE(inkOf("grok/light/ff0000"), QColor("#ff0000"));
        QVERIFY(!BrandArt::kLogos.value("claude").tinted);
        QVERIFY(inkOf("claude/light/00ff00") != QColor("#00ff00"));
        QVERIFY(inkOf("nobody/dark/0000ff").isValid()); // the generic one
    }
};

QTEST_MAIN(ChatRulesTests)
#include "chatrules_tests.moc"
