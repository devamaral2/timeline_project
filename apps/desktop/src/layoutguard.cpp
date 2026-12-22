#include "layoutguard.h"

#include <QEvent>
#include <QQuickItem>
#include <QVersionNumber>

namespace {

// The outermost layouts: each brings the ones directly inside it up to date, as in a frame.
void updateLayouts(QQuickItem *item) {
    if (item->inherits("QQuickLayout") && !(item->parentItem() && item->parentItem()->inherits("QQuickLayout")))
        item->ensurePolished();
    const QList<QQuickItem *> children = item->childItems();
    for (QQuickItem *child : children)
        updateLayouts(child);
}

} // namespace

LayoutGuard::LayoutGuard(QQuickWindow *window, QObject *parent) : QObject(parent) {
    if (window && QVersionNumber::fromString(qVersion()) < QVersionNumber(6, 7))
        window->installEventFilter(this);
}

bool LayoutGuard::eventFilter(QObject *object, QEvent *event) {
    if (event->type() == QEvent::Resize)
        updateLayouts(static_cast<QQuickWindow *>(object)->contentItem());
    return false;
}
