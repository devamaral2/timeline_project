#include "apiclient.h"

#include <QUrl>

QString normaliseBaseUrl(const QString &url) {
    QString clean = url.trimmed();
    if (clean.isEmpty())
        return clean;
    if (!clean.contains("://"))
        clean.prepend("https://");
    while (clean.endsWith('/'))
        clean.chop(1);
    return clean;
}

bool serverUrlAllowed(const QString &url) {
    const QUrl parsed(url);
    // QUrl gives the scheme and the host in lower case, and [::1] without its brackets.
    const QString host = parsed.host();
    if (!parsed.isValid() || host.isEmpty())
        return false;
    if (parsed.scheme() == "https")
        return true;
    return parsed.scheme() == "http" && (host == "localhost" || host == "127.0.0.1" || host == "::1");
}
