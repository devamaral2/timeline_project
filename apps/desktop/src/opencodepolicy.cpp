#include "opencodepolicy.h"

#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QStringList>

#include <algorithm>

namespace opencode {

namespace {

QJsonObject policy(const QString &action, const QString &resource, const QString &effect) {
    return {{"action", action}, {"resource", resource}, {"effect", effect}};
}

QJsonObject configObject() {
    const QString auto_ = QStringLiteral("experimental.tool.auto");
    return {{"policies",
             QJsonArray{
                 // Nothing runs on its own...
                 policy(auto_, "*", "deny"),
                 // ...but reading inside the folder, listing and searching, which Claude Code does not ask about either.
                 policy(auto_, "read:*", "allow"), policy(auto_, "glob:*", "allow"), policy(auto_, "grep:*", "allow"),
                 policy(auto_, "question:*", "allow"),
                 // A secrets file is still asked about.
                 policy(auto_, "read:*.env", "deny"),
                 // And "always" never writes a rule that outlives the session.
                 policy("experimental.permission.save", "*", "deny")}}};
}

// What passes of the app's environment: `opencode` finds its own login under HOME and XDG_DATA_HOME and its commands need a
// shell and PATH. A list of what passes, not of what is dropped: a provider key exported in the person's shell, or an
// OPENCODE_* that would replace our configuration, never reaches it.
const QStringList kEnvNames{
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "COLORTERM", "LANG", "LANGUAGE", "TZ", "TMPDIR", "TMP", "TEMP",
    "SSH_AUTH_SOCK",
    "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy",
    "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR"};
const QStringList kEnvPrefixes{"LC_", "XDG_"};
const QStringList kEnvDenied{"XDG_RUNTIME_DIR"};

} // namespace

const QStringList &provenVersions() {
    static const QStringList versions{"2.6"};
    return versions;
}

QString parseVersion(const QString &output) {
    static const QRegularExpression pattern(R"(\bv?(\d+\.\d+\.\d+)\b)");
    const QRegularExpressionMatch match = pattern.match(output);
    return match.hasMatch() ? match.captured(1) : QString();
}

bool versionServes(const QString &version) {
    const QStringList parts = version.split('.');
    if (parts.size() != 3)
        return false;
    return provenVersions().contains(parts[0] + "." + parts[1]);
}

QByteArray configContent() {
    return QJsonDocument(configObject()).toJson(QJsonDocument::Compact);
}

QProcessEnvironment environment(const QProcessEnvironment &inherited) {
    QProcessEnvironment env;
    for (const QString &key : inherited.keys()) {
        if (kEnvDenied.contains(key))
            continue;
        const bool family = std::any_of(kEnvPrefixes.cbegin(), kEnvPrefixes.cend(),
                                        [&key](const QString &prefix) { return key.startsWith(prefix); });
        if (family || kEnvNames.contains(key))
            env.insert(key, inherited.value(key));
    }
    env.insert("OPENCODE_CONFIG_CONTENT", QString::fromUtf8(configContent()));
    env.insert("OPENCODE_DISABLE_AUTOUPDATE", "1");
    return env;
}

Verdict judgeConfigSources(const QByteArray &output) {
    QJsonParseError parse;
    const QJsonDocument document = QJsonDocument::fromJson(output, &parse);
    if (parse.error != QJsonParseError::NoError || !document.isArray())
        return {false, "unparseable"};
    const QJsonObject ours = configObject();
    int oursAt = -1;
    QList<QJsonObject> others;
    const QJsonArray sources = document.array();
    for (int i = 0; i < sources.size(); ++i) {
        const QJsonObject source = sources[i].toObject();
        if (source.value("type").toString() != "document")
            continue;
        // Ours is the one the environment gave: the only document with no file.
        if (!source.contains("path") && source.value("info").toObject() == ours) {
            oursAt = i;
            continue;
        }
        if (oursAt >= 0)
            return {false, "outranked"}; // a source after ours wins over it
        others << source.value("info").toObject();
    }
    if (oursAt < 0)
        return {false, "no-ours"};
    for (const QJsonObject &info : std::as_const(others)) {
        if (!info.contains("policies"))
            continue;
        const QJsonValue value = info.value("policies");
        if (!value.isArray())
            return {false, "policies"};
        for (const QJsonValue &entry : value.toArray()) {
            // Only an action spelled out, and not this one, is let through: a pattern could cover it.
            static const QRegularExpression plain(QRegularExpression::anchoredPattern("[a-z0-9_.-]+"));
            const QString action = entry.toObject().value("action").toString();
            if (!plain.match(action).hasMatch() || action == "experimental.tool.auto")
                return {false, "policies"};
        }
    }
    return {true, {}};
}

bool listsNoAccount(const QString &output) {
    return output.contains("No authenticated integrations", Qt::CaseInsensitive);
}

bool isAuthError(int code, const QString &message) {
    return code == -32000 && message.contains("Authentication required", Qt::CaseInsensitive);
}

} // namespace opencode
