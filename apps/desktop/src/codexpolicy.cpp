#include "codexpolicy.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>

#include <algorithm>

namespace codex {

namespace {

const QString kApproval = QStringLiteral("untrusted");
const QString kReviewer = QStringLiteral("user");
const QString kSandbox = QStringLiteral("workspace-write");

// What passes of the app's environment. A list of what passes, not of what is dropped: a provider key exported in the person's
// shell, CODEX_API_KEY or CODEX_ACCESS_TOKEN never reach the program, and the login of the person stays where the program
// keeps it (HOME, or CODEX_HOME when the person set it).
const QStringList kEnvNames{"PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "COLORTERM", "LANG", "LANGUAGE", "TZ", "TMPDIR", "TMP",
                            "TEMP", "SSH_AUTH_SOCK", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy",
                            "all_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR", "CODEX_HOME"};
const QStringList kEnvPrefixes{"LC_", "XDG_"};
const QStringList kEnvDenied{"XDG_RUNTIME_DIR"};

QJsonObject sandboxPolicy() {
    return {{"type", "workspaceWrite"}, {"networkAccess", false}};
}

QJsonObject policyFor(bool resume) {
    Q_UNUSED(resume)
    return {{"approvalPolicy", kApproval}, {"approvalsReviewer", kReviewer}, {"sandbox", kSandbox}};
}

} // namespace

const QStringList &provenVersions() {
    static const QStringList versions{"0.180"};
    return versions;
}

QString parseVersion(const QString &output) {
    static const QRegularExpression pattern(R"((?:^|\s)v?(\d+\.\d+\.\d+)(?:\s|$))");
    const QRegularExpressionMatch match = pattern.match(output);
    return match.hasMatch() ? match.captured(1) : QString();
}

QString versionFromUserAgent(const QString &userAgent) {
    static const QRegularExpression pattern(R"(^[^/\s]+/(\d+\.\d+\.\d+)(?:\s|$))");
    const QRegularExpressionMatch match = pattern.match(userAgent);
    return match.hasMatch() ? match.captured(1) : QString();
}

bool versionServes(const QString &version) {
    const QStringList parts = version.split('.');
    return parts.size() == 3 && provenVersions().contains(parts[0] + "." + parts[1]);
}

bool versionIsOlder(const QString &version) {
    const QStringList parts = version.split('.');
    if (parts.size() != 3)
        return false;
    const QStringList oldest = provenVersions().first().split('.');
    const int major = parts[0].toInt(), minor = parts[1].toInt();
    return major < oldest[0].toInt() || (major == oldest[0].toInt() && minor < oldest[1].toInt());
}

QJsonObject threadStartParams(const QString &cwd, const QString &model) {
    QJsonObject params = policyFor(false);
    params.insert("cwd", cwd);
    if (!model.isEmpty())
        params.insert("model", model);
    return params;
}

QJsonObject threadResumeParams(const QString &threadId, const QString &cwd, const QString &model) {
    QJsonObject params = policyFor(true);
    params.insert("threadId", threadId);
    params.insert("cwd", cwd);
    if (!model.isEmpty())
        params.insert("model", model);
    return params;
}

QJsonObject turnPolicy() {
    return {{"approvalPolicy", kApproval}, {"approvalsReviewer", kReviewer}, {"sandboxPolicy", sandboxPolicy()}};
}

QJsonObject policyDocument() {
    return {{"threadStart", policyFor(false)}, {"threadResume", policyFor(true)}, {"turn", turnPolicy()}};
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
    return env;
}

QString echoReason(const QJsonObject &response) {
    const QJsonObject sandbox = response.value("sandbox").toObject();
    const bool ok = response.value("approvalPolicy").toString() == kApproval && response.value("approvalsReviewer").toString() == kReviewer &&
                    sandbox.value("type").toString() == "workspaceWrite" && sandbox.contains("networkAccess") &&
                    !sandbox.value("networkAccess").toBool(true) && response.value("activePermissionProfile").isNull();
    return ok ? QString() : QStringLiteral("policy");
}

QString hooksReason(const QJsonObject &hooksList) {
    for (const QJsonValue &entry : hooksList.value("data").toArray())
        for (const QJsonValue &value : entry.toObject().value("hooks").toArray()) {
            const QJsonObject hook = value.toObject();
            if (hook.value("eventName").toString() != "permissionRequest" || !hook.value("enabled").toBool(true))
                continue;
            // The program runs an untrusted hook never and a modified one not either: anything else may run.
            const QString trust = hook.value("trustStatus").toString();
            if (trust != "untrusted" && trust != "modified")
                return QStringLiteral("hooks");
        }
    return {};
}

bool hasApprovalMode(const QJsonValue &value, const QString &mode) {
    if (value.isObject()) {
        const QJsonObject object = value.toObject();
        for (auto it = object.begin(); it != object.end(); ++it) {
            if ((it.key() == "default_tools_approval_mode" || it.key() == "approval_mode") && it.value().toString() == mode)
                return true;
            if (hasApprovalMode(it.value(), mode))
                return true;
        }
    } else if (value.isArray()) {
        for (const QJsonValue &item : value.toArray())
            if (hasApprovalMode(item, mode))
                return true;
    }
    return false;
}

QString mcpReason(const QJsonObject &config) {
    return hasApprovalMode(config.value("mcp_servers"), QStringLiteral("approve")) ? QStringLiteral("mcp") : QString();
}

bool rulesTextIsHarmless(const QString &text) {
    QString rest;
    QStringList lines;
    for (const QString &line : text.split('\n'))
        if (!line.trimmed().startsWith('#'))
            lines << line;
    const QString body = lines.join('\n');
    static const QRegularExpression anyDecision(R"re(\bdecision\s*=\s*("[^"]*"|[^,)\s]+))re");
    int at = 0;
    while (true) {
        const int start = body.indexOf("prefix_rule(", at);
        if (start < 0) {
            rest += body.mid(at);
            break;
        }
        rest += body.mid(at, start - at);
        // The end of the call: the matching parenthesis, outside the strings.
        int depth = 0, end = -1;
        bool inString = false;
        QChar quote;
        for (int i = start + 11; i < body.size(); ++i) {
            const QChar c = body[i];
            if (inString) {
                if (c == '\\')
                    ++i;
                else if (c == quote)
                    inString = false;
            } else if (c == '"' || c == '\'') {
                inString = true;
                quote = c;
            } else if (c == '(') {
                ++depth;
            } else if (c == ')') {
                if (--depth == 0) {
                    end = i;
                    break;
                }
            }
        }
        if (end < 0)
            return false;
        const QString call = body.mid(start, end - start + 1);
        // No `decision` at all is `allow`; one that is not spelled out as "prompt" or "forbidden" is not trusted.
        int count = 0;
        for (QRegularExpressionMatchIterator it = anyDecision.globalMatch(call); it.hasNext();) {
            const QString value = it.next().captured(1);
            if (value != "\"prompt\"" && value != "\"forbidden\"")
                return false;
            ++count;
        }
        if (count != 1)
            return false;
        at = end + 1;
    }
    return rest.trimmed().isEmpty();
}

namespace {

bool folderHasAllowRules(const QString &folder) {
    const QDir dir(folder);
    if (!dir.exists())
        return false;
    for (const QFileInfo &info : dir.entryInfoList({"*.rules"}, QDir::Files | QDir::NoDotAndDotDot)) {
        QFile file(info.absoluteFilePath());
        if (!file.open(QIODevice::ReadOnly))
            return true; // a rules file that cannot be read is not known to be harmless
        if (!rulesTextIsHarmless(QString::fromUtf8(file.read(1 << 20))))
            return true;
    }
    return false;
}

} // namespace

QString rulesReason(const QString &cwd, const QString &codexHome, const QString &home, const QString &systemRules) {
    QStringList folders;
    folders << (codexHome.isEmpty() ? home + "/.codex/rules" : codexHome + "/rules");
    if (!systemRules.isEmpty())
        folders << systemRules;
    // The folder of the project and each parent: the program reads `.codex/rules` of the project it finds.
    QDir dir(cwd);
    while (true) {
        folders << dir.absoluteFilePath(".codex/rules");
        if (!dir.cdUp())
            break;
    }
    for (const QString &folder : folders)
        if (folderHasAllowRules(folder))
            return QStringLiteral("rules");
    return {};
}

QString errorKind(const QJsonValue &info, const QString &message) {
    QString name;
    int status = 0;
    if (info.isString()) {
        name = info.toString();
    } else if (info.isObject()) {
        name = info.toObject().keys().value(0);
        status = info.toObject().value(name).toObject().value("httpStatusCode").toInt();
    }
    if (name == "unauthorized" || status == 401 || status == 403)
        return QStringLiteral("auth");
    if (name == "usageLimitExceeded" || name == "rateLimitExceeded" || name == "sessionBudgetExceeded" || name.endsWith("SpendLimitExceeded"))
        return QStringLiteral("usage");
    if (name == "httpConnectionFailed" || name == "responseStreamConnectionFailed" || name == "responseStreamDisconnected" ||
        name == "responseTooManyFailedAttempts")
        return QStringLiteral("network");
    if (name == "serverOverloaded" || name == "internalServerError" || (status >= 500 && status < 600))
        return QStringLiteral("server");
    if (name == "modelNotFound")
        return QStringLiteral("model");
    if (name == "badRequest" || name == "contextWindowExceeded")
        return QStringLiteral("request");
    Q_UNUSED(message)
    return QStringLiteral("other");
}

bool itemNeedsApproval(const QString &type) {
    // `webSearch` runs at the provider and `imageView` only reads a picture; nothing else of the items does something here.
    return type == "commandExecution" || type == "fileChange" || type == "mcpToolCall" || type == "dynamicToolCall" ||
           type == "imageGeneration" || type == "collabAgentToolCall";
}

} // namespace codex
