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

    static bool omarchyPalette(const QTemporaryDir &dir) {
        return QDir(dir.path()).mkpath("theme")
            && write(dir.path() + "/theme/colors.toml", "background = \"#000000\"\nforeground = \"#ffffff\"\n");
    }

private slots:
    void themeFallsBack() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        // Névoa, the design system's light theme, as the web opens without a preference.
        QVERIFY(theme.designSystem());
        QVERIFY(theme.light());
        QCOMPARE(theme.bg(), QColor("#f1f5f6"));
        QCOMPARE(theme.accent(), QColor("#2e8a7a"));
        QCOMPARE(theme.corners().value("4").toInt(), 8);
        QCOMPARE(theme.corners().value("14").toInt(), 18);
        QCOMPARE(theme.sans(), QString("Figtree"));
        QCOMPARE(theme.display(), QString("Newsreader"));
        QCOMPARE(theme.mono(), QString("JetBrains Mono"));
    }

    void theDesktopsDarkSettingPicksNoite() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        QSignalSpy changed(&theme, &Theme::changed);
        theme.setScheme(Theme::Dark);
        QCOMPARE(changed.count(), 1);
        QVERIFY(!theme.light());
        QCOMPARE(theme.bg(), QColor("#171720"));
        QCOMPARE(theme.fg(), QColor("#ece8df"));
        QCOMPARE(theme.surface(), QColor("#1d1e2a"));
        QCOMPARE(theme.brand(), QColor("#00b5ab"));
        theme.setScheme(Theme::Black);
        QCOMPARE(theme.bg(), QColor("#000000"));
        theme.setScheme(Theme::Light);
        QVERIFY(theme.light());
    }

    void anOmarchyPaletteWinsOverTheDesignSystem() {
        QTemporaryDir dir;
        QVERIFY(omarchyPalette(dir));
        Theme theme(dir.path());
        QSignalSpy changed(&theme, &Theme::changed);
        theme.setScheme(Theme::Dark);
        QCOMPARE(changed.count(), 0);
        QVERIFY(!theme.designSystem());
        QCOMPARE(theme.bg(), QColor("#000000"));
        QCOMPARE(theme.brand(), QColor("#FFD60A")); // Omarchy's own fallback
        QCOMPARE(theme.radius(), 0);
        QCOMPARE(theme.corners().value("4").toInt(), 0);
        QCOMPARE(theme.mono(), QString("monospace"));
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
        QVERIFY(omarchyPalette(dir));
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
        QVERIFY(omarchyPalette(dir));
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
        QCOMPARE(theme.brand(), QColor("#2e8a7a"));
        QVERIFY(theme.surface() != theme.bg());
    }

    // Text follows the desktop's size: the user's shell.toml `[font] base-size`
    // wins, then the theme's own shell.toml, then 12.
    void textSizeFallsBackToTwelve() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        QCOMPARE(theme.baseSize(), 12);
        QCOMPARE(theme.textScale(), 1.0);
        QCOMPARE(theme.textBody(), 12);
        QCOMPARE(theme.textLabel(), 13);
        QCOMPARE(theme.textMicro(), 9);
        QCOMPARE(theme.textHero(), 26);
    }

    void textSizeReadsTheUsersShellToml() {
        QTemporaryDir dir;
        QVERIFY(write(dir.filePath("user.toml"), "[bar]\nsize = 30\n\n[font]\n# the rem root\nbase-size = 16 # px\n"
                                                 "[other]\nbase-size = 99\n"));
        Theme theme(dir.path(), nullptr, {}, {}, dir.filePath("user.toml"));
        QCOMPARE(theme.baseSize(), 16);
        QCOMPARE(theme.textScale(), 16.0 / 12.0);
        QCOMPARE(theme.textBody(), 16);
        QCOMPARE(theme.textLabel(), 17); // 13 * 4/3 = 17.33
        QCOMPARE(theme.textSmall(), 15); // 11 * 4/3 = 14.67
        QCOMPARE(theme.textTitle(), 19); // 14 * 4/3 = 18.67
        QCOMPARE(theme.textHero(), 35);  // 26 * 4/3 = 34.67
    }

    void textSizeFallsBackToTheThemesShellToml() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/shell.toml", "[font]\nbase-size = 14\n"));
        {
            // The user's file has no base-size, so the theme's applies.
            QVERIFY(write(dir.filePath("user.toml"), "[bar]\nsize = 30\n"));
            Theme theme(dir.path(), nullptr, {}, {}, dir.filePath("user.toml"));
            QCOMPARE(theme.baseSize(), 14);
        }
        // And the user's wins over the theme's.
        QVERIFY(write(dir.filePath("user.toml"), "[font]\nbase-size = 18\n"));
        Theme theme(dir.path(), nullptr, {}, {}, dir.filePath("user.toml"));
        QCOMPARE(theme.baseSize(), 18);
    }

    void textSizeIgnoresNonsense() {
        QTemporaryDir dir;
        QVERIFY(write(dir.filePath("user.toml"), "[font]\nbase-size = \"big\"\n"));
        Theme theme(dir.path(), nullptr, {}, {}, dir.filePath("user.toml"));
        QCOMPARE(theme.baseSize(), 12);
        QVERIFY(write(dir.filePath("user.toml"), "[font]\nbase-size = 0\n"));
        Theme floored(dir.path(), nullptr, {}, {}, dir.filePath("user.toml"));
        QCOMPARE(floored.baseSize(), 12);
    }

    void textSizeFollowsTheFileLiveAcrossAnAtomicReplace() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("config"));
        const QString user = dir.filePath("config/shell.toml");
        QVERIFY(write(user, "[font]\nbase-size = 12\n"));
        Theme theme(dir.path(), nullptr, {}, {}, user);
        QSignalSpy resized(&theme, &Theme::textSizeChanged);
        QCOMPARE(theme.baseSize(), 12);

        // `omarchy display text size` may rewrite the file in place...
        QVERIFY(write(user, "[font]\nbase-size = 15\n"));
        QTRY_COMPARE(theme.baseSize(), 15);
        QCOMPARE(resized.count(), 1);

        // ...and an editor replaces it atomically: a new inode under the same
        // name, after which the old watch is gone and must be re-added.
        for (int size : {18, 20}) {
            QVERIFY(write(user + ".tmp", QByteArray("[font]\nbase-size = ") + QByteArray::number(size) + "\n"));
            QVERIFY(QFile::remove(user));
            QVERIFY(QFile::rename(user + ".tmp", user));
            QTRY_COMPARE(theme.baseSize(), size);
        }
        // The file created from nothing is followed too.
        QVERIFY(QFile::remove(user));
        QTRY_COMPARE(theme.baseSize(), 12);
        QVERIFY(write(user, "[font]\nbase-size = 16\n"));
        QTRY_COMPARE(theme.baseSize(), 16);
        QCOMPARE(theme.textBody(), 16);
    }

    void textSizeFollowsTheThemesShellTomlWhenTheThemeSwitches() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        Theme theme(dir.path(), nullptr, {}, {}, dir.filePath("user.toml"));
        QCOMPARE(theme.baseSize(), 12);
        QVERIFY(write(dir.path() + "/theme/shell.toml", "[font]\nbase-size = 13\n"));
        QTRY_COMPARE(theme.baseSize(), 13);
    }
};

QTEST_MAIN(ThemeTests)
#include "theme_tests.moc"
