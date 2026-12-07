#pragma once

#include <QObject>
#include <QPointer>
#include <QString>
#include <QVariantList>
#include <QVariantMap>

#include "apiclient.h"
#include "chat.h"
#include "claudeconversation.h"
#include "workspace.h"

// What the right bar says about the conversation in front (context object
// `inspector`): its project, the artifacts it created or changed, its
// subagents, how full the model's context is, and the artifact being read in
// the Artifacts panel. Everything is computed here, in C++, from the turns
// that Chat already holds (`Chat::activeTurns`); the panels only draw it.
//
// Chat announces a change on every poll of a running conversation, so each
// value is compared with the last one and a signal is emitted only when the
// value really changed.
//
// With a Claude Code Session in front (ticket 273) it is the session the bar
// describes: `claudeActive`, `claude` (its folder and name; the project row and
// panel show the folder, there is no Candeia project and nothing to move to),
// the subagents from the session's own trace, and a context read from what
// Claude Code reported (`ClaudeConversation::usage`), never estimated.
//
// The project's details (`GET /api/projects/{id}`) are read only while the
// Project panel is open: when it opens and when the project changes under it.
// The artifact being read lives here, not in the panel, because the panel is
// made after `Workspace::openArtifact` has already emitted its request.
class Inspector : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool hasConversation READ hasConversation NOTIFY conversationChanged)

    // The conversation's project (empty without a conversation).
    Q_PROPERTY(QString projectId READ projectId NOTIFY projectChanged)
    Q_PROPERTY(QString projectName READ projectName NOTIFY projectChanged)
    // Its mark in use (see Project): the glyph's id and the hue (-1: neutral).
    Q_PROPERTY(QString projectGlyph READ projectGlyph NOTIFY projectChanged)
    Q_PROPERTY(int projectHue READ projectHue NOTIFY projectChanged)
    // "idle" | "loading" | "ready" | "failed", and the details when ready:
    // {id, name, personal, description, tasks, tasksTotal, artifacts, artifactsTotal}.
    Q_PROPERTY(QString projectState READ projectState NOTIFY projectDetailsChanged)
    Q_PROPERTY(QVariantMap projectDetails READ projectDetails NOTIFY projectDetailsChanged)

    // The projects a conversation can be moved to ([{id, name, personal, glyph, hue}],
    // read when the Project panel opens), and the state of the last move:
    // "idle" | "moving" | "refused" (the server found no such project; its
    // sentence is in moveMessage) | "failed" (the call did not get through).
    Q_PROPERTY(QVariantList projects READ projects NOTIFY projectsChanged)
    Q_PROPERTY(QString moveState READ moveState NOTIFY moveChanged)
    Q_PROPERTY(QString moveMessage READ moveMessage NOTIFY moveChanged)

    // [{id, name, type, operation}]: each artifact the conversation created or
    // changed, once, in the order it first appeared.
    Q_PROPERTY(QVariantList artifacts READ artifacts NOTIFY artifactsChanged)
    Q_PROPERTY(int artifactsCount READ artifactsCount NOTIFY artifactsChanged)

    // [{id, kind: "agent"|"step", name, role, model, status, running, durationMs}].
    Q_PROPERTY(QVariantList subagents READ subagents NOTIFY subagentsChanged)
    Q_PROPERTY(int subagentsCount READ subagentsCount NOTIFY subagentsChanged)
    Q_PROPERTY(int runningSubagents READ runningSubagents NOTIFY subagentsChanged)

    // The context window in use: -1 when no turn has reported its usage, else
    // 0..100. `context` has {known, percent, input, cacheRead, output, used,
    // window, model, real}; for a chat task it is an approximation (see
    // contextOf, `real` false), for a Claude Code Session it is not (see
    // claudeContextOf): `real` is true and it also has cacheCreation,
    // windowReported (the window came from Claude Code), turnCostUsd and
    // totalCostUsd (-1 when not reported).
    Q_PROPERTY(int contextPercent READ contextPercent NOTIFY contextChanged)
    Q_PROPERTY(QVariantMap context READ context NOTIFY contextChanged)

    // A Claude Code Session is in front: {id, title, folder, folderLabel} of it,
    // empty otherwise. (`hasConversation` is false then: it is about chat tasks.)
    Q_PROPERTY(bool claudeActive READ claudeActive NOTIFY claudeChanged)
    Q_PROPERTY(QVariantMap claude READ claude NOTIFY claudeChanged)

    // The artifact shown in the Artifacts panel: its id as soon as it is
    // chosen, "idle" | "loading" | "ready" | "failed", and when ready
    // {id, name, type, body, projectName, personal, projectGlyph, projectHue}.
    Q_PROPERTY(QString selectedArtifactId READ selectedArtifactId NOTIFY artifactChanged)
    Q_PROPERTY(QString artifactState READ artifactState NOTIFY artifactChanged)
    Q_PROPERTY(QVariantMap selectedArtifact READ selectedArtifact NOTIFY artifactChanged)

public:
    // Of a usage figure with no model to say otherwise.
    static constexpr qint64 kDefaultWindow = 200000;
    static constexpr int kProjectTaskLimit = 10;
    static constexpr int kProjectArtifactLimit = 10;

    Inspector(ApiClient *api, Workspace *workspace, Chat *chat, QObject *parent = nullptr);

    // ---- The computations, pure over `Chat::activeTurns` (Turn::toVariant) ----

    static QVariantList artifactsOf(const QVariantList &turns);
    // The `agent` trace entries of every turn, then (per turn) its steps.
    static QVariantList subagentsOf(const QVariantList &turns);
    static int runningCount(const QVariantList &subagents);
    // The last finished turn that reports "Tokens de entrada": input plus
    // "Tokens lidos do cache" over the window of the model that answered. The
    // server tells no limit, so the window is a client-side table (an
    // approximation: the real limit may differ).
    static QVariantMap contextOf(const QVariantList &turns);
    static qint64 contextWindow(const QString &model);
    // The context of a Claude Code Session, from what it reported. The window is the
    // one Claude Code gave (`windowReported`), else 1 000 000 for a model written
    // `[1m]` or a request that no longer fits 200 000, else 200 000.
    static QVariantMap claudeContextOf(const ClaudeConversation::Usage &usage);
    // "12.345" (pt-BR thousands) to 12345; no digits is 0.
    static qint64 parseCount(const QString &text);

    bool hasConversation() const { return m_hasConversation; }
    QString projectId() const { return m_projectId; }
    QString projectName() const { return m_projectName; }
    QString projectGlyph() const { return m_projectGlyph; }
    int projectHue() const { return m_projectHue; }
    QString projectState() const { return m_projectState; }
    QVariantMap projectDetails() const { return m_projectDetails; }
    QVariantList projects() const { return m_projects; }
    QString moveState() const { return m_moveState; }
    QString moveMessage() const { return m_moveMessage; }
    QVariantList artifacts() const { return m_artifacts; }
    int artifactsCount() const { return int(m_artifacts.size()); }
    QVariantList subagents() const { return m_subagents; }
    int subagentsCount() const { return int(m_subagents.size()); }
    int runningSubagents() const { return m_running; }
    int contextPercent() const { return m_context.value("percent", -1).toInt(); }
    QVariantMap context() const { return m_context; }
    bool claudeActive() const { return !m_claude.isEmpty(); }
    QVariantMap claude() const { return m_claude; }
    QString selectedArtifactId() const { return m_selectedId; }
    QString artifactState() const { return m_artifactState; }
    QVariantMap selectedArtifact() const { return m_artifact; }

    // Reads the artifact and shows it (the Artifacts panel).
    Q_INVOKABLE void selectArtifact(const QString &id);
    // Shows the conversation's first artifact when nothing has been chosen yet.
    Q_INVOKABLE void ensureArtifactSelected();
    // Reads the project's details again (the panel's retry).
    Q_INVOKABLE void refreshProject();
    // Moves the conversation in front to the project with this id (the choice
    // from `projects`). On success the chat tab, the workspace and this object
    // follow and the lists refresh; if the server finds no such project its
    // message is kept in moveMessage. Ignored without a conversation, for its
    // own project, or while a move is on its way.
    Q_INVOKABLE void moveToProject(const QString &projectId);

signals:
    void conversationChanged();
    void projectChanged();
    void projectDetailsChanged();
    void projectsChanged();
    void moveChanged();
    void artifactsChanged();
    void subagentsChanged();
    void contextChanged();
    void claudeChanged();
    void artifactChanged();

private:
    void recompute();
    void panelChanged();
    void loadProject();
    void showMarkOf(const Project &project);
    void loadProjects();
    void setMove(const QString &state, const QString &message = {});
    void setProjectState(const QString &state, const QVariantMap &details = {});

    ApiClient *m_api;
    Workspace *m_workspace;
    Chat *m_chat;

    bool m_hasConversation = false;
    QString m_projectId;
    QString m_projectName;
    // The mark shown is the last one read: from the conversation, or from the project's details.
    QString m_projectGlyph;
    int m_projectHue = -1;
    // The mark the conversation last carried, so that reading it again does not undo the details'.
    QString m_conversationGlyph;
    int m_conversationHue = -1;
    QString m_projectState = "idle";
    QVariantMap m_projectDetails;
    quint64 m_projectGeneration = 0;
    QVariantList m_projects;
    QString m_moveState = "idle";
    QString m_moveMessage;
    QVariantList m_artifacts;
    QVariantList m_subagents;
    int m_running = 0;
    QVariantMap m_context{{"known", false}, {"percent", -1}};
    QVariantMap m_claude;
    QPointer<ClaudeConversation> m_claudeConversation;
    QString m_selectedId;
    QString m_artifactState = "idle";
    QVariantMap m_artifact;
    quint64 m_artifactGeneration = 0;
};
