#include "claudecommands.h"

#include <QRegularExpression>
#include <QSet>
#include <QVariantMap>

namespace ClaudeCommands {

QStringList terminalOnly() {
    return {"doctor",   "send-to-project", "color",  "focus",   "reload-plugins", "help",    "resume",
            "login",    "logout",          "config", "settings", "permissions",   "allowed-tools", "ide",
            "vim",      "terminal-setup",  "theme",  "statusline", "status",      "exit",    "quit",
            "bug",      "feedback",        "keybindings", "hooks", "agents",      "plugin",  "output-style",
            "rewind",   "memory",          "mobile", "tui"};
}

namespace {

QString sourceOf(const QJsonObject &command, const QString &name, QString *plugin) {
    const QString ending = command.value("descriptionEnding").toString().trimmed();
    if (command.value("builtin").toBool())
        return "builtin";
    if (ending == "(user)")
        return "user";
    if (ending == "(project)")
        return "project";
    if (ending.contains("claude.ai"))
        return "claudeAi";
    if (const int colon = name.indexOf(':'); colon > 0) {
        *plugin = name.left(colon);
        return "plugin";
    }
    return "user";
}

QString descriptionOf(const QJsonObject &command, const QString &plugin) {
    QString text = command.value("menuDescription").toString();
    if (text.isEmpty()) {
        text = command.value("description").toString();
        const QString ending = command.value("descriptionEnding").toString();
        if (!ending.isEmpty() && text.endsWith(ending))
            text.chop(ending.size());
    }
    text = text.trimmed();
    // Plugin commands start with "(plugin-name) ": the row already says where it comes from.
    if (text.startsWith('(')) {
        if (const int close = text.indexOf(") "); close > 0 && close < 40)
            text = text.mid(close + 2);
    }
    Q_UNUSED(plugin)
    return text;
}

QVariantMap entry(const QString &name, const QString &label, const QString &insert, const QString &description,
                  const QString &hint, const QString &source, const QString &plugin, const QString &kind,
                  const QStringList &aliases) {
    return {{"name", name},
            {"label", label},
            {"insert", insert},
            {"description", description},
            {"argumentHint", hint},
            {"hasArgument", !hint.isEmpty()},
            {"source", source},
            {"plugin", plugin},
            {"kind", kind},
            {"aliases", aliases}};
}

} // namespace

QStringList hiddenNames(const QJsonArray &commands, const QStringList &extra) {
    const QStringList fixed = terminalOnly();
    QStringList out;
    for (const QJsonValue &value : commands) {
        const QJsonObject command = value.toObject();
        const QString name = command.value("name").toString();
        QStringList names{name};
        for (const QJsonValue &alias : command.value("aliases").toArray())
            names << alias.toString();
        bool hide = command.value("builtin").toBool() && fixed.contains(name);
        for (const QString &candidate : names)
            hide = hide || extra.contains(candidate, Qt::CaseInsensitive);
        if (hide)
            out << names;
    }
    return out;
}

QVariantList entries(const QJsonArray &commands, const QJsonArray &agents, const QStringList &extraHidden) {
    QSet<QString> hide;
    for (const QString &name : hiddenNames(commands, extraHidden))
        hide.insert(name.toLower());
    QVariantList out;
    QSet<QString> seen;
    for (const QJsonValue &value : commands) {
        const QJsonObject command = value.toObject();
        const QString name = command.value("name").toString();
        if (name.isEmpty() || seen.contains(name))
            continue;
        QStringList aliases;
        for (const QJsonValue &alias : command.value("aliases").toArray())
            aliases << alias.toString();
        bool hideIt = hide.contains(name.toLower());
        for (const QString &alias : aliases)
            hideIt = hideIt || hide.contains(alias.toLower());
        if (hideIt)
            continue;
        seen.insert(name);
        QString plugin;
        const QString source = sourceOf(command, name, &plugin);
        out << entry(name, "/" + name, "/" + name, descriptionOf(command, plugin), command.value("argumentHint").toString().trimmed(),
                     source, plugin, "command", aliases);
    }
    for (const QJsonValue &value : agents) {
        const QJsonObject agent = value.toObject();
        const QString name = agent.value("name").toString();
        if (name.isEmpty())
            continue;
        out << entry(name, "@agent-" + name, "@agent-" + name, agent.value("description").toString().trimmed(), {}, "agent", {},
                     "agent", {});
    }
    return out;
}

QVariantList filter(const QVariantList &all, const QString &rawQuery) {
    const QString query = rawQuery.trimmed().toLower();
    if (query.isEmpty())
        return all;
    QVariantList starts, contains, described;
    for (const QVariant &value : all) {
        const QVariantMap item = value.toMap();
        QStringList names{item.value("name").toString().toLower()};
        for (const QString &alias : item.value("aliases").toStringList())
            names << alias.toLower();
        bool prefix = false, inside = false;
        for (const QString &name : names) {
            prefix = prefix || name.startsWith(query);
            inside = inside || name.contains(query);
        }
        if (prefix)
            starts << item;
        else if (inside)
            contains << item;
        else if (query.size() >= 3 && item.value("description").toString().toLower().contains(query))
            described << item;
    }
    return starts + contains + described;
}

bool isHiddenCommand(const QString &text, const QStringList &hiddenNames) {
    const QString trimmed = text.trimmed();
    if (!trimmed.startsWith('/'))
        return false;
    const QString name = trimmed.mid(1).section(QRegularExpression("\\s"), 0, 0).toLower();
    if (name.isEmpty())
        return false;
    return hiddenNames.contains(name, Qt::CaseInsensitive);
}

} // namespace ClaudeCommands
