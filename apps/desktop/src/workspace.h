#pragma once

#include <QObject>
#include <QRectF>
#include <QString>
#include <QStringList>
#include <QVariantMap>

#include "domain.h"

// What the window is showing, as plain state: which bars are open, which mode
// the left bar is in, which panel is open beside the chat. Every property is
// writable from QML (a click sets it) and has an invokable for the shortcuts,
// so keys, clicks and tests all go through the same state. Tickets bind to
// these properties and never add their own copies of them.
class Workspace : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool sidebarOpen READ sidebarOpen WRITE setSidebarOpen NOTIFY sidebarOpenChanged)
    Q_PROPERTY(QString sidebarMode READ sidebarMode WRITE setSidebarMode NOTIFY sidebarModeChanged)
    Q_PROPERTY(bool sidebarSearchOpen READ sidebarSearchOpen WRITE setSidebarSearchOpen NOTIFY sidebarSearchOpenChanged)
    Q_PROPERTY(QString sidebarSearch READ sidebarSearch WRITE setSidebarSearch NOTIFY sidebarSearchChanged)
    // The drawers of the left bar the user opened, by name ("threads.reserved", "tasks.done"). All start closed.
    Q_PROPERTY(QStringList openDrawers READ openDrawers NOTIFY openDrawersChanged)
    // The thread whose situation menu is open ("" when none is), and the button it came from, in the window.
    Q_PROPERTY(QString situationMenuThread READ situationMenuThread NOTIFY situationMenuChanged)
    Q_PROPERTY(QRectF situationMenuAnchor READ situationMenuAnchor NOTIFY situationMenuChanged)
    Q_PROPERTY(bool execDrawerExpanded READ execDrawerExpanded WRITE setExecDrawerExpanded NOTIFY execDrawerExpandedChanged)
    Q_PROPERTY(bool rightBarCollapsed READ rightBarCollapsed WRITE setRightBarCollapsed NOTIFY rightBarCollapsedChanged)
    Q_PROPERTY(QString drawerTool READ drawerTool WRITE setDrawerTool NOTIFY drawerToolChanged)
    Q_PROPERTY(bool drawerExpanded READ drawerExpanded WRITE setDrawerExpanded NOTIFY drawerExpandedChanged)
    Q_PROPERTY(bool shortcutsOpen READ shortcutsOpen WRITE setShortcutsOpen NOTIFY shortcutsOpenChanged)
    // Whether the window is in front. Main.qml sets it from the window's
    // `active`; the lists and the worktree stop polling while it is false and
    // ask at once when it turns true again (architecture.md, "Polling").
    Q_PROPERTY(bool windowActive READ windowActive WRITE setWindowActive NOTIFY windowActiveChanged)
    // The conversation in front (the active chat tab), set by the chat and
    // followed by the right bar and the worktree. Empty for an empty tab.
    Q_PROPERTY(QString activeConversationId READ activeConversationId NOTIFY activeConversationChanged)
    Q_PROPERTY(QString activeProjectName READ activeProjectName NOTIFY activeConversationChanged)
    Q_PROPERTY(bool activeProjectPersonal READ activeProjectPersonal NOTIFY activeConversationChanged)
    // The id of that project (empty while the caller did not give it: tests, a made-up conversation).
    Q_PROPERTY(QString activeProjectId READ activeProjectId NOTIFY activeConversationChanged)
    // And its mark in use (see Project): the glyph's id and the hue (-1: neutral).
    Q_PROPERTY(QString activeProjectGlyph READ activeProjectGlyph NOTIFY activeConversationChanged)
    Q_PROPERTY(int activeProjectHue READ activeProjectHue NOTIFY activeConversationChanged)
    // The Claude Code Session behind the tab in front (ticket 271): set by the chat
    // when that tab is a local chat, empty for any other tab. The right bar
    // (ticket 273) follows it: the worktree, the files and the terminal are those of
    // its folder. `activeConversationId` is then the local chat's task ("" until the
    // API has made it).
    Q_PROPERTY(QString activeClaudeSessionId READ activeClaudeSessionId NOTIFY activeClaudeSessionChanged)
    Q_PROPERTY(QString activeClaudeCwd READ activeClaudeCwd NOTIFY activeClaudeSessionChanged)
    Q_PROPERTY(QString activeClaudeTitle READ activeClaudeTitle NOTIFY activeClaudeSessionChanged)
    // Ticket 277: the questions asked before Claude Code starts in a folder (session name,
    // worktree, trust) are on screen (their state is `claudeOpen`).
    Q_PROPERTY(bool openFolderOpen READ openFolderOpen WRITE setOpenFolderOpen NOTIFY openFolderOpenChanged)
    // Ticket 285: the new chat flow (the icon of the left bar, the "+" of the tabs, Alt+T) is on
    // screen (its state is `newChat`).
    Q_PROPERTY(bool newChatOpen READ newChatOpen WRITE setNewChatOpen NOTIFY newChatOpenChanged)
    // The screen of the models of this computer (ticket #531): download, check and delete them.
    Q_PROPERTY(bool modelsOpen READ modelsOpen WRITE setModelsOpen NOTIFY modelsOpenChanged)

public:
    explicit Workspace(QObject *parent = nullptr) : QObject(parent) {}

    // "agenda" | "threads" | "tasks" | "artifacts"
    static QStringList sidebarModes();
    // "project" | "worktree" | "commits" | "files" | "artifacts" | "browser" |
    // "terminal" | "subagents" | "context"
    static QStringList tools();

    bool sidebarOpen() const { return m_sidebarOpen; }
    void setSidebarOpen(bool value);
    QString sidebarMode() const { return m_sidebarMode; }
    // Ignores a mode that does not exist.
    Q_INVOKABLE void setSidebarMode(const QString &value);
    bool sidebarSearchOpen() const { return m_sidebarSearchOpen; }
    void setSidebarSearchOpen(bool value);
    QString sidebarSearch() const { return m_sidebarSearch; }
    void setSidebarSearch(const QString &value);
    QStringList openDrawers() const { return m_openDrawers; }
    bool drawerOpen(const QString &name) const { return m_openDrawers.contains(name); }
    Q_INVOKABLE void toggleDrawer(const QString &name);
    QString situationMenuThread() const { return m_situationMenuThread; }
    QRectF situationMenuAnchor() const { return m_situationMenuAnchor; }
    Q_INVOKABLE void openSituationMenu(const QString &threadId, const QRectF &anchor);
    Q_INVOKABLE void closeSituationMenu();
    bool execDrawerExpanded() const { return m_execDrawerExpanded; }
    void setExecDrawerExpanded(bool value);
    bool rightBarCollapsed() const { return m_rightBarCollapsed; }
    void setRightBarCollapsed(bool value);
    QString drawerTool() const { return m_drawerTool; }
    // Ignores a tool that does not exist; empty closes the panel.
    void setDrawerTool(const QString &value);
    bool drawerExpanded() const { return m_drawerExpanded; }
    void setDrawerExpanded(bool value);
    bool shortcutsOpen() const { return m_shortcutsOpen; }
    void setShortcutsOpen(bool value);
    bool openFolderOpen() const { return m_openFolderOpen; }
    void setOpenFolderOpen(bool value);
    bool newChatOpen() const { return m_newChatOpen; }
    bool modelsOpen() const { return m_modelsOpen; }
    void setNewChatOpen(bool value);
    void setModelsOpen(bool value);
    bool windowActive() const { return m_windowActive; }
    void setWindowActive(bool value);

    Q_INVOKABLE void toggleSidebar();
    Q_INVOKABLE void cycleSidebarMode();
    Q_INVOKABLE void toggleSearch();
    Q_INVOKABLE void toggleRightBar();
    // The same tool again closes it.
    Q_INVOKABLE void toggleTool(const QString &tool);
    Q_INVOKABLE void openTool(const QString &tool);
    Q_INVOKABLE void closeTool();
    Q_INVOKABLE void toggleDrawerExpanded();
    Q_INVOKABLE void toggleShortcuts() { setShortcutsOpen(!m_shortcutsOpen); }
    // Closes the topmost thing: a dialog, the situation menu, the shortcuts overlay,
    // then the expanded page, then the panel, then the search. False when there was nothing to close.
    Q_INVOKABLE bool escape();
    // Alt+T and Ctrl+W: the chat tabs (ticket 263) listen for these.
    Q_INVOKABLE void requestNewTab() { emit newTabRequested(); }
    Q_INVOKABLE void requestCloseTab() { emit closeTabRequested(); }
    // The icon, the "+" and Alt+T (ticket 285): the new chat flow, which asks for the Project
    // first and then opens the tab. `requestNewTab` stays the plain empty tab.
    Q_INVOKABLE void requestNewChat() { setNewChatOpen(true); }

    // A small bus between the parts of the window, so the left bar, the chat
    // and the right bar never call each other directly:
    // - the left bar, the agenda and the execution drawer ask for a
    //   conversation, and the chat tabs open it;
    Q_INVOKABLE void openConversation(const QString &id, const QString &title) { emit conversationRequested(id, title); }
    // - whoever changed a task (a send, a finished turn) asks the lists to refresh;
    Q_INVOKABLE void notifyTasksChanged() { emit tasksChanged(); }
    // - the left bar, chat references and the panel open an artifact in the
    //   Artifacts panel (always opens it, never toggles it closed);
    Q_INVOKABLE void openArtifact(const QString &id);
    // - "+ @ attach" anywhere puts an artifact chip in the composer;
    Q_INVOKABLE void attachArtifact(const QString &id, const QString &name) { emit attachRequested(id, name); }
    // - a chat task being born (ticket 285): the first message of a new conversation left, so the
    //   execution drawer shows its card at once as "preparing" under `key` (the message's id); the
    //   server's answer gives the conversation's id (which is the task's id), or it failed.
    //   (the signals chatRunStarted, chatRunIdentified and chatRunFailed below)

    QString activeConversationId() const { return m_activeConversationId; }
    QString activeProjectName() const { return m_activeProjectName; }
    bool activeProjectPersonal() const { return m_activeProjectPersonal; }
    QString activeProjectId() const { return m_activeProjectId; }
    QString activeProjectGlyph() const { return m_activeProjectGlyph; }
    int activeProjectHue() const { return m_activeProjectHue; }
    // Set by the chat whenever the tab in front or its project changes.
    Q_INVOKABLE void setActiveConversation(const QString &id, const QString &projectName, bool personal,
                                           const QString &projectId = {}, const QString &projectGlyph = {},
                                           int projectHue = -1);

    QString activeClaudeSessionId() const { return m_activeClaudeSessionId; }
    QString activeClaudeCwd() const { return m_activeClaudeCwd; }
    QString activeClaudeTitle() const { return m_activeClaudeTitle; }
    // Set by the chat whenever the tab in front changes, or its folder or name does.
    Q_INVOKABLE void setActiveClaudeSession(const QString &id, const QString &cwd, const QString &title);
    // Ctrl+Tab / Ctrl+Shift+Tab: the chat tabs (ticket 263) listen for these.
    Q_INVOKABLE void requestNextTab() { emit nextTabRequested(); }
    Q_INVOKABLE void requestPreviousTab() { emit previousTabRequested(); }

signals:
    void sidebarOpenChanged();
    void sidebarModeChanged();
    void sidebarSearchOpenChanged();
    void sidebarSearchChanged();
    void openDrawersChanged();
    void situationMenuChanged();
    void execDrawerExpandedChanged();
    void rightBarCollapsedChanged();
    void drawerToolChanged();
    void drawerExpandedChanged();
    void shortcutsOpenChanged();
    void newTabRequested();
    void closeTabRequested();
    void conversationRequested(const QString &id, const QString &title);
    void tasksChanged();
    void artifactRequested(const QString &id);
    void attachRequested(const QString &id, const QString &name);
    void activeConversationChanged();
    void windowActiveChanged();
    // Thread id to title, each time the list is read (the tab of a local chat follows its thread's).
    void threadNamesRead(const QVariantMap &names);
    void activeClaudeSessionChanged();
    // Esc and nothing to close: the chat stops the running turn of the front Claude Code Session.
    void interruptRequested();
    void nextTabRequested();
    void previousTabRequested();
    void openFolderOpenChanged();
    void newChatOpenChanged();
    void modelsOpenChanged();
    void chatRunStarted(const QString &key, const QString &title, const Project &project);
    void chatRunIdentified(const QString &key, const QString &id);
    void chatRunFailed(const QString &key);

private:
    bool m_sidebarOpen = true;
    QString m_sidebarMode = "threads";
    bool m_sidebarSearchOpen = false;
    QString m_sidebarSearch;
    QStringList m_openDrawers;
    QString m_situationMenuThread;
    QRectF m_situationMenuAnchor;
    bool m_execDrawerExpanded = false;
    bool m_rightBarCollapsed = false;
    QString m_drawerTool;
    bool m_drawerExpanded = false;
    bool m_shortcutsOpen = false;
    bool m_windowActive = true;
    QString m_activeConversationId;
    QString m_activeProjectName;
    bool m_activeProjectPersonal = false;
    QString m_activeProjectId;
    QString m_activeProjectGlyph;
    int m_activeProjectHue = -1;
    QString m_activeClaudeSessionId;
    QString m_activeClaudeCwd;
    QString m_activeClaudeTitle;
    bool m_openFolderOpen = false;
    bool m_newChatOpen = false;
    bool m_modelsOpen = false;
};
