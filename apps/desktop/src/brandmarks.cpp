#include "brandmarks.h"

#include <QColor>
#include <QImage>
#include <QPainter>

#include "brandart.h"
#include "modelrules.h"

namespace {

const QString kGeneric = QStringLiteral("mais");

// Whose mark has another name than the id.
const QHash<QString, QString> kProviders = {
    {"claude_code", "claude"},   {"opencode-go", "opencode"},   {"google", "gemini"},
    {"xai", "grok"},             {"vercel-ai-gateway", "vercel"}, {"moonshotai", "moonshot"},
    {"moonshotai-cn", "moonshot"}, {"minimax-cn", "minimax"},     {"ant-ling", "ling"},
};
const QHash<QString, QString> kCompanies = {
    {"anthropic", "claude"},         {"moonshotai", "moonshot-kimi"}, {"z-ai", "zai"},      {"aion-labs", "aion"},
    {"thinkingmachines", "thinking"}, {"prism-ml", "prism"},           {"meituan", "longcat"},
};

} // namespace

QString BrandMarks::provider(const QString &id) {
    if (id.startsWith(ModelRules::kMachineProviderPrefix))
        return {}; // a computer of the person has no brand: the window draws it as a computer
    if (const auto it = kProviders.constFind(id); it != kProviders.constEnd())
        return *it;
    return BrandArt::kLogos.contains(id) ? id : kGeneric;
}

QString BrandMarks::company(const QString &id) {
    const auto it = kCompanies.constFind(id);
    return it != kCompanies.constEnd() ? *it : provider(id);
}

QUrl BrandMarks::source(const QString &mark, bool light, const QColor &ink) {
    if (mark.isEmpty())
        return {};
    return QUrl(QStringLiteral("image://marks/%1/%2/%3").arg(mark, light ? "light" : "dark", ink.name().mid(1)));
}

QString BrandMarks::agentIcon(const QString &icon) {
    return BrandArt::kAgentIcons.value(icon);
}

QImage BrandMarkProvider::requestImage(const QString &id, QSize *size, const QSize &requestedSize) {
    const QStringList parts = id.split('/');
    const QString mark = BrandArt::kLogos.contains(parts.value(0)) ? parts.value(0) : kGeneric;
    const BrandArt::Art art = BrandArt::kLogos.value(mark);
    const bool dark = art.dark && parts.value(1) == "dark";
    QImage image(QStringLiteral(":/marks/%1%2.png").arg(mark, dark ? "-dark" : ""));
    image = image.convertToFormat(QImage::Format_ARGB32_Premultiplied);
    if (art.tinted) {
        QPainter painter(&image);
        painter.setCompositionMode(QPainter::CompositionMode_SourceIn);
        painter.fillRect(image.rect(), QColor('#' + parts.value(2)));
    }
    if (size)
        *size = image.size();
    if (requestedSize.width() > 0 && requestedSize.height() > 0)
        return image.scaled(requestedSize, Qt::KeepAspectRatio, Qt::SmoothTransformation);
    return image;
}
