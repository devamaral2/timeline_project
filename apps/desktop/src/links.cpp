#include "links.h"

#include <QDesktopServices>
#include <QUrlQuery>

Links::Links(QObject *parent)
    : QObject(parent), m_opener([](const QUrl &url) { return QDesktopServices::openUrl(url); }) {}

bool Links::allowed(const QUrl &url) {
    if (!url.isValid())
        return false;
    // QUrl gives the scheme in lower case.
    const QString scheme = url.scheme();
    if (scheme == "mailto") {
        if (url.path().isEmpty())
            return false;
        // Only the fields of a plain message: some mail programs take `attach` and send a local file.
        const QUrlQuery query(url);
        for (const auto &item : query.queryItems(QUrl::FullyDecoded)) {
            const QString key = item.first.toLower();
            if (key != "subject" && key != "body" && key != "cc" && key != "bcc")
                return false;
        }
        return true;
    }
    return (scheme == "http" || scheme == "https") && !url.host().isEmpty();
}

bool Links::open(const QString &link) {
    const QUrl url(link);
    return allowed(url) && m_opener(url);
}
