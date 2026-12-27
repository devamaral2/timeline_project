#pragma once

#include <QObject>
#include <QQuickImageProvider>
#include <QUrl>

// The logo of who made a model and of who serves it, as on the web (`components/marks/brand-mark.tsx`), and the icons of the agents.
// The drawings are generated (brandart.h, marks/*.png). An unknown id has the generic mark, "mais".
class BrandMarks : public QObject {
    Q_OBJECT

public:
    using QObject::QObject;

    // The mark of a provider (its id in the catalog) and of a company (its id in the options).
    static QString provider(const QString &id);
    static QString company(const QString &id);

    // The picture of a mark: the drawing of the theme, or the one of a single colour painted with `ink`.
    Q_INVOKABLE static QUrl source(const QString &mark, bool light, const QColor &ink);
    // SVG path data of an agent's icon, to be stroked in a square of 24; empty for one not known.
    Q_INVOKABLE static QString agentIcon(const QString &icon);
};

// image://marks/<mark>/<light|dark>/<rrggbb>
class BrandMarkProvider : public QQuickImageProvider {
public:
    BrandMarkProvider() : QQuickImageProvider(QQuickImageProvider::Image) {}
    QImage requestImage(const QString &id, QSize *size, const QSize &requestedSize) override;
};
