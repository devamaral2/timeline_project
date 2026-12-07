#include "artifactlist.h"

#include <QPointer>
#include <QRegularExpression>

QString ArtifactList::snippetOf(const QString &body, int maxChars) {
    QString text = body;
    // Whole fenced code blocks, images (alt text and all), then links keep their text.
    text.remove(QRegularExpression("```.*?(```|$)", QRegularExpression::DotMatchesEverythingOption));
    text.remove(QRegularExpression("!\\[[^\\]]*\\]\\([^)]*\\)"));
    text.replace(QRegularExpression("\\[([^\\]]*)\\]\\([^)]*\\)"), "\\1");
    // Line starts: headings, quotes, bullets and numbering.
    text.replace(QRegularExpression("^[ \\t]*(#{1,6}[ \\t]+|>+[ \\t]?|[-*+][ \\t]+|\\d+[.)][ \\t]+)", QRegularExpression::MultilineOption), "");
    // Emphasis and inline code marks.
    text.remove(QRegularExpression("(\\*\\*|__|~~|`)"));
    text.replace(QRegularExpression("(^|\\s)[*_]+|[*_]+(?=\\s|$)"), "\\1");
    text.replace(QRegularExpression("\\s+"), " ");
    text = text.trimmed();
    if (text.size() <= maxChars)
        return text;
    return text.left(maxChars).trimmed() + QString::fromUtf8("…");
}

ArtifactList::ArtifactList(ApiClient *api, Workspace *workspace, Session *session, QObject *parent)
    : QObject(parent), m_api(api), m_workspace(workspace) {
    connect(&m_timer, &QTimer::timeout, this, [this] {
        if (m_workspace->sidebarMode() == "artifacts")
            refresh();
    });
    connect(workspace, &Workspace::sidebarSearchChanged, this, &ArtifactList::rebuild);
    connect(workspace, &Workspace::tasksChanged, this, &ArtifactList::refresh);
    connect(workspace, &Workspace::windowActiveChanged, this, [this] {
        if (!m_running)
            return;
        if (!m_workspace->windowActive()) {
            m_timer.stop();
            return;
        }
        if (m_pollMs > 0)
            m_timer.start(m_pollMs);
        if (m_workspace->sidebarMode() == "artifacts")
            refresh();
    });
    connect(workspace, &Workspace::sidebarModeChanged, this, [this] {
        if (m_workspace->sidebarMode() == "artifacts")
            refresh();
    });
    if (session) {
        auto follow = [this, session] {
            if (session->state() == "signedIn")
                start();
            else
                stop();
        };
        connect(session, &Session::stateChanged, this, follow);
        if (session->state() == "signedIn")
            start();
    }
}

void ArtifactList::start() {
    m_running = true;
    if (m_pollMs > 0 && m_workspace->windowActive())
        m_timer.start(m_pollMs);
    refresh();
}

void ArtifactList::stop() {
    m_running = false;
    m_inFlight = false;
    m_again = false;
    ++m_generation;
    m_timer.stop();
    m_artifacts.clear();
    m_snippets.clear();
    m_loaded = false;
    m_failed = false;
    rebuild();
    emit statusChanged();
}

void ArtifactList::refresh() {
    if (!m_running)
        return;
    if (m_inFlight) {
        m_again = true;
        return;
    }
    m_inFlight = true;
    const quint64 generation = m_generation;
    QPointer<ArtifactList> self(this);
    m_api->artifacts(kLimit, [self, generation](const ApiReply<QList<Artifact>> &reply) {
        if (self)
            self->answered(reply, generation);
    });
}

void ArtifactList::answered(const ApiReply<QList<Artifact>> &reply, quint64 generation) {
    if (generation != m_generation)
        return;
    m_inFlight = false;
    const bool wasFailed = m_failed, wasLoaded = m_loaded;
    if (reply.ok()) {
        m_artifacts = reply.value;
        m_snippets.clear();
        for (const Artifact &artifact : m_artifacts)
            m_snippets << snippetOf(artifact.body);
        m_failed = false;
        m_loaded = true;
        rebuild();
    } else {
        m_failed = true; // the rows stay as they were
    }
    if (wasFailed != m_failed || wasLoaded != m_loaded)
        emit statusChanged();
    if (m_again) {
        m_again = false;
        refresh();
    }
}

void ArtifactList::rebuild() {
    const QString needle = m_workspace->sidebarSearch().trimmed().toLower();
    QVariantList rows;
    for (int i = 0; i < m_artifacts.size(); ++i) {
        const Artifact &artifact = m_artifacts[i];
        const QString snippet = m_snippets.value(i).toString();
        if (!needle.isEmpty() && !artifact.name.toLower().contains(needle)
            && !artifact.projectName.toLower().contains(needle) && !snippet.toLower().contains(needle))
            continue;
        rows << QVariantMap{{"id", artifact.id},
                            {"title", artifact.name},
                            {"type", artifact.type},
                            {"projectName", artifact.projectName},
                            {"personal", artifact.personal},
                            {"projectGlyph", artifact.projectGlyph},
                            {"projectHue", artifact.projectHue},
                            {"snippet", snippet}};
    }
    if (rows == m_rows)
        return;
    m_rows = rows;
    emit rowsChanged();
}
