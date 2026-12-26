// Theme watching follows Omacut (MIT, David Heinemeier Hansson).
#include "theme.h"

#include "tones.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QFontDatabase>
#include <QGuiApplication>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QStandardPaths>
#include <cmath>

namespace {

// What an Omarchy palette leaves out: Omarchy's own fallbacks.
const QHash<QString, QColor> &fallbackColors() {
    static const QHash<QString, QColor> colors{
        {"accent", QColor("#FFD60A")},  {"background", QColor("#0e0e10")}, {"foreground", QColor("#e6e6e9")},
        {"selection", QColor("#3a3a40")}, {"muted", QColor("#5c5c66")},    {"red", QColor("#f7768e")},
        {"green", QColor("#9ece6a")},   {"yellow", QColor("#e0af68")},     {"orange", QColor("#ff9e64")},
        {"blue", QColor("#7aa2f7")},    {"magenta", QColor("#bb9af7")},    {"cyan", QColor("#7dcfff")},
    };
    return colors;
}

// Older and hand-made themes name some colors differently. Each key takes the
// first of its other names the theme has, in the order omarchy-theme-color
// (Omarchy's full resolver) tries them.
const QList<QStringList> &aliases() {
    static const QList<QStringList> aliases{
        {"background", "bg", "color0"}, {"foreground", "fg", "color7"}, {"red", "color1"},
        {"green", "color2"}, {"yellow", "color3"}, {"blue", "color4"}, {"magenta", "color5", "purple"},
        {"cyan", "color6"}, {"muted", "color8", "dark_foreground"},
        {"selection", "selection_background", "color8", "background"}, {"orange", "yellow"},
    };
    return aliases;
}

double luminance(const QColor &c) {
    auto linear = [](double v) { return v <= .04045 ? v / 12.92 : std::pow((v + .055) / 1.055, 2.4); };
    return .2126 * linear(c.redF()) + .7152 * linear(c.greenF()) + .0722 * linear(c.blueF());
}

} // namespace

Theme::Theme(const QString &directory, QObject *parent, const QString &hyprctl, const QString &hyprlandEvents,
             const QString &userShell)
    : QObject(parent),
      m_directory(directory.isEmpty() ? QDir::homePath() + "/.local/state/omarchy/current" : directory),
      m_userShell(!userShell.isEmpty()                              ? userShell
                  : !directory.isEmpty()                            ? directory + "/shell.toml"
                  : !qEnvironmentVariableIsEmpty("CANDEIA_SHELL_TOML") ? qEnvironmentVariable("CANDEIA_SHELL_TOML")
                                                                    : QDir::homePath() + "/.config/omarchy/shell.toml") {
    m_debounce.setSingleShot(true);
    m_debounce.setInterval(80);
    connect(&m_watcher, &QFileSystemWatcher::directoryChanged, this, [this] { m_debounce.start(); });
    connect(&m_watcher, &QFileSystemWatcher::fileChanged, this, [this] { m_debounce.start(); });
    connect(&m_debounce, &QTimer::timeout, this, &Theme::reload);

    // Corners follow Hyprland's effective rounding, which themes and personal
    // overrides can both set, so ask hyprctl rather than reading its config.
    // On Omarchy without an answer the corners stay sharp, like its default.
    const bool hyprland = directory.isEmpty() && !qEnvironmentVariableIsEmpty("HYPRLAND_INSTANCE_SIGNATURE");
    m_hyprctl = !hyprctl.isEmpty() ? hyprctl : hyprland ? QStandardPaths::findExecutable("hyprctl") : QString();
    m_roundingTimeout.setSingleShot(true);
    m_roundingTimeout.setInterval(500);
    connect(&m_roundingTimeout, &QTimer::timeout, &m_roundingProcess, &QProcess::kill);
    connect(&m_roundingProcess, &QProcess::errorOccurred, this, [this] { m_roundingTimeout.stop(); });
    connect(&m_roundingProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        m_roundingTimeout.stop();
        const auto value = QJsonDocument::fromJson(m_roundingProcess.readAllStandardOutput()).object().value("int");
        if (code == 0 && status == QProcess::NormalExit && value.isDouble() && value.toInt(-1) >= 0
            && value.toInt() != m_radius) {
            m_radius = value.toInt();
            emit changed();
        }
        if (m_roundingAgain) {
            m_roundingAgain = false;
            refreshRounding();
        }
    });

    // Hyprland announces a reload on its event socket once the new values are
    // in effect (a theme switch, the user's own config), so ask again then
    // rather than polling.
    const QString events = !hyprlandEvents.isEmpty() ? hyprlandEvents
                         : hyprland ? qEnvironmentVariable("XDG_RUNTIME_DIR") + "/hypr/"
                                          + qEnvironmentVariable("HYPRLAND_INSTANCE_SIGNATURE") + "/.socket2.sock"
                                    : QString();
    connect(&m_events, &QLocalSocket::readyRead, this, [this] {
        while (m_events.canReadLine())
            if (m_events.readLine().startsWith("configreloaded>>"))
                refreshRounding();
    });
    // Asked again on every connection, since a reload may have come between.
    connect(&m_events, &QLocalSocket::connected, this, [this] {
        m_reconnect.setInterval(1000);
        refreshRounding();
    });
    // A socket that can't be reached or drops is tried again, less often each time.
    m_reconnect.setSingleShot(true);
    m_reconnect.setInterval(1000);
    connect(&m_events, &QLocalSocket::disconnected, &m_reconnect, qOverload<>(&QTimer::start));
    connect(&m_events, &QLocalSocket::errorOccurred, &m_reconnect, qOverload<>(&QTimer::start));
    connect(&m_reconnect, &QTimer::timeout, this, [this, events] {
        m_reconnect.setInterval(std::min(m_reconnect.interval() * 2, 60000));
        m_events.abort();
        m_events.connectToServer(events, QIODevice::ReadOnly);
    });
    if (!events.isEmpty())
        m_events.connectToServer(events, QIODevice::ReadOnly);
    refreshRounding();
    reload();
}

Theme::~Theme() {
    // Nothing reconnects or asks again while the members go.
    m_events.disconnect();
    m_roundingProcess.disconnect();
    if (m_roundingProcess.state() != QProcess::NotRunning) {
        m_roundingProcess.kill();
        m_roundingProcess.waitForFinished(1000);
    }
}

void Theme::refreshRounding() {
    if (m_hyprctl.isEmpty())
        return;
    // A query still running may have read the value from before the reload.
    if (m_roundingProcess.state() != QProcess::NotRunning) {
        m_roundingAgain = true;
        return;
    }
    m_roundingProcess.start(m_hyprctl, {"-j", "getoption", "decoration:rounding"});
    m_roundingTimeout.start();
}

// Every `key = "#rrggbb"` in a colors.toml, quoted or bare, with or without a
// trailing comment, and whether the theme is light: its `mode`, a light.mode
// file beside it, or failing both a light background, as Omarchy decides it.
Theme::Palette Theme::readThemeColors(const QString &path) {
    Palette palette;
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return palette;
    static const QRegularExpression entry(R"re(^\s*([a-z0-9_]+)\s*=\s*(["']?)(#[0-9a-fA-F]{6}|light|dark)\2\s*(#.*)?$)re");
    QHash<QString, QString> modes;
    while (!file.atEnd()) {
        const auto match = entry.match(QString::fromUtf8(file.readLine()).trimmed());
        if (!match.hasMatch())
            continue;
        const QString key = match.captured(1), value = match.captured(3);
        if (value.startsWith('#'))
            palette.colors.insert(key, QColor(value));
        else
            modes.insert(key, value);
    }
    for (const QStringList &names : aliases())
        for (const QString &name : names.mid(1))
            if (!palette.colors.contains(names.first()) && palette.colors.contains(name))
                palette.colors.insert(names.first(), palette.colors.value(name));

    QString mode = modes.value("mode", modes.value("theme_type"));
    if (mode.isEmpty() && QFileInfo::exists(QFileInfo(path).absolutePath() + "/light.mode"))
        mode = "light";
    if (mode.isEmpty() && palette.colors.contains("background")) {
        const QColor background = palette.colors.value("background");
        mode = background.red() + background.green() + background.blue() > 382 ? "light" : "dark";
    }
    palette.light = mode == "light";
    return palette;
}

// The `base-size` key of the `[font]` table, a number with an optional
// trailing comment. Other tables may use the same key for something else.
int Theme::readBaseSize(const QString &path) {
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return 0;
    static const QRegularExpression table(R"re(^\s*\[\s*([^\]]*?)\s*\]\s*(#.*)?$)re");
    static const QRegularExpression entry(R"re(^\s*base-size\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*(#.*)?$)re");
    bool inFont = false;
    while (!file.atEnd()) {
        const QString line = QString::fromUtf8(file.readLine()).trimmed();
        if (const auto header = table.match(line); header.hasMatch()) {
            inFont = header.captured(1) == "font";
            continue;
        }
        if (!inFont)
            continue;
        if (const auto match = entry.match(line); match.hasMatch())
            return qRound(match.captured(1).toDouble());
    }
    return 0;
}

const BraidTokens::Palette &Theme::own() const {
    return m_scheme == Light ? BraidTokens::kLight : m_scheme == Dark ? BraidTokens::kDark : BraidTokens::kBlack;
}

void Theme::setScheme(Scheme scheme) {
    if (scheme == m_scheme)
        return;
    m_scheme = scheme;
    if (!designSystem())
        return;
    m_light = scheme == Light;
    emit changed();
}

void Theme::loadFonts() {
    for (const QString &file : QDir(":/fonts").entryList({"*.ttf"}))
        QFontDatabase::addApplicationFont(":/fonts/" + file);
}

// The palette's own names (Omarchy's) for the design system's tokens.
static QHash<QString, QColor> named(const BraidTokens::Palette &tokens) {
    return {
        {"accent", QColor(tokens.brand)},     {"background", QColor(tokens.background)},
        {"foreground", QColor(tokens.foreground)}, {"selection", QColor(tokens.accent)},
        {"muted", QColor(tokens.mutedForeground)}, {"red", QColor(tokens.destructive)},
        {"green", QColor(tokens.training)},   {"yellow", QColor(tokens.warning)},
        {"orange", QColor(tokens.meal)},      {"blue", QColor(tokens.routine)},
        {"magenta", QColor(tokens.sleep)},    {"cyan", QColor(tokens.brandAccent)},
    };
}

QColor Theme::color(const QString &key) const {
    if (designSystem())
        return named(own()).value(key, QColor(own().foreground));
    if (const auto it = m_colors.constFind(key); it != m_colors.constEnd())
        return *it;
    return fallbackColors().value(key, fallbackColors().value("foreground"));
}

QColor Theme::mixed(double amount) const {
    const QColor from = background(), to = foreground();
    auto channel = [amount](int a, int b) { return qRound(a + (b - a) * amount); };
    return QColor(channel(from.red(), to.red()), channel(from.green(), to.green()), channel(from.blue(), to.blue()));
}

// A palette's own `muted` when it has one, else the foreground faded toward
// the background.
QColor Theme::muted() const {
    if (designSystem())
        return own().mutedForeground;
    if (m_colors.contains("muted"))
        return m_colors.value("muted");
    const QColor from = foreground(), to = background();
    auto channel = [](int a, int b) { return qRound(a + (b - a) * 0.45); };
    return QColor(channel(from.red(), to.red()), channel(from.green(), to.green()), channel(from.blue(), to.blue()));
}

QColor Theme::brandSoft() const {
    if (designSystem())
        return own().brandSoft;
    QColor soft = accent();
    soft.setAlpha(36);
    return soft;
}

QColor Theme::strandBack() const {
    if (designSystem())
        return own().strandNevoa;
    QColor back = muted();
    back.setAlphaF(0.55);
    return back;
}

// The veil of the design system (`--scrim` of the web): ink at 30% on the light theme.
QColor Theme::scrim() const {
    if (!designSystem())
        return QColor(0, 0, 0, 140);
    if (m_scheme == Light) {
        QColor ink(own().foreground);
        ink.setAlphaF(0.3);
        return ink;
    }
    return QColor(0, 0, 0, m_scheme == Dark ? 128 : 179);
}

QVariantMap Theme::corners() const {
    using namespace BraidTokens;
    static const QMap<int, int> scale{{3, kRadiusXs}, {4, kRadiusSm}, {5, kRadiusSm},  {6, kRadiusMd},
                                      {8, kRadiusLg}, {10, kRadiusLg}, {14, kRadiusXl}};
    QVariantMap corners;
    for (auto it = scale.begin(); it != scale.end(); ++it)
        corners.insert(QString::number(it.key()), designSystem() ? it.value() : qMin(it.key(), m_radius));
    return corners;
}

QString Theme::mono() const {
    return designSystem() ? QStringLiteral("JetBrains Mono") : QStringLiteral("monospace");
}

QString Theme::sans() const {
    return designSystem() ? QStringLiteral("Figtree") : QGuiApplication::font().family();
}

QString Theme::display() const {
    return designSystem() ? QStringLiteral("Newsreader") : QGuiApplication::font().family();
}

QColor Theme::projectColor(int hue) const {
    return hue < 0 ? muted() : Tones::tagColor(hue, m_light);
}

QColor Theme::typeColor(const QString &type) const {
    return Tones::typeColor(type, m_light, muted());
}

QVariantMap Theme::colors() const {
    QVariantMap colors;
    const QHash<QString, QColor> base = designSystem() ? named(own()) : fallbackColors();
    for (auto it = base.begin(); it != base.end(); ++it)
        colors.insert(it.key(), it.value());
    for (auto it = m_colors.begin(); it != m_colors.end(); ++it)
        colors.insert(it.key(), it.value());
    return colors;
}

// Black or white, whichever reads on the accent (WCAG relative luminance).
QColor Theme::accentForeground() const {
    return luminance(accent()) > .179 ? QColor("black") : QColor("white");
}

void Theme::reload() {
    const auto paths = m_watcher.files() + m_watcher.directories();
    if (!paths.isEmpty())
        m_watcher.removePaths(paths);

    // A theme switch replaces symlinks and files, so watch the parents too and
    // re-arm after every change. Watching the nearest existing ancestor means
    // installing Omarchy later works without restarting the app.
    QString ancestor = m_directory;
    while (!QFileInfo::exists(ancestor) && ancestor != "/")
        ancestor = QFileInfo(ancestor).absolutePath();
    // The user's shell.toml is watched the same way: its folder (or the nearest
    // one that exists) sees it replaced or created, and the file itself sees
    // an edit in place.
    QString userAncestor = QFileInfo(m_userShell).absolutePath();
    while (!QFileInfo::exists(userAncestor) && userAncestor != "/")
        userAncestor = QFileInfo(userAncestor).absolutePath();
    QStringList candidates{ancestor, QFileInfo(ancestor).absolutePath(), m_directory,
                           m_directory + "/theme", m_directory + "/theme/colors.toml",
                           m_directory + "/theme/shell.toml", userAncestor, m_userShell};
    candidates.removeDuplicates();
    for (const auto &path : candidates)
        if (QFileInfo::exists(path))
            m_watcher.addPath(path);

    // The user's `base-size` wins over the theme's, which wins over 12.
    int baseSize = readBaseSize(m_userShell);
    if (baseSize <= 0)
        baseSize = readBaseSize(m_directory + "/theme/shell.toml");
    if (baseSize <= 0)
        baseSize = 12;
    if (baseSize != m_baseSize) {
        m_baseSize = baseSize;
        emit textSizeChanged();
    }

    const Palette palette = readThemeColors(m_directory + "/theme/colors.toml");
    const bool light = palette.colors.isEmpty() ? m_scheme == Light : palette.light;
    if (palette.colors != m_colors || light != m_light) {
        m_colors = palette.colors;
        m_light = light;
        emit changed();
    }
}
