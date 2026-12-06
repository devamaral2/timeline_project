#include <QSet>
#include <QTemporaryDir>
#include <QtTest>

#include "projectglyphs.h"
#include "testsupport.h"
#include "theme.h"

using testsupport::write;

// Expected values come from a reference oklch conversion (CSS Color 4 matrices)
// and from the web's hueForTag, worked out independently of the C++.
class ProjectGlyphsTests : public QObject {
    Q_OBJECT

private slots:
    void hueFollowsTheWebRule_data() {
        QTest::addColumn<QString>("name");
        QTest::addColumn<int>("hue");
        QTest::addColumn<int>("glyph");
        QTest::newRow("Braid") << "Braid" << 92 << 132;
        QTest::newRow("timeline_project") << "timeline_project" << 227 << 66;
        QTest::newRow("Omarchy") << "Omarchy" << 301 << 0;
        QTest::newRow("Casa") << "Casa" << 196 << 66;
    }
    void hueFollowsTheWebRule() {
        QFETCH(QString, name);
        QFETCH(int, hue);
        QFETCH(int, glyph);
        QCOMPARE(ProjectGlyphs::hueForTag(name), hue);
        QCOMPARE(ProjectGlyphs::glyphIndex(name, false), glyph);
    }

    void personalProjectUsesThePulseGlyph() {
        QCOMPARE(ProjectGlyphs::glyphId(ProjectGlyphs::glyphIndex("diario", true)), QString("wave"));
        QCOMPARE(ProjectGlyphs::glyphId(ProjectGlyphs::glyphIndex("Diario", false)), QString("wave"));
    }

    void everyGlyphHasItsOwnPath() {
        QCOMPARE(ProjectGlyphs::glyphCount(), 174);
        QSet<QString> paths;
        for (int i = 0; i < ProjectGlyphs::glyphCount(); ++i) {
            QVERIFY(ProjectGlyphs::glyphPath(i).startsWith('M'));
            paths << ProjectGlyphs::glyphPath(i);
        }
        QCOMPARE(paths.size(), 174);
    }

    void tagColorUsesTheWebLightnessAndChroma_data() {
        QTest::addColumn<QString>("name");
        QTest::addColumn<bool>("light");
        QTest::addColumn<QColor>("color");
        QTest::newRow("Braid dark") << "Braid" << false << QColor(208, 189, 130);
        QTest::newRow("Braid light") << "Braid" << true << QColor(126, 106, 38);
        QTest::newRow("Casa dark") << "Casa" << false << QColor(125, 206, 206);
        QTest::newRow("Omarchy light") << "Omarchy" << true << QColor(117, 95, 152);
    }
    void tagColorUsesTheWebLightnessAndChroma() {
        QFETCH(QString, name);
        QFETCH(bool, light);
        QFETCH(QColor, color);
        const QColor got = ProjectGlyphs::tagColor(name, light);
        QVERIFY2(qAbs(got.red() - color.red()) <= 1 && qAbs(got.green() - color.green()) <= 1
                     && qAbs(got.blue() - color.blue()) <= 1,
                 qPrintable(got.name() + " vs " + color.name()));
    }

    void typeColorUsesTheTypeHue() {
        const QColor neutral("#888888");
        // text hue 187.8, dark; email_summary hue 38, light.
        const QColor note = ProjectGlyphs::typeColor("text", false, neutral);
        QVERIFY(qAbs(note.red() - 110) <= 1 && qAbs(note.green() - 210) <= 1 && qAbs(note.blue() - 201) <= 1);
        const QColor mail = ProjectGlyphs::typeColor("email_summary", true, neutral);
        QVERIFY(qAbs(mail.red() - 156) <= 1 && qAbs(mail.green() - 85) <= 1 && qAbs(mail.blue() - 63) <= 1);
        QCOMPARE(ProjectGlyphs::typeColor("something_new", false, neutral), neutral);
    }

    void themeHandsProjectStyleToQml() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml", "background = \"#101010\"\nforeground = \"#eeeeee\"\n"
                                                         "muted = \"#777777\"\n"));
        Theme theme(dir.path());
        QCOMPARE(theme.projectColor("diario", true), QColor("#777777"));
        const QColor braid = theme.projectColor("Braid", false);
        QVERIFY(qAbs(braid.red() - 208) <= 1);
        QCOMPARE(theme.projectGlyph("Braid", false), ProjectGlyphs::glyphPath(132));
        QCOMPARE(theme.projectGlyph("diario", true), ProjectGlyphs::glyphPath(6));
    }
};

QTEST_MAIN(ProjectGlyphsTests)
#include "projectglyphs_tests.moc"
