#include "inspector.h"

#include <QFileInfo>
#include <QPointer>
#include <QSet>
#include <algorithm>

namespace {

// The value of the first field with this label, case-insensitively.
bool fieldOf(const QVariantList &fields, const QString &label, QString *value) {
    for (const QVariant &field : fields) {
        const QVariantMap map = field.toMap();
        if (map.value("label").toString().compare(label, Qt::CaseInsensitive) == 0) {
            *value = map.value("value").toString();
            return true;
        }
    }
    return false;
}

// A usage figure of a turn: from the trace's fields, else from the entry that
// carries them (the final answer entry), the newest first.
bool usageField(const QVariantMap &turn, const QString &label, QString *value) {
    const QVariantMap trace = turn.value("trace").toMap();
    if (fieldOf(trace.value("fields").toList(), label, value))
        return true;
    const QVariantList entries = trace.value("entries").toList();
    for (auto it = entries.crbegin(); it != entries.crend(); ++it)
        if (fieldOf(it->toMap().value("fields").toList(), label, value))
            return true;
    return false;
}

} // namespace

qint64 Inspector::parseCount(const QString &text) {
    QString digits;
    for (const QChar ch : text)
        if (ch.isDigit())
            digits += ch;
    return digits.toLongLong();
}

qint64 Inspector::contextWindow(const QString &model) {
    const QString name = model.toLower();
    if (name.contains("gemini"))
        return 1000000;
    if (name.startsWith("gpt-"))
        return 400000;
    return kDefaultWindow;
}

QVariantList Inspector::artifactsOf(const QVariantList &turns) {
    QVariantList list;
    QHash<QString, int> index;
    for (const QVariant &turn : turns)
        for (const QVariant &entity : turn.toMap().value("entities").toList()) {
            const QVariantMap map = entity.toMap();
            if (map.value("kind").toString() != "artifact")
                continue;
            const QString id = map.value("id").toString();
            const QVariantMap row{{"id", id},
                                  {"name", map.value("name")},
                                  {"type", map.value("artifactType")},
                                  {"operation", map.value("operation")}};
            if (index.contains(id))
                list[index.value(id)] = row;
            else {
                index.insert(id, int(list.size()));
                list << row;
            }
        }
    return list;
}

QVariantList Inspector::subagentsOf(const QVariantList &turns) {
    QVariantList list;
    for (const QVariant &turnValue : turns) {
        const QVariantMap turn = turnValue.toMap();
        const QString turnId = turn.value("id").toString();
        for (const QVariant &entryValue : turn.value("trace").toMap().value("entries").toList()) {
            const QVariantMap entry = entryValue.toMap();
            if (entry.value("kind").toString() != "agent")
                continue;
            // The goal is the first line of the summary; the entry's label
            // ("Subagente") says what it is.
            const QString goal = entry.value("summary").toString().section('\n', 0, 0).trimmed();
            const QString status = entry.value("status").toString();
            list << QVariantMap{{"id", turnId + ":" + entry.value("id").toString()},
                                {"kind", "agent"},
                                {"name", goal.isEmpty() ? entry.value("label").toString() : goal},
                                {"role", entry.value("label")},
                                {"model", entry.value("source")},
                                {"status", status},
                                {"running", status == "running"},
                                {"durationMs", entry.value("durationMs", -1)}};
        }
        for (const QVariant &stepValue : turn.value("steps").toList()) {
            const QVariantMap step = stepValue.toMap();
            const QString status = step.value("status").toString();
            list << QVariantMap{{"id", turnId + ":" + step.value("id").toString()},
                                {"kind", "step"},
                                {"name", step.value("label")},
                                {"role", step.value("agent")},
                                {"model", QString()},
                                {"status", status},
                                {"running", status == "running"},
                                {"durationMs", -1}};
        }
    }
    return list;
}

int Inspector::runningCount(const QVariantList &subagents) {
    return int(std::count_if(subagents.begin(), subagents.end(),
                             [](const QVariant &value) { return value.toMap().value("running").toBool(); }));
}

QVariantMap Inspector::contextOf(const QVariantList &turns) {
    for (auto it = turns.crbegin(); it != turns.crend(); ++it) {
        const QVariantMap turn = it->toMap();
        if (turn.value("open").toBool())
            continue;
        QString text;
        if (!usageField(turn, "Tokens de entrada", &text))
            continue;
        const qint64 input = parseCount(text);
        QString other;
        const qint64 cacheRead = usageField(turn, "Tokens lidos do cache", &other) ? parseCount(other) : 0;
        const qint64 output = usageField(turn, "Tokens de saída", &other) ? parseCount(other) : 0;
        QString model = turn.value("answeredBy").toMap().value("model").toString();
        if (model.isEmpty() && usageField(turn, "Modelo", &other))
            model = other;
        const qint64 window = contextWindow(model);
        const qint64 used = input + cacheRead;
        const int percent = int(std::min<qint64>(100, (used * 100 + window / 2) / window));
        return {{"known", true},         {"percent", percent}, {"input", input},   {"cacheRead", cacheRead},
                {"output", output},      {"used", used},       {"window", window}, {"model", model}};
    }
    return {{"known", false}, {"percent", -1}};
}

QVariantMap Inspector::claudeContextOf(const ClaudeConversation::Usage &usage) {
    QVariantMap context{{"real", true},
                        {"turnCostUsd", usage.turnCostUsd},
                        {"totalCostUsd", usage.totalCostUsd},
                        {"known", usage.known},
                        {"percent", -1}};
    if (!usage.known)
        return context;
    const qint64 used = usage.used();
    qint64 window = usage.contextWindow;
    const bool reported = window > 0;
    if (!reported)
        window = usage.model.contains("[1m]") || used > kDefaultWindow ? 1000000 : kDefaultWindow;
    context.insert("input", usage.input);
    context.insert("cacheRead", usage.cacheRead);
    context.insert("cacheCreation", usage.cacheCreation);
    context.insert("output", usage.output);
    context.insert("used", used);
    context.insert("window", window);
    context.insert("windowReported", reported);
    context.insert("model", usage.model);
    context.insert("percent", int(std::min<qint64>(100, (used * 100 + window / 2) / window)));
    return context;
}

Inspector::Inspector(ApiClient *api, Workspace *workspace, Chat *chat, QObject *parent)
    : QObject(parent), m_api(api), m_workspace(workspace), m_chat(chat) {
    connect(chat, &Chat::activeChanged, this, &Inspector::recompute);
    connect(workspace, &Workspace::activeConversationChanged, this, &Inspector::recompute);
    connect(workspace, &Workspace::activeClaudeSessionChanged, this, &Inspector::recompute);
    connect(workspace, &Workspace::drawerToolChanged, this, &Inspector::panelChanged);
    connect(workspace, &Workspace::artifactRequested, this, &Inspector::selectArtifact);
    recompute();
}

void Inspector::recompute() {
    const bool has = !m_chat->activeConversationId().isEmpty();
    if (has != m_hasConversation) {
        m_hasConversation = has;
        emit conversationChanged();
    }

    const QVariantMap project = m_chat->activeRequest().value("project").toMap();
    const QString id = project.value("id").toString();
    const QString name = has ? project.value("name").toString() : QString();
    const QString glyph = has ? project.value("glyph").toString() : QString();
    const int hue = has ? project.value("hue", -1).toInt() : -1;
    if (id != m_projectId || name != m_projectName || glyph != m_conversationGlyph || hue != m_conversationHue) {
        const bool idChanged = id != m_projectId;
        m_projectId = id;
        m_projectName = name;
        m_projectGlyph = m_conversationGlyph = glyph;
        m_projectHue = m_conversationHue = hue;
        emit projectChanged();
        if (idChanged) {
            // Details of another project are no use; read the new ones only
            // if the panel is open.
            if (m_workspace->drawerTool() == "project")
                loadProject();
            else
                setProjectState("idle");
        }
    }

    // A Claude Code Session in front: its folder, and its conversation's own usage.
    const QString claudeId = m_workspace->activeClaudeSessionId();
    QVariantMap claude;
    if (!claudeId.isEmpty()) {
        const QString folder = m_workspace->activeClaudeCwd();
        claude = {{"id", claudeId},
                  {"title", m_workspace->activeClaudeTitle()},
                  {"folder", folder},
                  {"folderLabel", QFileInfo(folder).fileName()}};
    }
    if (claude != m_claude) {
        m_claude = claude;
        emit claudeChanged();
    }
    ClaudeConversation *conversation = claudeId.isEmpty() ? nullptr : m_chat->claudeConversation(claudeId);
    if (conversation != m_claudeConversation) {
        if (m_claudeConversation)
            disconnect(m_claudeConversation, nullptr, this, nullptr);
        m_claudeConversation = conversation;
        // The usage can change with no turn changing (a `result` with the cost).
        if (conversation)
            connect(conversation, &ClaudeConversation::changed, this, &Inspector::recompute);
    }

    const QVariantList turns = m_chat->activeTurns();
    const QVariantList artifacts = artifactsOf(turns);
    if (artifacts != m_artifacts) {
        m_artifacts = artifacts;
        emit artifactsChanged();
        // The panel was opened before the conversation's turns arrived.
        if (m_workspace->drawerTool() == "artifacts")
            ensureArtifactSelected();
    }
    const QVariantList subagents = subagentsOf(turns);
    if (subagents != m_subagents) {
        m_subagents = subagents;
        m_running = runningCount(subagents);
        emit subagentsChanged();
    }
    const QVariantMap context = conversation ? claudeContextOf(conversation->usage()) : contextOf(turns);
    if (context != m_context) {
        m_context = context;
        emit contextChanged();
    }
}

void Inspector::panelChanged() {
    if (m_workspace->drawerTool() != "project")
        return;
    loadProjects();
    loadProject();
}

void Inspector::loadProjects() {
    QPointer<Inspector> self(this);
    m_api->listProjects([self](const ApiReply<QList<Project>> &reply) {
        if (!self || !reply.ok())
            return;
        QVariantList list;
        for (const Project &project : reply.value)
            list << project.toVariant();
        if (list != self->m_projects) {
            self->m_projects = list;
            emit self->projectsChanged();
        }
    });
}

void Inspector::setMove(const QString &state, const QString &message) {
    if (state == m_moveState && message == m_moveMessage)
        return;
    m_moveState = state;
    m_moveMessage = message;
    emit moveChanged();
}

void Inspector::moveToProject(const QString &projectId) {
    const QString conversation = m_chat->activeConversationId();
    if (conversation.isEmpty() || projectId.isEmpty() || projectId == m_projectId || m_moveState == "moving")
        return;
    setMove("moving");
    QPointer<Inspector> self(this);
    m_api->moveConversationProject(conversation, projectId, [self, conversation](const ApiReply<ProjectMove> &reply) {
        if (!self)
            return;
        if (!reply.ok()) {
            self->setMove("failed");
        } else if (!reply.value.moved) {
            if (!reply.value.projects.isEmpty()) {
                QVariantList list;
                for (const Project &project : reply.value.projects)
                    list << project.toVariant();
                if (list != self->m_projects) {
                    self->m_projects = list;
                    emit self->projectsChanged();
                }
            }
            self->setMove("refused", reply.value.message);
        } else {
            self->setMove("idle");
            // The tab, the workspace and (through the chat's own signal) this
            // object take the new project; then every list asks again.
            self->m_chat->setConversationProject(conversation, reply.value.project);
            self->m_workspace->notifyTasksChanged();
        }
    });
}

void Inspector::refreshProject() {
    loadProject();
}

void Inspector::setProjectState(const QString &state, const QVariantMap &details) {
    if (state == m_projectState && details == m_projectDetails)
        return;
    m_projectState = state;
    m_projectDetails = details;
    emit projectDetailsChanged();
}

void Inspector::loadProject() {
    const quint64 generation = ++m_projectGeneration;
    if (m_projectId.isEmpty()) {
        setProjectState("idle");
        return;
    }
    // Keep what is shown while the same project is read again.
    const bool same = m_projectDetails.value("id").toString() == m_projectId;
    setProjectState("loading", same ? m_projectDetails : QVariantMap());
    QPointer<Inspector> self(this);
    m_api->projectDetails(m_projectId, kProjectTaskLimit, kProjectArtifactLimit,
                          [self, generation](const ApiReply<ProjectDetails> &reply) {
                              if (!self || generation != self->m_projectGeneration)
                                  return;
                              if (!reply.ok()) {
                                  self->setProjectState("failed");
                                  return;
                              }
                              self->showMarkOf(reply.value.project);
                              self->setProjectState("ready", reply.value.toVariant());
                          });
}

void Inspector::showMarkOf(const Project &project) {
    if (project.id != m_projectId || project.glyph.isEmpty()
        || (project.glyph == m_projectGlyph && project.hue == m_projectHue))
        return;
    m_projectGlyph = project.glyph;
    m_projectHue = project.hue;
    emit projectChanged();
}

void Inspector::selectArtifact(const QString &id) {
    if (id.isEmpty())
        return;
    const quint64 generation = ++m_artifactGeneration;
    m_selectedId = id;
    m_artifactState = "loading";
    if (m_artifact.value("id").toString() != id)
        m_artifact.clear();
    emit artifactChanged();
    QPointer<Inspector> self(this);
    m_api->artifact(id, [self, generation](const ApiReply<Artifact> &reply) {
        if (!self || generation != self->m_artifactGeneration)
            return;
        if (reply.ok()) {
            const Artifact &artifact = reply.value;
            self->m_artifact = {{"id", artifact.id},
                                {"name", artifact.name},
                                {"type", artifact.type},
                                {"body", artifact.body},
                                {"projectName", artifact.projectName},
                                {"personal", artifact.personal},
                                {"projectGlyph", artifact.projectGlyph},
                                {"projectHue", artifact.projectHue},
                                {"viewBlocks", artifact.viewBlocks},
                                {"viewHue", artifact.viewHue}};
            self->m_artifactState = "ready";
        } else {
            self->m_artifact.clear();
            self->m_artifactState = "failed";
        }
        emit self->artifactChanged();
    });
}

void Inspector::ensureArtifactSelected() {
    if (m_selectedId.isEmpty() && !m_artifacts.isEmpty())
        selectArtifact(m_artifacts.first().toMap().value("id").toString());
}
