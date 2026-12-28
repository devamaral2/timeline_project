#include "modelrules.h"

#include <QCoreApplication>
#include <QLocale>
#include <QRegularExpression>
#include <algorithm>

namespace ModelRules {

namespace {

const QStringList kScale = {"none", "minimal", "low", "medium", "high", "xhigh", "max"};

const auto tr = [](const char *text, const char * = nullptr, int n = -1) {
    return QCoreApplication::translate("ModelRules", text, nullptr, n);
};

QString connectionKey(const ModelChoice &choice) {
    return choice.provider + '|' + choice.model;
}

// The ready-made ones with the name they came with say "the programmer's"; renamed or created ones, "of {name}".
QString factoryName(const QString &origin) {
    static const QMap<QString, QString> names = {
        {"programmer", "Programador"}, {"researcher", "Pesquisador"}, {"reviewer", "Revisor"}, {"checker", "Verificador"},
        {"helper", "Subagente"}};
    return names.value(origin);
}

QString factoryTitle(const QString &origin) {
    if (origin == "programmer")
        return tr("The programmer's model");
    if (origin == "researcher")
        return tr("The researcher's model");
    if (origin == "reviewer")
        return tr("The reviewer's model");
    if (origin == "checker")
        return tr("The checker's model");
    return tr("The subagent's model");
}

// Keeps the switches of the current choice, to come back when the person returns to this model or connection.
Memory remember(const ModelChoice &asked, const Companies &companies, Memory memory) {
    const Found found = findChoice(companies, asked);
    if (!found)
        return memory;
    if (found.connection->fast)
        memory.fast.insert(connectionKey(asked), asked.fast);
    if (found.connection->ultracode)
        memory.ultracode.insert(asked.provider, asked.ultracode);
    return memory;
}

ModelChoice through(const ModelConnection &connection, const QString &effort, const Memory &memory) {
    ModelChoice choice{connection.provider, connection.model, effort};
    choice.fast = connection.fast && memory.fast.value(connectionKey(choice));
    choice.ultracode = connection.ultracode && memory.ultracode.value(connection.provider);
    return choice;
}

ModelChoice effectiveSelection(const ModelChoice &choice, const Companies &companies) {
    const Found found = findChoice(companies, choice);
    if (!found)
        return choice;
    return {choice.provider, choice.model, effectiveEffort(choice.effort, found.connection->efforts),
            choice.fast && found.connection->fast, choice.ultracode && found.connection->ultracode};
}

// The favourites in effect: the free model, then the kept ones, in the order they were kept.
QStringList shownFavorites(const Companies &companies, const QStringList &favorites) {
    QStringList shown;
    for (const ModelCompany &company : companies)
        for (const CompanyModel &model : company.models)
            if (isPinned(model))
                shown << model.id;
    const QStringList pinned = shown;
    for (const QString &id : favorites)
        if (!pinned.contains(id))
            shown << id;
    return shown;
}

// Without accents and in lower case.
QString normalised(const QString &text) {
    const QString decomposed = text.normalized(QString::NormalizationForm_D);
    QString plain;
    for (const QChar &character : decomposed)
        if (character.category() != QChar::Mark_NonSpacing)
            plain += character;
    return plain.toLower();
}

// An alias that points to the newest model of a family comes after the real ones.
bool isAlias(const CompanyModel &model) {
    static const QRegularExpression name("\\(mais novo\\)|\\blatest$", QRegularExpression::CaseInsensitiveOption);
    if (name.match(model.name).hasMatch())
        return true;
    return std::all_of(model.connections.begin(), model.connections.end(),
                       [](const ModelConnection &connection) { return connection.model.startsWith('~'); });
}

QString gigabytes(qint64 bytes) {
    return tr("%1 GB").arg(QLocale().toString(double(bytes) / 1e9, 'f', 1));
}

int percentOf(const MachineModelInfo &model) {
    if (model.downloadedBytes < 0 || model.bytes <= 0)
        return 0;
    return int(qMin<qint64>(99, model.downloadedBytes * 100 / model.bytes));
}

} // namespace

QString pickerTitle(const Target &target) {
    if (target.kind == "conversation")
        return tr("The conversation's model");
    if (target.kind == "default")
        return tr("Default model");
    if (target.kind == "router")
        return tr("The router's model");
    if (target.name.isEmpty())
        return tr("The new agent's model");
    if (!target.origin.isEmpty() && factoryName(target.origin) == target.name)
        return factoryTitle(target.origin);
    return tr("Model of %1").arg(target.name);
}

QString agentKind(const QString &personAgentKind) {
    return personAgentKind == "receiver" ? QStringLiteral("agent") : personAgentKind;
}

bool isRestricted(const QString &kind) {
    return kind == "router" || kind == "checker";
}

Companies allowedCompanies(const Companies &companies, const QString &kind, const QStringList &privateProviders) {
    if (kind == "conversation")
        return companies;
    const auto allowed = [&](const QString &provider) {
        if (isRestricted(kind))
            return privateProviders.contains(provider);
        if ((kind == "helper" || kind == "default") && provider == kClaudeCode)
            return false;
        return provider != kFreeProvider;
    };
    Companies kept;
    for (const ModelCompany &company : companies) {
        ModelCompany narrowed{company.id, company.name, {}};
        for (const CompanyModel &model : company.models) {
            CompanyModel offered{model.id, model.name, {}};
            for (const ModelConnection &connection : model.connections)
                if (allowed(connection.provider))
                    offered.connections << connection;
            if (!offered.connections.isEmpty())
                narrowed.models << offered;
        }
        if (!narrowed.models.isEmpty())
            kept << narrowed;
    }
    return kept;
}

QStringList orderedEfforts(const QStringList &efforts) {
    QStringList ordered = kScale;
    ordered.removeIf([&efforts](const QString &level) { return !efforts.contains(level); });
    return ordered;
}

QString effectiveEffort(const QString &asked, const QStringList &accepted) {
    if (accepted.isEmpty() || accepted.contains(asked))
        return asked;
    const QStringList ordered = orderedEfforts(accepted);
    QStringList thinking = ordered;
    thinking.removeAll("none");
    if (asked == "none" || thinking.isEmpty())
        return ordered.isEmpty() ? asked : ordered.first();
    QString effective = thinking.first();
    for (const QString &level : std::as_const(thinking))
        if (kScale.indexOf(level) < kScale.indexOf(asked))
            effective = level;
    return effective;
}

QString effortLabel(const QString &effort) {
    if (effort == "none")
        return tr("None");
    if (effort == "minimal")
        return tr("Minimal");
    if (effort == "low")
        return tr("Low");
    if (effort == "medium")
        return tr("Medium");
    if (effort == "high")
        return tr("High");
    if (effort == "xhigh")
        return tr("Extra high");
    if (effort == "max")
        return tr("Maximum");
    return effort;
}

Found findChoice(const Companies &companies, const ModelChoice &choice) {
    if (choice.isValid())
        for (const ModelCompany &company : companies)
            for (const CompanyModel &model : company.models)
                for (const ModelConnection &connection : model.connections)
                    if (connection.provider == choice.provider && connection.model == choice.model)
                        return {&company, &model, &connection};
    return {};
}

const CompanyModel *findModel(const Companies &companies, const QString &modelId) {
    for (const ModelCompany &company : companies)
        for (const CompanyModel &model : company.models)
            if (model.id == modelId)
                return &model;
    return nullptr;
}

QString thinkLevel(const QStringList &efforts) {
    if (efforts.size() != 2 || !efforts.contains("none"))
        return {};
    return efforts.first() == "none" ? efforts.last() : efforts.first();
}

ModelChoice sentSelection(const ModelChoice &asked, const Companies &companies, const Memory &memory) {
    const Found found = findChoice(companies, asked);
    const QString think = found ? thinkLevel(found.connection->efforts) : QString();
    if (think.isEmpty())
        return effectiveSelection(asked, companies);
    ModelChoice sent = asked;
    sent.effort = memory.thinkOff.value(found.model->id, asked.effort == "none") ? QStringLiteral("none") : think;
    return effectiveSelection(sent, companies);
}

std::optional<Picked> chooseEntry(const ModelChoice &asked, const CompanyModel &model, const Companies &companies, const Memory &memory) {
    if (isChosen(model, asked) || model.connections.isEmpty())
        return std::nullopt;
    const QString wanted = !memory.provider.isEmpty() ? memory.provider : asked.provider;
    const ModelConnection *connection = &model.connections.first();
    for (const ModelConnection &candidate : model.connections)
        if (candidate.provider == wanted) {
            connection = &candidate;
            break;
        }
    Memory next = remember(asked, companies, memory);
    next.provider = wanted;
    const QString effort = asked.isValid() ? asked.effort : !memory.effort.isEmpty() ? memory.effort : QStringLiteral("medium");
    return Picked{through(*connection, effort, next), next};
}

Picked chooseConnection(const ModelChoice &asked, const ModelConnection &connection, const Companies &companies, const Memory &memory) {
    Memory next = remember(asked, companies, memory);
    next.provider = connection.provider;
    return {through(connection, asked.effort, next), next};
}

Picked chooseLevel(const ModelChoice &asked, const QString &effort, const Memory &memory) {
    Picked picked{asked, memory};
    picked.asked.effort = effort;
    picked.memory.effort = effort;
    return picked;
}

Picked chooseThinking(const ModelChoice &asked, const QString &modelId, bool on, const Memory &memory) {
    Picked picked{asked, memory};
    picked.memory.thinkOff.insert(modelId, !on);
    return picked;
}

Picked chooseSwitch(const ModelChoice &asked, const QString &id, bool on, const Memory &memory) {
    Picked picked{asked, memory};
    if (id == "fast") {
        picked.asked.fast = on;
        picked.memory.fast.insert(connectionKey(asked), on);
    } else {
        picked.asked.ultracode = on;
        picked.memory.ultracode.insert(asked.provider, on);
    }
    return picked;
}

Picked storedView(const ModelChoice &stored, const Companies &companies, const Memory &memory) {
    const Found found = findChoice(companies, stored);
    if (!found)
        return {stored, memory};
    Picked view{stored, remember(stored, companies, memory)};
    if (!thinkLevel(found.connection->efforts).isEmpty()) {
        view.asked.effort = !memory.effort.isEmpty() ? memory.effort
                            : stored.effort == "none" ? QStringLiteral("medium")
                                                      : stored.effort;
        view.memory.thinkOff.insert(found.model->id, stored.effort == "none");
        return view;
    }
    if (!memory.effort.isEmpty() && effectiveEffort(memory.effort, found.connection->efforts) == stored.effort)
        view.asked.effort = memory.effort;
    return view;
}

QString levelText(const ModelChoice &sent, const Companies &companies) {
    if (const Found found = findChoice(companies, sent)) {
        const QStringList &efforts = found.connection->efforts;
        if (!thinkLevel(efforts).isEmpty())
            return sent.effort == "none" ? tr("without thinking first") : tr("thinks first");
        if (std::all_of(efforts.begin(), efforts.end(), [](const QString &effort) { return effort == "none"; }))
            return {};
    }
    return tr("%1 effort").arg(effortLabel(sent.effort).toLower());
}

EffortControl effortControl(const QString &kind, const ModelChoice &asked, const Companies &companies, const Memory &memory,
                            const Followed &conversation) {
    const auto text = [](const QString &value) { return EffortControl{"text", value, false, {}, {}}; };
    if (isRestricted(kind))
        return text(tr("For privacy, only the models through OpenRouter can be used here."));
    if (!asked.isValid()) {
        if (kind == "default")
            return text({});
        const QString level = conversation.sent.isValid() ? levelText(conversation.sent, conversation.companies) : QString();
        return text(level.isEmpty() ? tr("Follows the conversation.") : tr("Follows the conversation: %1.").arg(level));
    }
    const Found found = findChoice(companies, asked);
    if (!found)
        return text(tr("This model is not available now. Choose another one."));
    const QStringList efforts = orderedEfforts(found.connection->efforts);
    const ModelChoice sent = sentSelection(asked, companies, memory);
    if (!thinkLevel(efforts).isEmpty())
        return {"think", {}, sent.effort != "none", {}, {}};
    if (efforts.size() > 1)
        return {"steps", {}, false, efforts, sent.effort};
    if (efforts.isEmpty() || efforts.first() == "none")
        return text(tr("This model has no effort setting."));
    return text(tr("This model always works with %1 effort.").arg(effortLabel(efforts.first()).toLower()));
}

QList<Switch> pickerSwitches(const QString &kind, const ModelChoice &asked, const Companies &companies) {
    const Found found = findChoice(companies, asked);
    if (!found || isRestricted(kind))
        return {};
    QList<Switch> switches;
    if (found.connection->ultracode)
        switches << Switch{"ultracode", tr("Ultracode"), tr("Several agents per task"), asked.ultracode};
    if (found.connection->fast)
        switches << Switch{"fast", tr("Fast mode"), tr("Spends credits apart"), asked.fast};
    return switches;
}

Subtitle pickerSubtitle(const QString &kind, const ModelChoice &asked, const Companies &companies, const Followed &conversation) {
    if (asked.isValid()) {
        if (const Found found = findChoice(companies, asked))
            return {found.company->id, found.model->name, found.connection->name};
        return {{}, asked.model, asked.provider};
    }
    if (isRestricted(kind) || kind == "default")
        return {{}, tr("The app's model"), {}};
    if (const Found found = findChoice(conversation.companies, conversation.sent))
        return {found.company->id, found.model->name, tr("the conversation's")};
    return {{}, tr("Same as the conversation"), {}};
}

bool isChosen(const CompanyModel &model, const ModelChoice &asked) {
    return asked.isValid() && std::any_of(model.connections.begin(), model.connections.end(), [&asked](const ModelConnection &connection) {
               return connection.provider == asked.provider && connection.model == asked.model;
           });
}

bool isPinned(const CompanyModel &model) {
    return std::any_of(model.connections.begin(), model.connections.end(),
                       [](const ModelConnection &connection) { return connection.provider == kFreeProvider; });
}

QList<Block> modelBlocks(const Companies &companies, const QStringList &favorites) {
    Block starred{kFavoritesBlock, tr("Favorites"), {}};
    for (const QString &id : shownFavorites(companies, favorites))
        for (const ModelCompany &company : companies)
            for (const CompanyModel &model : company.models)
                if (model.id == id)
                    starred.rows << Entry{company.id, company.name, model};
    QList<Block> providers;
    for (const ModelCompany &company : companies)
        for (const CompanyModel &model : company.models)
            for (const ModelConnection &connection : model.connections) {
                if (connection.provider == kFreeProvider)
                    continue;
                auto block = std::find_if(providers.begin(), providers.end(),
                                          [&connection](const Block &candidate) { return candidate.id == connection.provider; });
                if (block == providers.end())
                    block = providers.insert(providers.end(), Block{connection.provider, connection.name, {}});
                block->rows << Entry{company.id, company.name, {model.id, model.name, {connection}}};
            }
    // The local Claude first, the others by the order of the characters, as on the web and on Android.
    std::stable_sort(providers.begin(), providers.end(), [](const Block &left, const Block &right) {
        const bool leftClaude = left.id == kClaudeCode, rightClaude = right.id == kClaudeCode;
        return leftClaude != rightClaude ? leftClaude : left.name.toLower() < right.name.toLower();
    });
    return QList<Block>{starred} + providers;
}

QString openingBlock(const QList<Block> &blocks, const ModelChoice &asked, std::optional<bool> computer) {
    if (computer)
        return *computer ? kFavoritesBlock : kComputerBlock;
    for (const Block &block : blocks)
        for (const Entry &entry : block.rows)
            if (isChosen(entry.model, asked))
                return block.id;
    for (const Block &block : blocks)
        if (!block.rows.isEmpty())
            return block.id;
    return kFavoritesBlock;
}

static QStringList searchTerms(const QString &query) {
    static const QRegularExpression spaces("\\s+");
    return normalised(query).split(spaces, Qt::SkipEmptyParts);
}

// Each term is a piece of the text; `text` is already normalised.
static bool matchesTerms(const QString &text, const QStringList &terms) {
    return !terms.isEmpty() && std::all_of(terms.begin(), terms.end(), [&text](const QString &term) { return text.contains(term); });
}

QList<Entry> searchModels(const QList<Entry> &rows, const QStringList &favorites, const QString &query) {
    static const QRegularExpression separators("[\\s-]+"),
        family("^(claude|gpt|gemini|grok|llama|nova|qwen|kimi|glm|minimax|deepseek|mistral|nemotron)[\\s-]*");
    const QStringList terms = searchTerms(query);
    QList<QPair<int, Entry>> found;
    for (const Entry &entry : rows) {
        const CompanyModel &model = entry.model;
        QString free; // the free model goes by its real name: "free" finds it too
        for (const ModelConnection &connection : model.connections)
            if (connection.provider == kFreeProvider)
                free = connection.name;
        const QString text = normalised(entry.companyName + ' ' + model.name + ' ' + free);
        if (!matchesTerms(text, terms))
            continue;
        const QStringList words = text.split(separators);
        QString brief = normalised(model.name);
        brief.remove(family);
        const bool starts = std::all_of(terms.begin(), terms.end(), [&words](const QString &term) {
            return std::any_of(words.begin(), words.end(), [&term](const QString &word) { return word.startsWith(term); });
        });
        const bool startsName = std::any_of(terms.begin(), terms.end(), [&brief](const QString &term) { return brief.startsWith(term); });
        const bool starred = isPinned(model) || favorites.contains(model.id);
        const int score = (starred ? 0 : 200) + (starts ? 0 : 120) + (startsName ? 0 : 20) + (isAlias(model) ? 90 : 0);
        found << qMakePair(score, entry);
    }
    std::stable_sort(found.begin(), found.end(), [](const auto &left, const auto &right) { return left.first < right.first; });
    QList<Entry> entries;
    for (const auto &item : found.mid(0, kSearchLimit))
        entries << item.second;
    return entries;
}

QStringList toggleFavorite(const QStringList &favorites, const QString &id) {
    QStringList next = favorites;
    if (!next.removeAll(id))
        next << id;
    return next;
}

QString computerFavoriteId(const QString &machineId, const QString &modelId) {
    return QStringLiteral("computer|%1|%2").arg(machineId, modelId);
}

ComputerGroup computerGroup(const MachineList &list, bool choosable) {
    ComputerGroup group;
    const QString title = tr("On your computer");
    QList<MachineInfo> usable;
    bool reported = false;
    for (const bool online : {true, false})
        for (const MachineInfo &machine : list.machines) {
            if (machine.online != online)
                continue;
            reported = reported || !machine.models.isEmpty();
            MachineInfo kept{machine.id, machine.name, machine.online, {}};
            for (const MachineModelInfo &model : machine.models)
                if (model.state != "available" || model.fit != "no")
                    kept.models << model;
            if (!kept.models.isEmpty())
                usable << kept;
        }
    if (usable.isEmpty()) {
        // A computer that told its models, none of which fits, does not offer the catalog again.
        if (list.catalog.isEmpty() || reported)
            return {};
        group.title = title;
        group.explanation = tr("These models run on your computer. Install the Candeia app on it, sign in with the same account and download a "
                               "model in Models on this computer, at the foot of the left bar.");
        for (const MachineModelInfo &model : list.catalog)
            group.rows << ComputerRow{'|' + model.id, {}, model.id, model.name, model.companyId, false, {}, {},
                                      gigabytes(model.bytes) + ", " + tr("to download")};
        return group;
    }
    group.title = title;
    bool toInstall = false;
    for (const char *state : {"ready", "downloading", "available"})
        for (const MachineInfo &machine : std::as_const(usable))
            for (const MachineModelInfo &model : machine.models) {
                if (model.state != QLatin1String(state))
                    continue;
                const bool ready = model.state == "ready";
                toInstall = toInstall || model.state == "available";
                QString detail = gigabytes(model.bytes);
                if (usable.size() > 1)
                    detail += ", " + tr("on %1").arg(machine.name);
                if (!machine.online)
                    detail += ", " + tr("off");
                if (!ready)
                    detail += ", " + (model.state == "downloading" ? tr("downloading, %1%").arg(percentOf(model)) : tr("to download"));
                group.rows << ComputerRow{machine.id + '|' + model.id,
                                          machine.id,
                                          model.id,
                                          model.name,
                                          model.companyId,
                                          choosable && ready && machine.online,
                                          choosable && ready ? computerFavoriteId(machine.id, model.id) : QString(),
                                          choosable && ready && !machine.online
                                              ? tr("Off: open the Candeia app on it to use this model.")
                                              : QString(),
                                          detail};
            }
    group.explanation = choosable ? tr("These models run on your computer: the message goes to it and the answer comes back here. Text only, "
                                       "without files or tools.")
                                  : tr("Choose these models in the conversation: the message goes to your computer and the answer comes back "
                                       "here. In this place they are only shown, for you to know what is there.");
    if (toInstall)
        group.explanation += ' ' + tr("The ones not installed yet are downloaded in Models on this computer, at the foot of the left bar.");
    return group;
}

QList<ComputerRow> favoriteComputerRows(const ComputerGroup &group, const QStringList &favorites) {
    QList<ComputerRow> rows;
    for (const QString &id : favorites)
        for (const ComputerRow &row : group.rows)
            if (!row.favoriteId.isEmpty() && row.favoriteId == id)
                rows << row;
    return rows;
}

QList<ComputerRow> searchComputerRows(const QList<ComputerRow> &rows, const QString &query) {
    const QStringList terms = searchTerms(query);
    QList<ComputerRow> found;
    for (const ComputerRow &row : rows)
        if (matchesTerms(normalised(row.companyId + ' ' + row.name), terms))
            found << row;
    return found;
}

QString freeRowNote(const FreeUsage &free, const ModelConnection &connection) {
    if (connection.provider != kFreeProvider || free.model != connection.model || free.status.isEmpty() || free.status == "off")
        return {};
    return free.status == "unlimited" ? tr("no limit") : tr("%n left", nullptr, free.remaining);
}

QString chatOffText(const FreeUsage &free) {
    if (free.status == "limited" && free.remaining <= 0)
        return tr("You have used your %1 free requests and no provider is connected. Save a provider's key in Settings to use the model in "
                  "the chat.")
            .arg(free.limit);
    return tr("No model provider is connected. Save a provider's key in Settings to use the model in the chat.");
}

QList<ModelConnection> connectionsOf(const Companies &companies, const QString &provider) {
    QList<ModelConnection> connections;
    for (const ModelCompany &company : companies)
        for (const CompanyModel &model : company.models)
            for (const ModelConnection &connection : model.connections)
                if (connection.provider == provider)
                    connections << connection;
    return connections;
}

QString providerOffText(const QString &provider) {
    if (provider == "anthropic")
        return tr("Anthropic is not connected on this server.");
    if (provider == "openai")
        return tr("OpenAI is not connected on this server.");
    if (provider == "openrouter")
        return tr("OpenRouter is not connected on this server.");
    return tr("The provider %1 is not connected on this server.").arg(provider);
}

QString providerModel(const Companies &companies, const QString &provider, const QString &remembered) {
    const QList<ModelConnection> connections = connectionsOf(companies, provider);
    for (const ModelConnection &connection : connections)
        if (connection.model == remembered)
            return connection.model;
    for (const ModelConnection &connection : connections)
        if (connection.providerDefault)
            return connection.model;
    return connections.isEmpty() ? QString() : connections.first().model;
}

ModelChoice resolveSelection(const ModelOptions &options, const ModelChoice &chosen) {
    const QString model = chosen.isValid() ? providerModel(options.companies, chosen.provider, chosen.model) : QString();
    if (model.isEmpty())
        return options.defaults;
    ModelChoice resolved = chosen;
    resolved.model = model;
    if (!kScale.contains(chosen.effort))
        resolved.effort = options.defaults.effort;
    return resolved;
}

} // namespace ModelRules
