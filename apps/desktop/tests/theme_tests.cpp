#include <QDir>
#include <QLocalServer>
#include <QLocalSocket>
#include <QTemporaryDir>
#include <QtTest>

#include "testsupport.h"
#include "theme.h"

using testsupport::fakeHyprctl;
using testsupport::lines;
using testsupport::write;

class ThemeTests : public QObject {
    Q_OBJECT

private slots:
    void themeFallsBack() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        QCOMPARE(theme.accent(), QColor("#FFD60A"));
        QCOMPARE(theme.accentForeground(), QColor("black"));
        QVERIFY(!theme.light());
        QCOMPARE(theme.radius(), 0);
    }

    void themeReadsThePalette() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml", "mode = \"light\"\n"
                                                         "theme_type = \"dark\"\n"
                                                         "accent = \"#112233\"\n"
                                                         "bg = #fafafa # paper\n"
                                                         "foreground = '#202020'\n"
                                                         "color1 = \"#aa0000\"\n"));

        Theme theme(dir.path());
        QCOMPARE(theme.accent(), QColor("#112233"));
        QCOMPARE(theme.accentForeground(), QColor("white"));
        QCOMPARE(theme.background(), QColor("#fafafa"));
        QCOMPARE(theme.foreground(), QColor("#202020"));
        QCOMPARE(theme.colors().value("red").value<QColor>(), QColor("#aa0000"));
        QVERIFY(theme.light());
    }

    void themeAsksHyprlandAgainOnlyWhenItReloads() {
        // The fake Hyprland lives outside the theme directory, whose changes
        // the Theme also follows.
        QTemporaryDir dir, hypr;
        const QString command = fakeHyprctl(hypr.path());
        QVERIFY(write(hypr.filePath("response.json"), "{\"int\":4}"));
        QLocalServer events;
        QVERIFY(events.listen(hypr.filePath("events.sock")));

        // Once on start, and once more when the event socket connects.
        Theme theme(dir.path(), nullptr, command, events.fullServerName());
        QTRY_VERIFY(events.hasPendingConnections());
        QLocalSocket *hyprland = events.nextPendingConnection();
        QTRY_COMPARE(lines(hypr.filePath("calls")), 2);
        QTRY_COMPARE(theme.radius(), 4);

        QVERIFY(write(hypr.filePath("response.json"), "{\"int\":10}"));
        QTest::qWait(300);
        QCOMPARE(lines(hypr.filePath("calls")), 2);
        // Events arrive in pieces; only a whole configreloaded line counts.
        hyprland->write("activewindow>>kitty,~\nconfigrel");
        hyprland->flush();
        QTest::qWait(100);
        QCOMPARE(lines(hypr.filePath("calls")), 2);
        hyprland->write("oaded>>\n");
        QTRY_COMPARE(theme.radius(), 10);
        QCOMPARE(lines(hypr.filePath("calls")), 3);
    }

    void themeReachesHyprlandOnceItListens() {
        QTemporaryDir dir, hypr;
        const QString command = fakeHyprctl(hypr.path());
        QVERIFY(write(hypr.filePath("response.json"), "{\"int\":4}"));
        Theme theme(dir.path(), nullptr, command, hypr.filePath("events.sock"));
        QTRY_COMPARE(theme.radius(), 4);

        QVERIFY(write(hypr.filePath("response.json"), "{\"int\":8}"));
        QLocalServer events;
        QVERIFY(events.listen(hypr.filePath("events.sock")));
        QTRY_VERIFY_WITH_TIMEOUT(events.hasPendingConnections(), 5000);
        QTRY_COMPARE(theme.radius(), 8);
    }


    // Braid tokens are derived from the Omarchy palette: a black background
    // and white foreground make every mix a plain percentage of 255.
    void tokensAreMixedFromThePalette() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml", "background = \"#000000\"\nforeground = \"#ffffff\"\n"
                                                         "accent = \"#00aa88\"\ncolor1 = \"#cc0000\"\n"
                                                         "color3 = \"#ccaa00\"\ncolor4 = \"#0044cc\"\n"));
        Theme theme(dir.path());
        auto gray = [](int v) { return QColor(v, v, v); };
        auto near = [](const QColor &a, const QColor &b) {
            return qAbs(a.red() - b.red()) <= 1 && qAbs(a.green() - b.green()) <= 1 && qAbs(a.blue() - b.blue()) <= 1;
        };
        QCOMPARE(theme.bg(), QColor("#000000"));
        QCOMPARE(theme.fg(), QColor("#ffffff"));
        QVERIFY(near(theme.surface(), gray(10)));     // 4%
        QVERIFY(near(theme.surfaceAlt(), gray(18)));  // 7%
        QVERIFY(near(theme.hover(), gray(26)));       // 10%
        QVERIFY(near(theme.border(), gray(36)));      // 14%
        QVERIFY(near(theme.hairline(), gray(23)));    // 9%
        QVERIFY(near(theme.input(), gray(89)));       // 35%
        QVERIFY(near(theme.muted(), gray(140)));      // fg 45% toward bg, no `muted` in the palette
        QCOMPARE(theme.brand(), QColor("#00aa88"));
        QCOMPARE(theme.brandSoft().rgb(), QColor("#00aa88").rgb());
        QCOMPARE(theme.brandSoft().alpha(), 36);      // ~14%
        QCOMPARE(theme.primary(), QColor("#ffffff"));
        QCOMPARE(theme.primaryFg(), QColor("#000000"));
        QCOMPARE(theme.destructive(), QColor("#cc0000"));
        QCOMPARE(theme.warning(), QColor("#ccaa00"));
        QCOMPARE(theme.routine(), QColor("#0044cc"));
    }

    void paletteMutedWinsOverTheMix() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml", "background = \"#000000\"\nforeground = \"#ffffff\"\n"
                                                         "muted = \"#123456\"\n"));
        Theme theme(dir.path());
        QCOMPARE(theme.muted(), QColor("#123456"));
    }

    void tokensFollowASwitchLive() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml", "background = \"#000000\"\nforeground = \"#ffffff\"\n"));
        Theme theme(dir.path());
        QSignalSpy changed(&theme, &Theme::changed);
        QVERIFY(write(dir.path() + "/theme/colors.toml", "background = \"#ffffff\"\nforeground = \"#000000\"\n"
                                                         "mode = \"light\"\n"));
        QTRY_VERIFY(changed.count() >= 1);
        QCOMPARE(theme.bg(), QColor("#ffffff"));
        QCOMPARE(theme.primaryFg(), QColor("#ffffff"));
        QVERIFY(theme.light());
        QVERIFY(theme.surface().red() < 255);
    }

    void tokensFallBackOutsideOmarchy() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        QVERIFY(theme.bg().isValid());
        QCOMPARE(theme.brand(), QColor("#FFD60A"));
        QVERIFY(theme.surface() != theme.bg());
    }
};

QTEST_MAIN(ThemeTests)
#include "theme_tests.moc"
