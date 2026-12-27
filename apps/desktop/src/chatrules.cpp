#include "chatrules.h"

#include <QRegularExpression>
#include <QStringList>
#include <QUrl>
#include <QUrlQuery>

namespace ChatRules {

Command parseCommand(const QString &text) {
    static const QRegularExpression agent("^/(modelo|claude|openai|openrouter)(?:\\s+([\\s\\S]+))?$",
                                          QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression leave("^/(?:app|assistente|sair)$", QRegularExpression::CaseInsensitiveOption);
    const QString trimmed = text.trimmed();
    if (trimmed.compare("/model", Qt::CaseInsensitive) == 0)
        return {"picker", {}, {}};
    if (const auto match = agent.match(trimmed); match.hasMatch()) {
        const QString name = match.captured(1).toLower();
        return {"model", name == "modelo" ? QString() : name == "claude" ? QStringLiteral("anthropic") : name, match.captured(2).trimmed()};
    }
    if (leave.match(trimmed).hasMatch())
        return {"leave", {}, {}};
    return {};
}

QString soleYouTubeLink(const QString &text) {
    static const QRegularExpression space("\\s"), subdomain("^(www|m|music)\\."), id("^[A-Za-z0-9_-]{11}$");
    const QString link = text.trimmed();
    if (link.isEmpty() || link.contains(space))
        return {};
    const QUrl url(link);
    if (!url.isValid() || (url.scheme() != "https" && url.scheme() != "http"))
        return {};
    QString host = url.host().toLower();
    host.remove(subdomain);
    const QStringList path = url.path().split('/', Qt::SkipEmptyParts);
    QString video;
    if (host == "youtu.be")
        video = path.value(0);
    else if (host == "youtube.com" || host == "youtube-nocookie.com")
        video = path.value(0) == "watch" ? QUrlQuery(url).queryItemValue("v")
                : QStringList{"embed", "shorts", "live", "v"}.contains(path.value(0)) ? path.value(1)
                                                                                    : QString();
    return id.match(video).hasMatch() ? link : QString();
}

QString routeOf(Mode mode, const QString &conversationRoute, const QString &provider) {
    if (mode == Mode::Model)
        return QStringLiteral("model");
    if (conversationRoute == "steps" || conversationRoute == "hermes") // the removed `hermes` route goes on as the assistant's
        return QStringLiteral("steps");
    if (conversationRoute == "model" && mode != Mode::App)
        return QStringLiteral("model");
    return provider == "claude_code" ? QStringLiteral("model") : QStringLiteral("steps");
}

} // namespace ChatRules
