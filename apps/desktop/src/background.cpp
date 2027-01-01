#include "background.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QSaveFile>
#include <QStandardPaths>

namespace {

constexpr char kDecided[] = "background/decided";
constexpr char kTold[] = "background/told";

// An argument of `Exec`, by the Desktop Entry rules: quoted, and escaped twice (as an argument and as a string value).
QString execArgument(QString path) {
    for (const QChar special : {QChar('\\'), QChar('"'), QChar('`'), QChar('$')})
        path.replace(special, QString("\\") + special);
    path.replace('\\', "\\\\");
    path.replace('%', "%%");
    return '"' + path + '"';
}

} // namespace

Background::Background(const Options &options, QSettings *settings, QObject *parent)
    : QObject(parent), m_options(options), m_settings(settings) {}

QString Background::defaultAutostartFile() {
    return QStandardPaths::writableLocation(QStandardPaths::GenericConfigLocation) + "/autostart/candeia.desktop";
}

bool Background::enabled() const {
    if (!m_options.available)
        return false;
    QFile file(m_options.autostartFile);
    if (!file.open(QIODevice::ReadOnly))
        return false;
    // The two ways the desktops have of turning an entry off without removing it.
    for (const QByteArray &line : file.read(64 * 1024).split('\n')) {
        const QByteArray clean = line.simplified().replace(" ", "").toLower();
        if (clean == "hidden=true" || clean == "x-gnome-autostart-enabled=false")
            return false;
    }
    return true;
}

void Background::setEnabled(bool on) {
    if (!m_options.available)
        return;
    m_settings->setValue(kDecided, true);
    if (on)
        write();
    else
        QFile::remove(m_options.autostartFile);
    emit enabledChanged();
}

bool Background::write() {
    if (!QDir().mkpath(QFileInfo(m_options.autostartFile).absolutePath()))
        return false;
    QSaveFile file(m_options.autostartFile);
    if (!file.open(QIODevice::WriteOnly))
        return false;
    file.write("[Desktop Entry]\nType=Application\nName=Candeia\nIcon=candeia\nTerminal=false\nExec="
               + execArgument(m_options.executable).toUtf8() + " --background\n");
    return file.commit();
}

void Background::signedIn() {
    if (m_options.available && m_options.installed && !m_settings->value(kDecided).toBool())
        setEnabled(true);
}

void Background::windowHidden() {
    if (!m_notifier || m_settings->value(kTold).toBool())
        return;
    m_settings->setValue(kTold, true);
    m_notifier(tr("Candeia is still open"),
               tr("It keeps the folders and models of this computer within reach of the web and the phone. Open it again from the menu; Ctrl+Q quits."));
}

void Background::setEnding() {
    if (m_ending)
        return;
    m_ending = true;
    emit endingChanged();
}
