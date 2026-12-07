#include <QJsonDocument>
#include <QTemporaryDir>
#include <QtTest>

#include "domain.h"
#include "testsupport.h"
#include "theme.h"
#include "tones.h"

using testsupport::write;

static QJsonObject json(const char *text) {
    return QJsonDocument::fromJson(text).object();
}

// The project's mark is the server's (ADR 0034): the app reads it from every
// project reference and draws it, it never works it out of the name. Expected
// colours come from a reference oklch conversion (CSS Color 4 matrices), worked
// out independently of the C++.
class ProjectMarkTests : public QObject {
    Q_OBJECT

private slots:
    void everyReferenceCarriesTheMarkInUse() {
        const char *chosen = R"({"id":"01P","name":"Braid","personal":false,"glyph":"target","glyphChosen":true,"hue":92,"color":"yellow"})";
        const Project project = Project::fromJson(json(chosen));
        QCOMPARE(project.glyph, QString("target"));
        QCOMPARE(project.hue, 92);
        QCOMPARE(project.toVariant().value("glyph").toString(), QString("target"));
        QCOMPARE(project.toVariant().value("hue").toInt(), 92);

        const QByteArray wrapped = QByteArray(R"({"id":"01X","project":)") + chosen + "}";
        const TaskItem task = TaskItem::fromJson(json(wrapped.constData()));
        QCOMPARE(task.projectGlyph, QString("target"));
        QCOMPARE(task.projectHue, 92);
        const Artifact artifact = Artifact::fromJson(json(wrapped.constData()));
        QCOMPARE(artifact.projectGlyph, QString("target"));
        QCOMPARE(artifact.projectHue, 92);
    }

    void aHueOfNullIsNeutralAndZeroIsNot() {
        QCOMPARE(Project::fromJson(json(R"({"name":"diario","glyph":"wave","hue":null})")).hue, -1);
        QCOMPARE(Project::fromJson(json(R"({"name":"casa","glyph":"wave","hue":0})")).hue, 0);
        // A reference without a mark has none: nothing is worked out of its name.
        const Project bare = Project::fromJson(json(R"({"id":"01P","name":"Braid","personal":false})"));
        QCOMPARE(bare.glyph, QString());
        QCOMPARE(bare.hue, -1);
    }

    void theToneOfAHueIsTheThemes_data() {
        QTest::addColumn<int>("hue");
        QTest::addColumn<bool>("light");
        QTest::addColumn<QColor>("color");
        QTest::newRow("92 dark") << 92 << false << QColor(208, 189, 130);
        QTest::newRow("92 light") << 92 << true << QColor(126, 106, 38);
        QTest::newRow("196 dark") << 196 << false << QColor(125, 206, 206);
        QTest::newRow("301 light") << 301 << true << QColor(117, 95, 152);
    }
    void theToneOfAHueIsTheThemes() {
        QFETCH(int, hue);
        QFETCH(bool, light);
        QFETCH(QColor, color);
        const QColor got = Tones::tagColor(hue, light);
        QVERIFY2(qAbs(got.red() - color.red()) <= 1 && qAbs(got.green() - color.green()) <= 1
                     && qAbs(got.blue() - color.blue()) <= 1,
                 qPrintable(got.name() + " vs " + color.name()));
    }

    void typeColorUsesTheTypeHue() {
        const QColor neutral("#888888");
        // text hue 187.8, dark; email_summary hue 38, light.
        const QColor note = Tones::typeColor("text", false, neutral);
        QVERIFY(qAbs(note.red() - 110) <= 1 && qAbs(note.green() - 210) <= 1 && qAbs(note.blue() - 201) <= 1);
        const QColor mail = Tones::typeColor("email_summary", true, neutral);
        QVERIFY(qAbs(mail.red() - 156) <= 1 && qAbs(mail.green() - 85) <= 1 && qAbs(mail.blue() - 63) <= 1);
        QCOMPARE(Tones::typeColor("something_new", false, neutral), neutral);
    }

    void themeHandsTheProjectColourToQml() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml", "background = \"#101010\"\nforeground = \"#eeeeee\"\n"
                                                         "muted = \"#777777\"\n"));
        Theme theme(dir.path());
        QCOMPARE(theme.projectColor(-1), QColor("#777777"));
        QVERIFY(qAbs(theme.projectColor(92).red() - 208) <= 1);
    }
};

QTEST_MAIN(ProjectMarkTests)
#include "projectmark_tests.moc"
