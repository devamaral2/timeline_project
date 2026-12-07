#pragma once

#include <QList>
#include <QObject>
#include <QTimer>
#include <QVariantList>

#include "apiclient.h"
#include "session.h"
#include "workspace.h"

// The Artifacts mode of the left bar (context object `artifacts`): the newest
// artifacts of the server (`GET /api/artifacts?limit=50`, bodies included, so
// the snippet is cut here) with what a row shows: type, title, project and a
// plain-text snippet. The search text is Workspace::sidebarSearch (title,
// project name and snippet). Opening an artifact and attaching it are
// Workspace::openArtifact / attachArtifact, called by the row.
//
// It asks when it starts, when the mode is opened, when something changes a
// task (agents create artifacts), when the window becomes active, and every
// 30 s while the mode is open.
class ArtifactList : public QObject {
    Q_OBJECT
    // Rows {id, title, type, projectName, personal, projectGlyph, projectHue, snippet}; the type is the
    // API's key (the view makes its label and colour); the snippet is empty for
    // a type with no markdown body.
    Q_PROPERTY(QVariantList rows READ rows NOTIFY rowsChanged)
    Q_PROPERTY(bool empty READ empty NOTIFY rowsChanged)
    Q_PROPERTY(bool noMatches READ noMatches NOTIFY rowsChanged)
    Q_PROPERTY(bool loaded READ loaded NOTIFY statusChanged)
    Q_PROPERTY(bool failed READ failed NOTIFY statusChanged)

public:
    static constexpr int kLimit = 50;
    static constexpr int kSnippetChars = 140;

    // Markdown to one line of plain text, cut at `maxChars` with an ellipsis.
    static QString snippetOf(const QString &body, int maxChars = kSnippetChars);

    ArtifactList(ApiClient *api, Workspace *workspace, Session *session = nullptr, QObject *parent = nullptr);

    QVariantList rows() const { return m_rows; }
    bool empty() const { return m_loaded && m_artifacts.isEmpty(); }
    bool noMatches() const { return m_loaded && !m_artifacts.isEmpty() && m_rows.isEmpty(); }
    bool loaded() const { return m_loaded; }
    bool failed() const { return m_failed; }
    void setPollMs(int ms) { m_pollMs = ms; }

    Q_INVOKABLE void start();
    Q_INVOKABLE void stop();
    Q_INVOKABLE void refresh();

signals:
    void rowsChanged();
    void statusChanged();

private:
    void rebuild();
    void answered(const ApiReply<QList<Artifact>> &reply, quint64 generation);

    ApiClient *m_api;
    Workspace *m_workspace;
    int m_pollMs = 30000;
    QTimer m_timer;
    QList<Artifact> m_artifacts;
    QVariantList m_snippets; // parallel to m_artifacts, cut once per answer
    QVariantList m_rows;
    bool m_running = false;
    bool m_inFlight = false;
    bool m_again = false;
    bool m_loaded = false;
    bool m_failed = false;
    quint64 m_generation = 0;
};
