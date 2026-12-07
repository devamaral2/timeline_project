#include "workspace.h"

#include <QStringList>

QStringList Workspace::sidebarModes() {
    return {"agenda", "tasks", "artifacts", "claude"};
}

QStringList Workspace::tools() {
    return {"project", "worktree", "commits", "files", "artifacts", "browser", "terminal", "subagents", "context"};
}

void Workspace::setSidebarOpen(bool value) {
    if (value == m_sidebarOpen)
        return;
    m_sidebarOpen = value;
    emit sidebarOpenChanged();
}

void Workspace::setSidebarMode(const QString &value) {
    if (!sidebarModes().contains(value) || value == m_sidebarMode)
        return;
    m_sidebarMode = value;
    emit sidebarModeChanged();
}

void Workspace::setSidebarSearchOpen(bool value) {
    if (value == m_sidebarSearchOpen)
        return;
    m_sidebarSearchOpen = value;
    emit sidebarSearchOpenChanged();
}

void Workspace::setSidebarSearch(const QString &value) {
    if (value == m_sidebarSearch)
        return;
    m_sidebarSearch = value;
    emit sidebarSearchChanged();
}

void Workspace::setDrawerLaterOpen(bool value) {
    if (value == m_drawerLaterOpen)
        return;
    m_drawerLaterOpen = value;
    emit drawerLaterOpenChanged();
}

void Workspace::setDrawerDoneOpen(bool value) {
    if (value == m_drawerDoneOpen)
        return;
    m_drawerDoneOpen = value;
    emit drawerDoneOpenChanged();
}

void Workspace::setDrawerContinuousOpen(bool value) {
    if (value == m_drawerContinuousOpen)
        return;
    m_drawerContinuousOpen = value;
    emit drawerContinuousOpenChanged();
}

void Workspace::setExecDrawerExpanded(bool value) {
    if (value == m_execDrawerExpanded)
        return;
    m_execDrawerExpanded = value;
    emit execDrawerExpandedChanged();
}

void Workspace::setRightBarCollapsed(bool value) {
    if (value == m_rightBarCollapsed)
        return;
    m_rightBarCollapsed = value;
    emit rightBarCollapsedChanged();
}

void Workspace::setDrawerTool(const QString &value) {
    if ((!value.isEmpty() && !tools().contains(value)) || value == m_drawerTool)
        return;
    m_drawerTool = value;
    emit drawerToolChanged();
    // The expanded page belongs to a panel: no panel, no page.
    if (value.isEmpty())
        setDrawerExpanded(false);
}

void Workspace::setDrawerExpanded(bool value) {
    if (value && m_drawerTool.isEmpty())
        value = false;
    if (value == m_drawerExpanded)
        return;
    m_drawerExpanded = value;
    emit drawerExpandedChanged();
}

void Workspace::setWindowActive(bool value) {
    if (value == m_windowActive)
        return;
    m_windowActive = value;
    emit windowActiveChanged();
}

void Workspace::setShortcutsOpen(bool value) {
    if (value == m_shortcutsOpen)
        return;
    m_shortcutsOpen = value;
    emit shortcutsOpenChanged();
}

void Workspace::toggleSidebar() {
    setSidebarOpen(!m_sidebarOpen);
}

void Workspace::cycleSidebarMode() {
    const QStringList modes = sidebarModes();
    setSidebarMode(modes.at((modes.indexOf(m_sidebarMode) + 1) % modes.size()));
}

void Workspace::toggleSearch() {
    setSidebarSearchOpen(!m_sidebarSearchOpen);
    // A closed search filters nothing.
    if (!m_sidebarSearchOpen)
        setSidebarSearch({});
}

void Workspace::toggleRightBar() {
    setRightBarCollapsed(!m_rightBarCollapsed);
}

void Workspace::toggleTool(const QString &tool) {
    setDrawerTool(tool == m_drawerTool ? QString() : tool);
}

void Workspace::openTool(const QString &tool) {
    setDrawerTool(tool);
}

void Workspace::closeTool() {
    setDrawerTool({});
}

void Workspace::toggleDrawerExpanded() {
    setDrawerExpanded(!m_drawerExpanded);
}

void Workspace::setOpenFolderOpen(bool value) {
    if (value == m_openFolderOpen)
        return;
    m_openFolderOpen = value;
    emit openFolderOpenChanged();
}

void Workspace::setNewChatOpen(bool value) {
    if (value == m_newChatOpen)
        return;
    m_newChatOpen = value;
    emit newChatOpenChanged();
}

bool Workspace::escape() {
    if (m_newChatOpen) {
        setNewChatOpen(false);
    } else if (m_openFolderOpen) {
        setOpenFolderOpen(false);
    } else if (m_shortcutsOpen) {
        setShortcutsOpen(false);
    } else if (m_drawerExpanded) {
        setDrawerExpanded(false);
    } else if (!m_drawerTool.isEmpty()) {
        closeTool();
    } else if (m_sidebarSearchOpen) {
        toggleSearch();
    } else {
        emit interruptRequested();
        return false;
    }
    return true;
}

void Workspace::openArtifact(const QString &id) {
    openTool("artifacts");
    emit artifactRequested(id);
}

void Workspace::setActiveConversation(const QString &id, const QString &projectName, bool personal,
                                      const QString &projectId) {
    if (id == m_activeConversationId && projectName == m_activeProjectName && personal == m_activeProjectPersonal
        && projectId == m_activeProjectId)
        return;
    m_activeConversationId = id;
    m_activeProjectId = projectId;
    m_activeProjectName = projectName;
    m_activeProjectPersonal = personal;
    emit activeConversationChanged();
}

void Workspace::setClaudeOpenDrawerOpen(bool value) {
    if (value == m_claudeOpenDrawerOpen)
        return;
    m_claudeOpenDrawerOpen = value;
    emit claudeDrawersChanged();
}

void Workspace::setClaudeRecentDrawerOpen(bool value) {
    if (value == m_claudeRecentDrawerOpen)
        return;
    m_claudeRecentDrawerOpen = value;
    emit claudeDrawersChanged();
}

void Workspace::setActiveClaudeSession(const QString &id, const QString &cwd, const QString &title) {
    if (id == m_activeClaudeSessionId && cwd == m_activeClaudeCwd && title == m_activeClaudeTitle)
        return;
    m_activeClaudeSessionId = id;
    m_activeClaudeCwd = cwd;
    m_activeClaudeTitle = title;
    emit activeClaudeSessionChanged();
}
