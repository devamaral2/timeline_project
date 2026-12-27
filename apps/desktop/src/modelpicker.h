#pragma once

#include <QHash>
#include <QObject>
#include <QSet>
#include <QSettings>
#include <QVariantList>
#include <QVariantMap>
#include <functional>
#include <optional>

#include "apiclient.h"
#include "keyedrows.h"
#include "modelrules.h"
#include "session.h"

// A model of a computer of the person, chosen for a conversation (ADR 0093).
struct ComputerTarget {
    QString machineId;
    QString modelId;
    QString name; // "Bonsai 2 9B"

    bool isValid() const { return !machineId.isEmpty() && !modelId.isEmpty(); }
};

// Which model answers, for the chat and for its sheet (ModelSheet.qml). It reads what the server offers, keeps the choice of every tab
// (a new conversation starts on the person's default; an opened one shows its own model), the favourites of this computer, the models
// of the person's computers, and the models of the router and of the agents. What can be chosen, and what each touch changes, is in
// modelrules.h; the same rules as the web's.
class ModelPicker : public QObject {
    Q_OBJECT
    // "idle" | "loading" | "ready" | "off" (no provider connected) | "error"
    Q_PROPERTY(QString status READ status NOTIFY changed)
    // Why there is no list: off, loading or failed; empty when there is one.
    Q_PROPERTY(QString statusText READ statusText NOTIFY changed)
    // The model of the conversation in front, for the chip: {name, mark, effort, note}; {} without one.
    Q_PROPERTY(QVariantMap current READ current NOTIFY currentChanged)

    Q_PROPERTY(bool open READ isOpen NOTIFY openChanged)
    // {key, title, name, icon, menu}
    Q_PROPERTY(QVariantMap target READ target NOTIFY targetChanged)
    // {name, mark, note}
    Q_PROPERTY(QVariantMap subtitle READ subtitle NOTIFY subtitleChanged)
    // [{id, name, count, mark}]: the favourites, the computer and the providers connected.
    Q_PROPERTY(QVariantList strip READ strip NOTIFY stripChanged)
    Q_PROPERTY(QString block READ block NOTIFY blockChanged)
    // The rows of the tab in front, or the ones of it the search finds: `row` is {id, type: "follow" | "head" | "text" | "model" | "computer", name, ...}.
    Q_PROPERTY(QObject *rows READ rowsObject CONSTANT)
    Q_PROPERTY(QString query READ query WRITE setQuery NOTIFY queryChanged)
    Q_PROPERTY(bool searching READ searching NOTIFY queryChanged)
    Q_PROPERTY(int found READ found NOTIFY queryChanged)
    Q_PROPERTY(int total READ total NOTIFY stripChanged)
    // {kind: "text" | "think" | "steps", text, on, levels: [{id, name}], chosen}
    Q_PROPERTY(QVariantMap effort READ effort NOTIFY effortChanged)
    // [{id, label, hint, on}]
    Q_PROPERTY(QVariantList switches READ switches NOTIFY effortChanged)
    // The last write of the target's model failed.
    Q_PROPERTY(bool unsaved READ unsaved NOTIFY targetChanged)
    // [{key, name, when, icon, mark, modelName, first (of its group)}], and "loading" | "failed" | "ready"
    Q_PROPERTY(QVariantList menu READ menu NOTIFY menuChanged)
    Q_PROPERTY(QString menuStatus READ menuStatus NOTIFY menuChanged)

public:
    ModelPicker(ApiClient *api, Session *session, QObject *parent = nullptr);
    // Where the favourites are kept (main.cpp and the test Harness); without one they last until the app closes.
    void setSettings(QSettings *settings);

    // ---- The choice of each tab, for the chat ----
    void setFront(const QString &tab);
    void forget(const QString &tab);
    // The choice as a request carries it; not valid when there is none (the server then uses its own).
    ModelChoice sent(const QString &tab) const;
    ComputerTarget computerOf(const QString &tab) const { return m_states.value(tab).computer; }
    // The conversation of the tab is a computer's, and no model of the list was picked since: `computerOf` says which model answers
    // it, not valid while it is not known or when that computer cannot.
    bool onComputer(const QString &tab) const { return m_states.value(tab).onComputer; }
    void useComputer(const QString &tab, const ComputerTarget &target);
    // The conversation of the tab was read: its model, or the one of its computer, is what shows.
    void showConversation(const QString &tab, const RequestDto &request);
    // The conversation of the tab was left for a new one: the choice stays, the computer's model does not.
    void leaveComputer(const QString &tab);
    // `/claude`, `/openai`, `/openrouter`: false when the person does not have that provider.
    bool chooseProvider(const QString &tab, const QString &provider);
    // Runs `then` when the options were read (or could not be), at once when they already were. `again`: asks the server once more when
    // it had no provider.
    void whenRead(std::function<void()> then, bool again = false);
    const ModelOptions &options() const { return m_options; }
    // "Now you are talking to X (Y)..."
    QString enteredText(const QString &tab) const;
    QString offText() const { return ModelRules::chatOffText(m_free); }
    // The model route answered that there is no provider.
    void noteOff();

    // ---- For the window ----
    QString status() const { return m_status; }
    QString statusText() const;
    QVariantMap current() const { return m_current; }
    bool isOpen() const { return m_open; }
    QVariantMap target() const { return m_targetView; }
    QVariantMap subtitle() const { return m_subtitle; }
    QVariantList strip() const { return m_strip; }
    QString block() const { return m_block; }
    QObject *rowsObject() { return &m_rows; }
    const QVariantList &rows() const { return m_rows.rows(); }
    QString query() const { return m_query; }
    void setQuery(const QString &query);
    bool searching() const { return !m_query.trimmed().isEmpty(); }
    int found() const { return m_found; }
    int total() const { return m_total; }
    QVariantMap effort() const { return m_effort; }
    QVariantList switches() const { return m_switches; }
    bool unsaved() const { return m_unsaved.contains(m_target); }
    QVariantList menu() const { return m_menu; }
    QString menuStatus() const { return m_menuStatus; }

    Q_INVOKABLE void read(); // the options, again
    Q_INVOKABLE void show();
    Q_INVOKABLE void close();
    Q_INVOKABLE void selectTarget(const QString &key);
    Q_INVOKABLE void readAgents();
    Q_INVOKABLE void showBlock(const QString &id);
    Q_INVOKABLE void pickModel(const QString &modelId);
    // Enter in the search: the first result.
    Q_INVOKABLE void pickFirst();
    Q_INVOKABLE void pickConnection(const QString &provider);
    Q_INVOKABLE void pickComputer(const QString &machineId, const QString &modelId);
    // "Same as the conversation" (or "The app's model").
    Q_INVOKABLE void follow();
    Q_INVOKABLE void toggleFavorite(const QString &id);
    Q_INVOKABLE void setLevel(const QString &effort);
    Q_INVOKABLE void setThinking(bool on);
    Q_INVOKABLE void setSwitch(const QString &id, bool on);

signals:
    void changed();
    void currentChanged();
    void openChanged();
    void targetChanged();
    void subtitleChanged();
    void stripChanged();
    void blockChanged();
    void queryChanged();
    void effortChanged();
    void menuChanged();
    // A model was picked: the list shows its row (it may be out of sight after a search).
    void revealRequested(const QString &rowId);

private:
    struct State {
        ModelChoice asked;
        ModelRules::Memory memory;
        // Where the choice came from says what new options do to it: the default follows the server's; the person's is checked against
        // them; a conversation's stays as it is (a key gone is the server's refusal, never another provider in silence).
        enum Origin { Default, Pick, Conversation } origin = Default;
        QMap<QString, QString> models; // the last model of each provider
        ComputerTarget computer;
        // A conversation of a computer. Until the computers are read its model is known by name only (`awaited`).
        bool onComputer = false;
        QString machineId, machineModel;
        bool awaited = false;
    };

    State &state(const QString &tab);
    ModelRules::Picked viewed() const; // what the target asks for
    ModelChoice stored(const QString &target) const;
    ModelRules::Target targetOf(const QString &key) const;
    ModelRules::Followed followed() const;
    void apply(const ModelRules::Picked &picked);
    void save(const QString &target, const ModelChoice &model);
    void write(const QString &target, const ModelChoice &model);
    void readMachines();
    void findComputers();
    void sessionChanged();
    void refresh();
    void openAtChosen();
    // A result was picked: the tab comes back whole, at its row (`row`: the id of it without the tab).
    void leaveSearch(const QString &row);
    QVariantMap modelRow(const QString &block, const ModelRules::Entry &entry, const ModelChoice &asked) const;
    QVariantMap computerRow(const QString &block, const ModelRules::ComputerRow &row) const;

    ApiClient *m_api;
    Session *m_session;
    QSettings *m_settings = nullptr;

    QString m_status = "idle";
    ModelOptions m_options;
    FreeUsage m_free;
    bool m_reading = false;
    QList<std::function<void()>> m_waiting;
    int m_generation = 0; // of the signed-in person: an answer of another one is dropped

    QHash<QString, State> m_states;
    QString m_front;
    QStringList m_favorites;
    MachineList m_machines;

    std::optional<PersonAgents> m_agents;
    QString m_menuStatus = "loading";
    QHash<QString, ModelRules::Memory> m_memories; // by target, but the conversation's
    QHash<QString, ModelChoice> m_confirmed;       // what the server holds of each target
    QHash<QString, std::optional<ModelChoice>> m_writing; // in flight, with what comes after it
    QSet<QString> m_unsaved;

    bool m_open = false;
    QString m_target = "conversation";
    QString m_block;
    QString m_query;
    int m_found = 0;
    int m_total = 0;
    KeyedRows m_rows;
    QVariantMap m_current, m_targetView, m_subtitle, m_effort;
    QVariantList m_strip, m_switches, m_menu;
};
