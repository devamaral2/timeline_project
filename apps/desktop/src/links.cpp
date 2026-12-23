#include "links.h"

#include <QDesktopServices>

Links::Links(QObject *parent)
    : QObject(parent), m_opener([](const QUrl &url) { return QDesktopServices::openUrl(url); }) {}

bool Links::allowed(const QUrl &url) {
    if (!url.isValid())
        return false;
    // QUrl gives the scheme in lower case.
    const QString scheme = url.scheme();
    if (scheme == "mailto")
        return !url.path().isEmpty();
    return (scheme == "http" || scheme == "https") && !url.host().isEmpty();
}

bool Links::open(const QString &link) {
    const QUrl url(link);
    return allowed(url) && m_opener(url);
}
