#include "redaction.h"

#include <QList>
#include <QRegularExpression>

QString redactSecrets(const QString &text) {
    static const QList<QRegularExpression> secrets = [] {
        const auto rule = [](const char *pattern, QRegularExpression::PatternOptions options = QRegularExpression::NoPatternOption) {
            return QRegularExpression(QString::fromLatin1(pattern), options);
        };
        return QList<QRegularExpression>{
            rule("bdk_[A-Za-z0-9_-]+"),
            rule("Bearer\\s+[A-Za-z0-9._~+/=-]{8,}", QRegularExpression::CaseInsensitiveOption),
            // A private key block, to its end line or, cut off, to the end of the text.
            rule("-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|\\z)"),
            rule("\\bops_[A-Za-z0-9+/=_-]{20,}"),
            rule("\\bsk-[A-Za-z0-9_-]{16,}"),
            rule("\\bgh[pousr]_[A-Za-z0-9]{20,}"),
            rule("\\bgithub_pat_[A-Za-z0-9_]{20,}"),
            rule("\\bxox[abprs]-[A-Za-z0-9-]{10,}"),
            rule("\\bAKIA[0-9A-Z]{16}\\b"),
            rule("\\bAIza[0-9A-Za-z_-]{30,}"),
            rule("\\beyJ[A-Za-z0-9_-]{8,}\\.eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}"),
        };
    }();
    // `NAME=value` or `name: value` when the name says it is a secret: the value goes, the name stays.
    static const QRegularExpression assigned(
        QStringLiteral("\\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|SENHA)[A-Za-z0-9_]*)([\"']?\\s*[=:]\\s*)"
                       "(?:\"[^\"\\n]*\"|'[^'\\n]*'|[^\\s\"',;]+)"),
        QRegularExpression::CaseInsensitiveOption);
    QString out = text;
    for (const QRegularExpression &secret : secrets)
        out.replace(secret, QStringLiteral("***"));
    return out.replace(assigned, QStringLiteral("\\1\\2***"));
}
