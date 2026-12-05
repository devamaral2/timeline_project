#pragma once

#include <QObject>
#include <QString>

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
    Q_PROPERTY(bool drawerLaterOpen READ drawerLaterOpen WRITE setDrawerLaterOpen NOTIFY drawerLaterOpenChanged)
    Q_PROPERTY(bool drawerDoneOpen READ drawerDoneOpen WRITE setDrawerDoneOpen NOTIFY drawerDoneOpenChanged)
    Q_PROPERTY(bool execDrawerExpanded READ execDrawerExpanded WRITE setExecDrawerExpanded NOTIFY execDrawerExpandedChanged)
    Q_PROPERTY(bool rightBarCollapsed READ rightBarCollapsed WRITE setRightBarCollapsed NOTIFY rightBarCollapsedChanged)
    Q_PROPERTY(QString drawerTool READ drawerTool WRITE setDrawerTool NOTIFY drawerToolChanged)
    Q_PROPERTY(bool drawerExpanded READ drawerExpanded WRITE setDrawerExpanded NOTIFY drawerExpandedChanged)
    Q_PROPERTY(bool shortcutsOpen READ shortcutsOpen WRITE setShortcutsOpen NOTIFY shortcutsOpenChanged)

public:
    explicit Workspace(QObject *parent = nullptr) : QObject(parent) {}

    // "agenda" | "tasks" | "artifacts"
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
    bool drawerLaterOpen() const { return m_drawerLaterOpen; }
    void setDrawerLaterOpen(bool value);
    bool drawerDoneOpen() const { return m_drawerDoneOpen; }
    void setDrawerDoneOpen(bool value);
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
    // Closes the topmost thing: the shortcuts overlay, then the expanded page,
    // then the panel, then the search. False when there was nothing to close.
    Q_INVOKABLE bool escape();
    // Alt+T and Ctrl+W: the chat tabs (ticket 263) listen for these.
    Q_INVOKABLE void requestNewTab() { emit newTabRequested(); }
    Q_INVOKABLE void requestCloseTab() { emit closeTabRequested(); }

signals:
    void sidebarOpenChanged();
    void sidebarModeChanged();
    void sidebarSearchOpenChanged();
    void sidebarSearchChanged();
    void drawerLaterOpenChanged();
    void drawerDoneOpenChanged();
    void execDrawerExpandedChanged();
    void rightBarCollapsedChanged();
    void drawerToolChanged();
    void drawerExpandedChanged();
    void shortcutsOpenChanged();
    void newTabRequested();
    void closeTabRequested();

private:
    bool m_sidebarOpen = true;
    QString m_sidebarMode = "tasks";
    bool m_sidebarSearchOpen = false;
    QString m_sidebarSearch;
    bool m_drawerLaterOpen = false;
    bool m_drawerDoneOpen = false;
    bool m_execDrawerExpanded = false;
    bool m_rightBarCollapsed = false;
    QString m_drawerTool;
    bool m_drawerExpanded = false;
    bool m_shortcutsOpen = false;
};
