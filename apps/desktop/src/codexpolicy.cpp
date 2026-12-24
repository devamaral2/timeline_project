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
    return hasApprovalMode(config, QStringLiteral("approve")) ? QStringLiteral("mcp") : QString();
}

// Reads the file the way Starlark does, in the few forms a plain rule needs, and refuses every other one: a repository can
// carry a rules file, so a `decision="prompt"` inside a comment or a string must never pass for the decision of the rule.
bool rulesTextIsHarmless(const QString &text) {
    // The text with every string taken out ("$" in its place) and every comment dropped; `strings` holds what was taken.
    QString bare;
    QStringList strings;
    for (int i = 0; i < text.size(); ++i) {
        const QChar c = text[i];
        if (c == '#') {
            while (i + 1 < text.size() && text[i + 1] != '\n')
                ++i;
        } else if (c == '"' || c == '\'') {
            // A prefixed (raw, bytes) or a triple-quoted string has escapes and ends of its own.
            if ((i > 0 && (text[i - 1].isLetterOrNumber() || text[i - 1] == '_')) || QStringView(text).mid(i, 3) == QString(3, c))
                return false;
            const int start = ++i;
            while (i < text.size() && text[i] != c && text[i] != '\n')
                i += text[i] == '\\' ? 2 : 1;
            if (i >= text.size() || text[i] != c)
                return false;
            strings << text.mid(start, i - start);
            bare += '$';
        } else if (c == '$' || c == '\\' || c == '\r' || c.unicode() == 0) {
            return false;
        } else {
            bare += c;
        }
    }
    // Only calls to prefix_rule, each with one decision spelled out as "prompt" or "forbidden" (none at all is `allow`).
    static const QRegularExpression call(R"(\s*prefix_rule\s*\(([^()]*)\))");
    static const QRegularExpression word(R"(\bdecision\b)");
    static const QRegularExpression spelled(R"((?:^|,)\s*decision\s*=\s*\$\s*(?:,|$))");
    int at = 0, seen = 0;
    while (!QStringView(bare).mid(at).trimmed().isEmpty()) {
        const QRegularExpressionMatch rule =
            call.match(bare, at, QRegularExpression::NormalMatch, QRegularExpression::AnchorAtOffsetMatchOption);
        if (!rule.hasMatch())
            return false;
        const QString body = rule.captured(1);
        const QRegularExpressionMatch decision = spelled.match(body);
        if (body.count(word) != 1 || !decision.hasMatch())
            return false;
        const int mark = decision.capturedStart() + int(decision.captured().indexOf('$'));
        const QString value = strings.value(seen + int(QStringView(body).left(mark).count('$')));
        if (value != "prompt" && value != "forbidden")
            return false;
        seen += int(body.count('$'));
        at = int(rule.capturedEnd());
    }
    return true;
}

namespace {

bool folderHasAllowRules(const QString &folder) {
    const QDir dir(folder);
    if (!dir.exists())
        return false;
    for (const QFileInfo &info : dir.entryInfoList({"*.rules"}, QDir::Files | QDir::Hidden | QDir::System)) {
        QFile file(info.absoluteFilePath());
        if (!file.open(QIODevice::ReadOnly))
            return true; // a rules file that cannot be read is not known to be harmless
        // One too big to be a list of rules is not read in part: its end would not be known.
        if (file.size() > (1 << 20) || !rulesTextIsHarmless(QString::fromUtf8(file.readAll())))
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
    // Both by the path given and by the real one: a link in the path has other parents.
    for (const QString &start : {QDir(cwd).absolutePath(), QFileInfo(cwd).canonicalFilePath()})
        for (QString path = start; !path.isEmpty();) {
            folders << QDir(path).absoluteFilePath(".codex/rules");
            const QString parent = QFileInfo(path).path();
            path = parent == path ? QString() : parent;
        }
    folders.removeDuplicates();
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
