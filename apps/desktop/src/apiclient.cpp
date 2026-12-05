#include "apiclient.h"

QString normaliseBaseUrl(const QString &url) {
    QString clean = url.trimmed();
    if (clean.isEmpty())
        return clean;
    if (!clean.contains("://"))
        clean.prepend("http://");
    while (clean.endsWith('/'))
        clean.chop(1);
    return clean;
}
