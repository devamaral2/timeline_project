#include "modelpicker.h"

#include "brandmarks.h"

using namespace ModelRules;

namespace {

const QString kConversation = QStringLiteral("conversation");
const QString kRouter = QStringLiteral("router");
const QString kFavoritesKey = QStringLiteral("modelFavorites");

template <typename T>
bool assign(T &member, const T &value) {
    if (member == value)
        return false;
    member = value;
    return true;
}

} // namespace

ModelPicker::ModelPicker(ApiClient *api, Session *session, QObject *parent) : QObject(parent), m_api(api), m_session(session) {
    connect(m_session, &Session::stateChanged, this, &ModelPicker::sessionChanged);
    if (m_session->state() == "signedIn")
        read();
}

void ModelPicker::setSettings(QSettings *settings) {
    m_settings = settings;
    m_favorites = settings ? settings->value(kFavoritesKey).toStringList() : QStringList();
    refresh();
}

void ModelPicker::sessionChanged() {
    if (m_session->state() == "signedIn") {
        if (m_status == "idle")
            read();
        return;
    }
    if (m_session->state() != "signedOut" || m_status == "idle")
        return;
    // Another person may sign in: nothing of this one stays.
    ++m_generation;
    m_status = "idle";
    m_options = {};
    m_free = {};
    m_reading = false;
    const auto waiting = std::exchange(m_waiting, {});
    m_states.clear();
    m_machines = {};
    m_agents.reset();
    m_menuStatus = "loading";
    m_memories.clear();
    m_confirmed.clear();
    m_writing.clear();
    m_unsaved.clear();
    close();
    refresh();
    emit changed();
    for (const auto &then : waiting)
        then(); // the request itself finds that nobody is signed in
}

// ---- Reading ----

void ModelPicker::read() {
    if (m_reading || m_session->state() != "signedIn")
        return;
    m_reading = true;
    if (m_status != "ready")
        m_status = "loading";
    emit changed();
    m_api->modelOptions([this, generation = m_generation](const ApiReply<ModelOptions> &reply) {
        if (generation != m_generation)
            return;
        m_reading = false;
        const bool first = m_status != "ready";
        if (reply.ok()) {
            m_options = reply.value;
            m_free = m_options.free;
            m_status = "ready";
            for (State &state : m_states)
                if (state.origin != State::Conversation)
                    state.asked = state.origin == State::Pick ? resolveSelection(m_options, state.asked) : m_options.defaults;
        } else if (reply.error.kind == ApiError::NotFound || reply.error.kind == ApiError::Forbidden) {
            noteOff();
        } else if (m_status != "ready") {
            m_status = "error";
        }
        refresh();
        if (first && m_open)
            openAtChosen(); // the sheet was waiting for them
        emit changed();
        const auto waiting = std::exchange(m_waiting, {});
        for (const auto &then : waiting)
            then();
    });
}

void ModelPicker::noteOff() {
    m_status = "off";
    m_options = {};
    m_free = {};
    // The answer does not say whether the free use ran out.
    m_api->freeUsage([this, generation = m_generation](const ApiReply<FreeUsage> &reply) {
        if (generation != m_generation || !reply.ok() || m_status != "off")
            return;
        m_free = reply.value;
        emit changed();
    });
    refresh();
    emit changed();
}

void ModelPicker::whenRead(std::function<void()> then, bool again) {
    if (m_status == "idle" || m_status == "error" || (again && m_status == "off"))
        read();
    if (m_reading && m_status != "ready")
        m_waiting << std::move(then);
    else
        then();
}

void ModelPicker::readMachines() {
    if (m_session->state() != "signedIn")
        return;
    m_api->listMachines([this, generation = m_generation](const ApiReply<MachineList> &reply) {
        if (generation != m_generation || !reply.ok()) // without them the sheet has no such tab, and goes on
            return;
        m_machines = reply.value;
        findComputers();
        refresh();
        emit changed();
    });
}

// The conversations of a computer know the name of the model that answered; the message carries its id.
void ModelPicker::findComputers() {
    for (State &state : m_states) {
        if (!state.awaited)
            continue;
        state.awaited = false;
        for (const MachineInfo &machine : std::as_const(m_machines.machines))
            if (machine.id == state.machineId && machine.online)
                for (const MachineModelInfo &model : machine.models)
                    if (model.state == "ready" && model.name == state.machineModel)
                        state.computer = {machine.id, model.id, model.name};
    }
}

void ModelPicker::readAgents() {
    if (m_session->state() != "signedIn")
        return;
    if (!m_agents)
        m_menuStatus = "loading";
    refresh();
    m_api->personAgents([this, generation = m_generation](const ApiReply<PersonAgents> &reply) {
        if (generation != m_generation)
            return;
        if (!reply.ok()) {
            if (!m_agents)
                m_menuStatus = "failed";
            refresh();
            return;
        }
        const std::optional<PersonAgents> before = m_agents;
        m_agents = reply.value;
        m_menuStatus = "ready";
        m_confirmed.insert(kRouter, m_agents->router);
        for (PersonAgent &agent : m_agents->agents)
            m_confirmed.insert(agent.id, agent.model);
        // What was chosen while this was being read is worth more than it.
        if (before) {
            if (m_writing.contains(kRouter))
                m_agents->router = before->router;
            for (PersonAgent &agent : m_agents->agents)
                for (const PersonAgent &known : before->agents)
                    if (known.id == agent.id && m_writing.contains(agent.id))
                        agent.model = known.model;
        }
        m_unsaved.clear();
        refresh();
        emit targetChanged();
    });
}

// ---- The choice of each tab ----

ModelPicker::State &ModelPicker::state(const QString &tab) {
    auto it = m_states.find(tab);
    if (it == m_states.end()) {
        State created;
        created.asked = m_options.defaults;
        it = m_states.insert(tab, created);
    }
    return *it;
}

void ModelPicker::setFront(const QString &tab) {
    if (!tab.isEmpty())
        state(tab);
    if (m_front == tab)
        return;
    m_front = tab;
    close();
    refresh();
}

void ModelPicker::forget(const QString &tab) {
    m_states.remove(tab);
}

ModelChoice ModelPicker::sent(const QString &tab) const {
    const State state = m_states.value(tab);
    return m_options.isValid() && state.asked.isValid() ? sentSelection(state.asked, m_options.companies, state.memory) : ModelChoice();
}

void ModelPicker::showConversation(const QString &tab, const RequestDto &request) {
    State &now = state(tab);
    if (request.route == "local") {
        now = State();
        now.asked = m_options.defaults;
        now.onComputer = true;
        now.machineModel = request.localModel;
        if (!request.machineId.isEmpty() && request.machineOnline && request.localProgram == "local-model") {
            now.machineId = request.machineId;
            now.awaited = true;
            readMachines();
        }
    } else if (!request.model.isValid()) {
        now = State();
        now.asked = m_options.defaults;
    } else {
        // A conversation keeps what was in effect in the request. When it is what the choice sends already, what was asked stays.
        if (request.model != sent(tab)) {
            now = State();
            now.asked = request.model;
            now.models.insert(request.model.provider, request.model.model);
        }
        now.origin = State::Conversation;
        now.computer = {};
        now.onComputer = false;
    }
    refresh();
    emit changed();
}

void ModelPicker::leaveComputer(const QString &tab) {
    State &now = state(tab);
    now.computer = {};
    now.onComputer = false;
    now.awaited = false;
    refresh();
    emit changed();
}

void ModelPicker::useComputer(const QString &tab, const ComputerTarget &target) {
    state(tab).computer = target;
    refresh();
    emit changed();
}

bool ModelPicker::chooseProvider(const QString &tab, const QString &provider) {
    State &now = state(tab);
    const QString model = providerModel(m_options.companies, provider, now.models.value(provider));
    if (model.isEmpty())
        return false;
    now.asked.provider = provider;
    now.asked.model = model;
    now.origin = State::Pick;
    now.models.insert(provider, model);
    now.computer = {};
    now.onComputer = false;
    now.awaited = false;
    refresh();
    emit changed();
    return true;
}

QString ModelPicker::enteredText(const QString &tab) const {
    const ModelChoice choice = sent(tab);
    const Found found = findChoice(m_options.companies, choice);
    return tr("Now you are talking to %1 (%2). Write /app to go back to the agenda's assistant.")
        .arg(found ? found.model->name : choice.model, found ? found.connection->name : choice.provider);
}

QString ModelPicker::statusText() const {
    if (m_status == "off")
        return offText();
    if (m_status == "error")
        return tr("Could not load the models.");
    return m_status == "ready" ? QString() : tr("Loading the models…");
}

// ---- The sheet ----

void ModelPicker::show() {
    if (m_open || m_front.isEmpty())
        return;
    m_open = true;
    m_target = kConversation;
    m_query.clear();
    refresh();
    openAtChosen();
    emit openChanged();
    emit queryChanged();
    emit targetChanged();
    // What the server and the computers offer now; until it comes, what was read before shows.
    read();
    readMachines();
    readAgents();
}

void ModelPicker::close() {
    if (!m_open)
        return;
    m_open = false;
    emit openChanged();
}

void ModelPicker::openAtChosen() {
    const State now = m_states.value(m_front);
    const Picked view = viewed();
    std::optional<bool> computer;
    if (m_target == kConversation && now.computer.isValid())
        computer = m_favorites.contains(computerFavoriteId(now.computer.machineId, now.computer.modelId));
    const Companies companies = allowedCompanies(m_options.companies, targetOf(m_target).kind, m_agents ? m_agents->privateProviders : QStringList());
    m_block = openingBlock(modelBlocks(companies, m_favorites), view.asked, computer);
    refresh();
    emit blockChanged();
    if (computer)
        emit revealRequested(m_block + '|' + now.computer.machineId + '|' + now.computer.modelId);
    else if (const Found found = findChoice(companies, view.asked))
        emit revealRequested(m_block + '|' + found.model->id);
}

void ModelPicker::selectTarget(const QString &key) {
    if (key == m_target)
        return;
    m_target = key;
    m_query.clear();
    emit queryChanged();
    openAtChosen();
    emit targetChanged();
}

void ModelPicker::showBlock(const QString &id) {
    if (!assign(m_block, id))
        return;
    refresh();
    emit blockChanged();
}

void ModelPicker::setQuery(const QString &query) {
    if (!assign(m_query, query))
        return;
    refresh();
    emit queryChanged();
}

Target ModelPicker::targetOf(const QString &key) const {
    if (key == kRouter)
        return {kRouter, "router", tr("Router"), "router", {}};
    if (m_agents)
        for (const PersonAgent &agent : m_agents->agents)
            if (agent.id == key)
                return {agent.id, agentKind(agent.kind), agent.name, agent.icon, agent.origin};
    return {kConversation, "conversation", tr("Conversation"), "conversation", {}};
}

ModelChoice ModelPicker::stored(const QString &target) const {
    if (m_agents) {
        if (target == kRouter)
            return m_agents->router;
        for (const PersonAgent &agent : m_agents->agents)
            if (agent.id == target)
                return agent.model;
    }
    return {};
}

Picked ModelPicker::viewed() const {
    if (m_target == kConversation) {
        const State now = m_states.value(m_front);
        // With a model of a computer in the conversation, the one of the list has no mark.
        return {now.computer.isValid() || now.onComputer ? ModelChoice() : now.asked, now.memory};
    }
    return storedView(stored(m_target), m_options.companies, m_memories.value(m_target));
}

Followed ModelPicker::followed() const {
    return {sent(m_front), m_options.companies};
}

void ModelPicker::apply(const Picked &picked) {
    if (m_target == kConversation) {
        if (!picked.asked.isValid())
            return;
        State &now = state(m_front);
        now.asked = picked.asked;
        now.memory = picked.memory;
        now.models.insert(picked.asked.provider, picked.asked.model);
        now.origin = State::Pick;
        now.computer = {};
        now.onComputer = false;
        now.awaited = false;
        refresh();
        emit changed();
        return;
    }
    Memory memory = picked.memory;
    if (picked.asked.isValid())
        memory.effort = picked.asked.effort;
    m_memories.insert(m_target, memory);
    const ModelChoice sent = picked.asked.isValid() ? sentSelection(picked.asked, m_options.companies, picked.memory) : ModelChoice();
    if (sent != stored(m_target))
        save(m_target, sent);
    refresh();
}

// The choice shows at once; the writes of one target go one after the other, and one that fails goes back to what the server holds.
void ModelPicker::save(const QString &target, const ModelChoice &model) {
    if (!m_agents)
        return;
    if (target == kRouter)
        m_agents->router = model;
    for (PersonAgent &agent : m_agents->agents)
        if (agent.id == target)
            agent.model = model;
    if (m_unsaved.remove(target))
        emit targetChanged();
    if (m_writing.contains(target))
        m_writing[target] = model;
    else
        write(target, model);
}

void ModelPicker::write(const QString &target, const ModelChoice &model) {
    m_writing.insert(target, std::nullopt);
    const auto done = [this, target, model, generation = m_generation](const ApiReply<Unit> &reply) {
        if (generation != m_generation)
            return;
        const std::optional<ModelChoice> next = m_writing.take(target);
        if (reply.ok())
            m_confirmed.insert(target, model);
        if (next) {
            write(target, *next);
            return;
        }
        if (reply.ok() || !m_agents)
            return;
        const ModelChoice held = m_confirmed.value(target);
        if (target == kRouter)
            m_agents->router = held;
        for (PersonAgent &agent : m_agents->agents)
            if (agent.id == target)
                agent.model = held;
        m_unsaved.insert(target);
        refresh();
        emit targetChanged();
    };
    if (target == kRouter)
        m_api->setRouterModel(model, done);
    else
        m_api->setAgentModel(target, model, done);
}

void ModelPicker::pickModel(const QString &modelId) {
    const Companies companies = allowedCompanies(m_options.companies, targetOf(m_target).kind, m_agents ? m_agents->privateProviders : QStringList());
    const CompanyModel *model = findModel(companies, modelId);
    if (!model)
        return;
    Picked view = viewed();
    // In the tab of a provider the choice is through it, and it is the connection asked from then on.
    if (m_block != kFavoritesBlock && m_block != kComputerBlock)
        view.memory.provider = m_block;
    const auto picked = chooseEntry(view.asked, *model, companies, view.memory);
    if (picked)
        apply(*picked);
    leaveSearch(modelId);
}

void ModelPicker::leaveSearch(const QString &row) {
    if (!searching())
        return;
    setQuery({});
    emit revealRequested(m_block + '|' + row);
}

void ModelPicker::pickFirst() {
    if (!searching() || m_found == 0)
        return;
    const QVariantMap first = m_rows.rows().first().toMap();
    if (first.value("type") == "computer")
        pickComputer(first.value("machineId").toString(), first.value("modelId").toString());
    else
        pickModel(first.value("modelId").toString());
}

void ModelPicker::pickConnection(const QString &provider) {
    const Picked view = viewed();
    if (const Found found = findChoice(m_options.companies, view.asked))
        for (const ModelConnection &connection : found.model->connections)
            if (connection.provider == provider) {
                apply(chooseConnection(view.asked, connection, m_options.companies, view.memory));
                return;
            }
}

void ModelPicker::pickComputer(const QString &machineId, const QString &modelId) {
    if (m_target != kConversation)
        return;
    for (const ComputerRow &row : computerGroup(m_machines, true).rows)
        if (row.selectable && row.machineId == machineId && row.modelId == modelId) {
            useComputer(m_front, {machineId, modelId, row.name});
            leaveSearch(row.key);
            return;
        }
}

void ModelPicker::follow() {
    if (m_target != kConversation)
        apply({ModelChoice(), viewed().memory});
}

void ModelPicker::toggleFavorite(const QString &id) {
    m_favorites = ModelRules::toggleFavorite(m_favorites, id);
    if (m_settings)
        m_settings->setValue(kFavoritesKey, m_favorites);
    refresh();
}

void ModelPicker::setLevel(const QString &effort) {
    if (const Picked view = viewed(); view.asked.isValid())
        apply(chooseLevel(view.asked, effort, view.memory));
}

void ModelPicker::setThinking(bool on) {
    const Picked view = viewed();
    if (const Found found = findChoice(m_options.companies, view.asked))
        apply(chooseThinking(view.asked, found.model->id, on, view.memory));
}

void ModelPicker::setSwitch(const QString &id, bool on) {
    if (const Picked view = viewed(); view.asked.isValid())
        apply(chooseSwitch(view.asked, id, on, view.memory));
}

// ---- What the window draws ----

QVariantMap ModelPicker::modelRow(const QString &block, const Entry &entry, const ModelChoice &asked) const {
    const bool chosen = isChosen(entry.model, asked);
    QVariantList connections;
    QString note;
    for (const ModelConnection &connection : entry.model.connections) {
        if (note.isEmpty())
            note = freeRowNote(m_free, connection);
        if (chosen && entry.model.connections.size() > 1)
            connections << QVariantMap{{"provider", connection.provider},
                                       {"name", connection.name},
                                       {"mark", BrandMarks::provider(connection.provider)},
                                       {"chosen", asked.provider == connection.provider && asked.model == connection.model}};
    }
    return {{"id", block + '|' + entry.model.id},
            {"type", "model"},
            {"modelId", entry.model.id},
            {"name", entry.model.name},
            {"mark", BrandMarks::company(entry.companyId)},
            {"note", note},
            {"chosen", chosen},
            {"pinned", isPinned(entry.model)},
            {"star", entry.model.id},
            {"favorite", m_favorites.contains(entry.model.id)},
            {"connections", connections}};
}

QVariantMap ModelPicker::computerRow(const QString &block, const ComputerRow &row) const {
    const ComputerTarget chosen = m_target == kConversation ? m_states.value(m_front).computer : ComputerTarget();
    return {{"id", block + '|' + row.key},
            {"type", "computer"},
            {"machineId", row.machineId},
            {"modelId", row.modelId},
            {"name", row.name},
            {"mark", BrandMarks::company(row.companyId)},
            {"note", row.detail},
            {"reason", row.reason},
            {"selectable", row.selectable},
            {"chosen", chosen.isValid() && chosen.machineId == row.machineId && chosen.modelId == row.modelId},
            {"star", row.favoriteId},
            {"favorite", !row.favoriteId.isEmpty() && m_favorites.contains(row.favoriteId)},
            {"connections", QVariantList()}};
}

void ModelPicker::refresh() {
    // The chip of the conversation in front.
    const State front = m_states.value(m_front);
    QVariantMap current;
    if (front.computer.isValid()) {
        QString company;
        for (const MachineInfo &machine : std::as_const(m_machines.machines))
            for (const MachineModelInfo &model : machine.models)
                if (machine.id == front.computer.machineId && model.id == front.computer.modelId)
                    company = model.companyId;
        current = {{"name", front.computer.name}, {"mark", BrandMarks::company(company)}, {"effort", QString()}, {"note", tr("On your computer")}};
    } else if (front.onComputer) {
        current = {{"name", front.machineModel}, {"mark", BrandMarks::company({})}, {"effort", QString()}, {"note", tr("On your computer")}};
    } else if (const ModelChoice choice = sent(m_front); choice.isValid()) {
        const Subtitle subtitle = pickerSubtitle(kConversation, choice, m_options.companies, {});
        const Found found = findChoice(m_options.companies, choice);
        const bool levels = found && orderedEfforts(found.connection->efforts).size() > 1;
        current = {{"name", subtitle.name},
                   {"mark", BrandMarks::company(subtitle.company)},
                   {"effort", levels ? effortLabel(choice.effort) : QString()},
                   {"note", subtitle.note}};
    }
    if (assign(m_current, current))
        emit currentChanged();
    if (!m_open)
        return;

    // The agent chosen in the menu may be gone.
    const Target target = targetOf(m_target);
    m_target = target.key;
    const Picked view = viewed();
    const bool conversation = target.kind == "conversation";
    const Companies companies = allowedCompanies(m_options.companies, target.kind, m_agents ? m_agents->privateProviders : QStringList());
    if (assign(m_targetView, QVariantMap{{"key", target.key}, {"title", pickerTitle(target)}, {"name", target.name}, {"icon", target.icon}}))
        emit targetChanged();

    Subtitle subtitle = pickerSubtitle(target.kind, view.asked, companies, followed());
    if (conversation && front.computer.isValid())
        subtitle = {{}, front.computer.name, tr("On your computer")};
    const QVariantMap subtitleView{{"name", subtitle.name},
                                   {"mark", conversation && front.computer.isValid() ? current.value("mark").toString()
                                            : subtitle.company.isEmpty()             ? QString()
                                                                                     : BrandMarks::company(subtitle.company)},
                                   {"note", subtitle.note}};
    if (assign(m_subtitle, subtitleView))
        emit subtitleChanged();

    // The tabs: the favourites, the computer right after them, and the providers.
    const QList<Block> blocks = modelBlocks(companies, m_favorites);
    const ComputerGroup computers = computerGroup(m_machines, conversation);
    const QList<ComputerRow> starred = favoriteComputerRows(computers, m_favorites);
    QVariantList strip;
    for (const Block &block : blocks) {
        const bool favorites = block.id == kFavoritesBlock;
        strip << QVariantMap{{"id", block.id},
                             {"name", block.name},
                             {"count", int(block.rows.size() + (favorites ? starred.size() : 0))},
                             {"mark", favorites ? QString() : BrandMarks::provider(block.id)}};
        if (favorites && !computers.rows.isEmpty())
            strip << QVariantMap{{"id", kComputerBlock}, {"name", tr("Computer")}, {"count", int(computers.rows.size())}, {"mark", QString()}};
    }
    const bool stripMoved = assign(m_strip, strip);
    // A tab that is gone gives its place to the one the sheet opens at.
    const bool shown = std::any_of(strip.begin(), strip.end(), [this](const QVariant &item) { return item.toMap().value("id") == m_block; });
    if (!shown && assign(m_block, openingBlock(blocks, view.asked)))
        emit blockChanged();
    int total = 0;
    for (const QVariant &item : std::as_const(m_strip))
        if (item.toMap().value("id") == m_block)
            total = item.toMap().value("count").toInt();
    if (assign(m_total, total) || stripMoved)
        emit stripChanged();

    QVariantList rows;
    if (searching()) {
        // Only what the tab in front has; the strip stays, to look for the same text in another one.
        for (const Block &block : blocks)
            if (block.id == m_block)
                for (const Entry &entry : searchModels(block.rows, m_favorites, m_query))
                    rows << modelRow("results", entry, view.asked);
        const QList<ComputerRow> local = m_block == kComputerBlock ? computers.rows : m_block == kFavoritesBlock ? starred : QList<ComputerRow>();
        for (const ComputerRow &row : searchComputerRows(local, m_query))
            rows << computerRow("results", row);
        const int found = int(rows.size());
        if (rows.isEmpty())
            rows << QVariantMap{{"id", "none"}, {"type", "text"}, {"name", tr("No model with that name.")}};
        if (assign(m_found, found))
            emit queryChanged();
    } else {
        m_found = 0;
        if (!conversation)
            rows << QVariantMap{{"id", "follow"},
                                {"type", "follow"},
                                {"name", isRestricted(target.kind) ? tr("The app's model") : tr("Same as the conversation")},
                                {"chosen", !view.asked.isValid()}};
        if (m_block == kComputerBlock) {
            rows << QVariantMap{{"id", "head|" + m_block}, {"type", "head"}, {"name", computers.title}, {"count", int(computers.rows.size())}}
                 << QVariantMap{{"id", "about"}, {"type", "text"}, {"name", computers.explanation}};
            for (const ComputerRow &row : computers.rows)
                rows << computerRow(m_block, row);
        }
        for (const Block &block : blocks) {
            if (block.id != m_block)
                continue;
            const bool favorites = block.id == kFavoritesBlock;
            const int count = int(block.rows.size() + (favorites ? starred.size() : 0));
            rows << QVariantMap{{"id", "head|" + block.id}, {"type", "head"}, {"name", block.name}, {"count", count}};
            if (favorites && count == 0)
                rows << QVariantMap{{"id", "empty"},
                                    {"type", "text"},
                                    {"name", tr("No favorite yet. Touch the star of a model for it to show here.")}};
            for (const Entry &entry : block.rows)
                rows << modelRow(block.id, entry, view.asked);
            if (favorites)
                for (const ComputerRow &row : starred)
                    rows << computerRow(block.id, row);
        }
    }
    m_rows.setRows(rows);

    const EffortControl control = conversation && front.computer.isValid()
                                      ? EffortControl{"text", tr("Text only, without files or tools."), false, {}, {}}
                                      : effortControl(target.kind, view.asked, companies, view.memory, followed());
    QVariantList levels;
    for (const QString &level : control.levels)
        levels << QVariantMap{{"id", level}, {"name", effortLabel(level)}};
    QVariantList switches;
    for (const Switch &item : pickerSwitches(target.kind, view.asked, companies))
        switches << QVariantMap{{"id", item.id}, {"label", item.label}, {"hint", item.hint}, {"on", item.on}};
    const bool effortMoved = assign(m_effort, QVariantMap{{"kind", control.kind},
                                                          {"text", control.text},
                                                          {"on", control.on},
                                                          {"levels", levels},
                                                          {"chosen", control.chosen}});
    if (assign(m_switches, switches) || effortMoved)
        emit effortChanged();

    // The menu: the conversation; the router and who answers requests; who works behind.
    QVariantList menu;
    const auto item = [this, &menu](const Target &entry, const QString &when, const ModelChoice &asked, bool first) {
        const Found found = findChoice(m_options.companies, asked);
        menu << QVariantMap{{"key", entry.key},
                            {"name", entry.name},
                            {"when", when},
                            {"icon", entry.icon},
                            {"mark", found ? BrandMarks::company(found.company->id) : QString()},
                            {"modelName", found                       ? found.model->name
                                          : asked.isValid()           ? asked.model
                                          : isRestricted(entry.kind) ? tr("The app's model")
                                                                      : tr("Same as the conversation")},
                            {"first", first}};
    };
    item(targetOf(kConversation), tr("Answers in the chat"), sent(m_front), false);
    if (m_agents) {
        item(targetOf(kRouter), tr("Chooses who does each request"), m_agents->router, true);
        for (const bool receivers : {true, false}) {
            bool first = !receivers;
            for (const PersonAgent &agent : std::as_const(m_agents->agents))
                if ((agent.kind == "receiver") == receivers) {
                    item(targetOf(agent.id), agent.when, agent.model, first);
                    first = false;
                }
        }
    }
    assign(m_menu, menu);
    emit menuChanged();
}
