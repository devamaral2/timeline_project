#include "appearance.h"

#include <QDBusMessage>
#include <QDBusPendingCallWatcher>
#include <QDBusPendingReply>

namespace {

const QString kService = QStringLiteral("org.freedesktop.portal.Desktop");
const QString kPath = QStringLiteral("/org/freedesktop/portal/desktop");
const QString kInterface = QStringLiteral("org.freedesktop.portal.Settings");
const QString kGroup = QStringLiteral("org.freedesktop.appearance");
const QString kKey = QStringLiteral("color-scheme");

constexpr int kFirstAnswerMs = 400;

} // namespace

Appearance::Appearance(const QDBusConnection &bus, QObject *parent) : QObject(parent), m_bus(bus) {}

Appearance::Scheme Appearance::schemeOf(const QVariant &value) {
    QVariant inner = value;
    while (inner.canConvert<QDBusVariant>() && inner.userType() == qMetaTypeId<QDBusVariant>())
        inner = inner.value<QDBusVariant>().variant();
    switch (inner.toUInt()) {
    case 1:
        return PrefersDark;
    case 2:
        return PrefersLight;
    default:
        return NoPreference;
    }
}

void Appearance::start() {
    if (!m_bus.isConnected())
        return;
    // Qt finds the slot's types by name, and knows this name only after some earlier D-Bus work.
    qRegisterMetaType<QDBusVariant>("QDBusVariant");
    m_bus.connect(kService, kPath, kInterface, "SettingChanged", this,
                  SLOT(settingChanged(QString,QString,QDBusVariant)));

    QDBusMessage read = QDBusMessage::createMethodCall(kService, kPath, kInterface, "Read");
    read << kGroup << kKey;
    const QDBusMessage reply = m_bus.call(read, QDBus::Block, kFirstAnswerMs);
    if (reply.type() == QDBusMessage::ReplyMessage && !reply.arguments().isEmpty()) {
        set(schemeOf(reply.arguments().constFirst()));
        return;
    }
    // Only a late answer is worth asking for again; a desktop without the portal, or without
    // the setting, has said so already.
    if (reply.errorName() != "org.freedesktop.DBus.Error.NoReply"
        && reply.errorName() != "org.freedesktop.DBus.Error.Timeout")
        return;
    auto *late = new QDBusPendingCallWatcher(m_bus.asyncCall(read), this);
    connect(late, &QDBusPendingCallWatcher::finished, this, [this, late] {
        late->deleteLater();
        if (!late->isError() && !late->reply().arguments().isEmpty())
            set(schemeOf(late->reply().arguments().constFirst()));
    });
}

void Appearance::settingChanged(const QString &group, const QString &key, const QDBusVariant &value) {
    if (group == kGroup && key == kKey)
        set(schemeOf(value.variant()));
}

void Appearance::set(Scheme scheme) {
    if (scheme == m_scheme)
        return;
    m_scheme = scheme;
    emit changed();
}
