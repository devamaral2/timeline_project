#pragma once

#include <QList>
#include <QMap>
#include <QString>
#include <QStringList>
#include <optional>

#include "domain.h"

// The rules of the model picker (spec #509): what each target may choose, what goes with a request, which effort control shows, the
// tabs of the providers and the order of the search. They are the web's (`apps/web/src/lib/model-picker/rules.ts`,
// `lib/machines/models.ts` and `lib/providers/free-usage.ts`), function by function, and are checked against the same fixtures as the
// Android app (`apps/mobile/app/src/test/resources/fixtures/model-picker*.json`). No window, no network, no state.
//
// A `ModelChoice` that is not valid is the web's `null`: the target has no model of its own.
namespace ModelRules {

using Companies = QList<ModelCompany>;

inline const QString kFreeProvider = QStringLiteral("free");
inline const QString kClaudeCode = QStringLiteral("claude_code");
inline const QString kFavoritesBlock = QStringLiteral("favorites");
inline const QString kComputerBlock = QStringLiteral("computer");
inline constexpr int kSearchLimit = 60;

// Whose model is chosen: "conversation", "router", "checker", "helper" or "agent".
struct Target {
    QString key;
    QString kind = "conversation";
    QString name;
    QString icon = "conversation";
    QString origin; // which of the ready-made agents it is
};

QString pickerTitle(const Target &target);
// The target of an agent of the person by what it does ("receiver" -> "agent").
QString agentKind(const QString &personAgentKind);
// The router and the checker read what the person writes and what comes from outside: only the providers that keep it private.
bool isRestricted(const QString &kind);
Companies allowedCompanies(const Companies &companies, const QString &kind, const QStringList &privateProviders);

// The levels the model takes, in the scale's order; and the one in effect for an asked one.
QStringList orderedEfforts(const QStringList &efforts);
QString effectiveEffort(const QString &asked, const QStringList &accepted);
QString effortLabel(const QString &effort);

// Where a choice is in the options; `connection` is null when the person does not have it.
struct Found {
    const ModelCompany *company = nullptr;
    const CompanyModel *model = nullptr;
    const ModelConnection *connection = nullptr;
    explicit operator bool() const { return connection != nullptr; }
};
Found findChoice(const Companies &companies, const ModelChoice &choice);
const CompanyModel *findModel(const Companies &companies, const QString &modelId);

// What the person asked of a target besides what goes with the request. It comes back when the chosen model takes it.
struct Memory {
    QString effort;   // empty: nothing asked
    QString provider; // the connection the person touched
    QMap<QString, bool> thinkOff;  // by model
    QMap<QString, bool> ultracode; // by provider
    QMap<QString, bool> fast;      // by "provider|model"
};

struct Picked {
    ModelChoice asked;
    Memory memory;
};

// The one level "thinks" sends, for a model that only turns thinking on or off; empty for the others.
QString thinkLevel(const QStringList &efforts);
// The choice as it goes with the request: the level in effect and only the switches the connection has.
ModelChoice sentSelection(const ModelChoice &asked, const Companies &companies, const Memory &memory = {});

// nullopt: the model is the chosen one already, nothing changes.
std::optional<Picked> chooseEntry(const ModelChoice &asked, const CompanyModel &model, const Companies &companies, const Memory &memory);
Picked chooseConnection(const ModelChoice &asked, const ModelConnection &connection, const Companies &companies, const Memory &memory);
Picked chooseLevel(const ModelChoice &asked, const QString &effort, const Memory &memory);
Picked chooseThinking(const ModelChoice &asked, const QString &modelId, bool on, const Memory &memory);
// `id`: "fast" or "ultracode".
Picked chooseSwitch(const ModelChoice &asked, const QString &id, bool on, const Memory &memory);
// The model the server keeps of an agent or the router, with what the person asked in this session.
Picked storedView(const ModelChoice &stored, const Companies &companies, const Memory &memory);

// What the conversation uses, for the targets that follow it.
struct Followed {
    ModelChoice sent; // invalid: not known
    Companies companies;
};

QString levelText(const ModelChoice &sent, const Companies &companies);

struct EffortControl {
    QString kind; // "text", "think" or "steps"
    QString text;
    bool on = false;
    QStringList levels;
    QString chosen;
};
EffortControl effortControl(const QString &kind, const ModelChoice &asked, const Companies &companies, const Memory &memory,
                            const Followed &conversation);

struct Switch {
    QString id; // "ultracode" or "fast"
    QString label;
    QString hint;
    bool on = false;
};
QList<Switch> pickerSwitches(const QString &kind, const ModelChoice &asked, const Companies &companies);

struct Subtitle {
    QString company; // for the logo; empty without a model
    QString name;
    QString note; // the connection, or "of the conversation"
};
Subtitle pickerSubtitle(const QString &kind, const ModelChoice &asked, const Companies &companies, const Followed &conversation);

struct Entry {
    QString companyId;
    QString companyName;
    CompanyModel model;
};
// A tab: the favourites, or a provider the person connected with what it offers.
struct Block {
    QString id;
    QString name;
    QList<Entry> rows;
};
bool isChosen(const CompanyModel &model, const ModelChoice &asked);
// The model of the free use is always in the favourites, with no star to take away.
bool isPinned(const CompanyModel &model);
QList<Block> modelBlocks(const Companies &companies, const QStringList &favorites);
// `computer`: the conversation uses a model of a computer, which may be a favourite (true) or not (false).
QString openingBlock(const QList<Block> &blocks, const ModelChoice &asked, std::optional<bool> computer = std::nullopt);
// Looks only in the rows of the tab in front.
QList<Entry> searchModels(const QList<Entry> &rows, const QStringList &favorites, const QString &query);

QStringList toggleFavorite(const QStringList &favorites, const QString &id);

// ---- The models of the computers of the person ----

struct ComputerRow {
    QString key;
    QString machineId; // empty for a model of the catalog, with no computer
    QString modelId;
    QString name;
    QString companyId;
    bool selectable = false;
    QString favoriteId; // empty: cannot be kept
    QString reason;     // why an installed one cannot be chosen
    QString detail;     // "2.6 GB, to download"
};
struct ComputerGroup {
    QString title;
    QString explanation;
    QList<ComputerRow> rows; // empty: there is no group
};
// `choosable`: the picker of the conversation, where a model ready on a computer that is on can be chosen.
ComputerGroup computerGroup(const MachineList &machines, bool choosable);
QString computerFavoriteId(const QString &machineId, const QString &modelId);
QList<ComputerRow> favoriteComputerRows(const ComputerGroup &group, const QStringList &favorites);
QList<ComputerRow> searchComputerRows(const QList<ComputerRow> &rows, const QString &query);

// ---- The free use ----

// What the row of the free model says ("7 left"); empty for the others.
QString freeRowNote(const FreeUsage &free, const ModelConnection &connection);
// Why there is no model to choose.
QString chatOffText(const FreeUsage &free);

// ---- The choice of a provider by a command (`/claude`) ----

QList<ModelConnection> connectionsOf(const Companies &companies, const QString &provider);
QString providerOffText(const QString &provider);
// The connection of a provider: the remembered model if it still has it, else its default, else its first.
QString providerModel(const Companies &companies, const QString &provider, const QString &remembered);
// A choice of the person checked against the options just read.
ModelChoice resolveSelection(const ModelOptions &options, const ModelChoice &chosen);

} // namespace ModelRules
