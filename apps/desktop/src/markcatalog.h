#pragma once

#include <QHash>
#include <QObject>
#include <QSet>
#include <QSettings>
#include <QString>

#include "apiclient.h"
#include "session.h"

// The drawings of the project mark, as the server holds them (ADR 0034): the
// app has none of its own. At sign-in the copy kept in `cache` (one for each
// server) is read, then revalidated; a glyph it does not know asks the server
// again. Until there is a drawing, there is none: the mark's place stays empty.
// QML sees it as `markCatalog`.
class MarkCatalog : public QObject {
    Q_OBJECT
    // Read `version` in a binding that calls pathOf(), so it follows the catalog.
    Q_PROPERTY(QString version READ version NOTIFY changed)
    // The side of the square the paths are drawn in, and the stroke in its units.
    Q_PROPERTY(qreal grid READ grid NOTIFY changed)
    Q_PROPERTY(qreal strokeWidth READ strokeWidth NOTIFY changed)

public:
    MarkCatalog(ApiClient *api, Session *session, QSettings *cache, QObject *parent = nullptr);

    QString version() const { return m_version; }
    qreal grid() const { return m_grid; }
    qreal strokeWidth() const { return m_strokeWidth; }

    // SVG path data to be stroked, never filled; empty for a glyph not known
    // (which asks the server for the catalog again) and for no glyph.
    Q_INVOKABLE QString pathOf(const QString &glyph);

signals:
    void changed();

private:
    void follow();
    void fetchSoon();
    void fetch();
    // False, and nothing kept, when it is not a catalog.
    bool apply(const QJsonObject &catalog);
    void clear();
    QString cacheKey() const;

    ApiClient *m_api;
    Session *m_session;
    QSettings *m_cache;
    QHash<QString, QString> m_paths; // glyph id -> path data
    QString m_version;
    qreal m_grid = 16;
    qreal m_strokeWidth = 1.4;
    bool m_signedIn = false;
    bool m_scheduled = false;
    bool m_inFlight = false;
    quint64 m_generation = 0;
    // Unknown glyphs: the ones the next fetch is for, and the ones a fetch was
    // already made for (not asked again until the catalog changes).
    QSet<QString> m_wanted;
    QSet<QString> m_asked;
};
