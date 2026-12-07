#include "markcatalog.h"

#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTimer>
#include <QUrl>

namespace {

// A glyph's paths as one. A path that starts with a relative move is relative to
// the origin on its own, so it keeps starting there after the one before it.
QString joined(const QJsonArray &paths) {
    QStringList parts;
    for (const QJsonValue &value : paths) {
        const QString path = value.toString().trimmed();
        if (!path.isEmpty())
            parts << (path.startsWith('m') ? "M0 0 " + path : path);
    }
    return parts.join(' ');
}

} // namespace

MarkCatalog::MarkCatalog(ApiClient *api, Session *session, QSettings *cache, QObject *parent)
    : QObject(parent), m_api(api), m_session(session), m_cache(cache) {
    connect(session, &Session::stateChanged, this, &MarkCatalog::follow);
    follow();
}

QString MarkCatalog::pathOf(const QString &glyph) {
    if (glyph.isEmpty())
        return {};
    if (const auto it = m_paths.constFind(glyph); it != m_paths.constEnd())
        return *it;
    if (m_signedIn && !m_asked.contains(glyph)) {
        m_wanted.insert(glyph);
        fetchSoon();
    }
    return {};
}

QString MarkCatalog::cacheKey() const {
    return "markCatalog/" + QString::fromLatin1(QUrl::toPercentEncoding(m_session->baseUrl()));
}

void MarkCatalog::follow() {
    const bool signedIn = m_session->state() == "signedIn";
    if (signedIn == m_signedIn)
        return;
    m_signedIn = signedIn;
    ++m_generation; // an answer still on its way is for the session that ended
    m_inFlight = false;
    m_wanted.clear();
    m_asked.clear();
    if (!signedIn)
        return;
    clear(); // the server can be another one than before
    apply(QJsonDocument::fromJson(m_cache->value(cacheKey()).toByteArray()).object());
    fetchSoon();
}

// From the event loop: a binding asks for many glyphs at once, and one request
// answers them all.
void MarkCatalog::fetchSoon() {
    if (m_scheduled || m_inFlight)
        return;
    m_scheduled = true;
    QTimer::singleShot(0, this, &MarkCatalog::fetch);
}

void MarkCatalog::fetch() {
    m_scheduled = false;
    if (!m_signedIn || m_inFlight)
        return;
    m_inFlight = true;
    m_asked.unite(m_wanted);
    m_wanted.clear();
    m_api->markCatalog(m_version, [this, generation = m_generation](const ApiReply<MarkCatalogAnswer> &reply) {
        if (generation != m_generation)
            return;
        m_inFlight = false;
        if (!reply.ok()) {
            // What is held stays; the next reference to an unknown glyph tries again.
            m_wanted.clear();
            m_asked.clear();
            return;
        }
        if (!reply.value.notModified && apply(reply.value.catalog))
            m_cache->setValue(cacheKey(), QJsonDocument(reply.value.catalog).toJson(QJsonDocument::Compact));
        // Glyphs first seen while this was on its way, still unknown.
        m_wanted.removeIf([this](const QString &glyph) { return m_paths.contains(glyph); });
        if (!m_wanted.isEmpty())
            fetchSoon();
    });
}

bool MarkCatalog::apply(const QJsonObject &catalog) {
    const QString version = catalog.value("version").toString();
    QHash<QString, QString> paths;
    for (const QJsonValue &value : catalog.value("glyphs").toArray()) {
        const QJsonObject glyph = value.toObject();
        paths.insert(glyph.value("id").toString(), joined(glyph.value("paths").toArray()));
    }
    if (version.isEmpty() || paths.isEmpty())
        return false;
    m_paths = paths;
    m_version = version;
    m_grid = catalog.value("grid").toDouble(16);
    m_strokeWidth = catalog.value("strokeWidth").toDouble(1.4);
    m_asked.clear();
    emit changed();
    return true;
}

void MarkCatalog::clear() {
    if (m_version.isEmpty())
        return;
    m_paths.clear();
    m_version.clear();
    m_grid = 16;
    m_strokeWidth = 1.4;
    emit changed();
}
