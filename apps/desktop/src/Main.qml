import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

ApplicationWindow {
    id: win

    width: 1280
    height: 800
    minimumWidth: 900
    minimumHeight: 560
    visible: !backgroundMode.startHidden
    title: "Candeia"
    color: theme.bg

    Material.theme: theme.light ? Material.Light : Material.Dark
    Material.accent: theme.brand
    Material.background: theme.bg
    Material.foreground: theme.fg

    // The controls take the window's family; without this the Material style picks Roboto or Noto
    // where they are installed. On Omarchy the desktop's font stays.
    Binding {
        target: win
        property: "font.family"
        value: theme.sans
        when: theme.designSystem
    }

    readonly property bool rightToLeft: Qt.application.layoutDirection === Qt.RightToLeft
    readonly property bool signedIn: session.state === "signedIn"
    // Single-key shortcuts give way while a text field has the keyboard;
    // modifier shortcuts and F1 work anywhere.
    readonly property bool typing: !!activeFocusItem && "inputMethodHints" in activeFocusItem

    // The lists, the worktree and the chat poll slower or not at all while the
    // window is behind others; `workspace.windowActive` is their one source.
    Binding {
        target: workspace
        property: "windowActive"
        value: win.active
    }

    // Closing the window leaves the app running while it serves the web and the phone (ADR 0101). Otherwise, and on Ctrl+Q, it
    // quits, and asks first while a Claude Code turn runs.
    property bool quitApproved: false
    onClosing: close => {
        if (win.quitApproved || backgroundMode.ending)
            return;
        close.accepted = false;
        if (win.signedIn && backgroundMode.enabled) {
            win.hide();
            backgroundMode.windowHidden();
        } else {
            chat.requestQuit();
        }
    }
    function bringToFront() {
        if (win.visibility === Window.Minimized)
            win.showNormal();
        else
            win.show();
        win.raise();
        win.requestActivate();
    }
    Connections {
        target: backgroundMode
        function onShowRequested() {
            win.bringToFront();
        }
    }
    // Without a session the computer is out of reach: the login is shown, also when the app started with no window.
    Connections {
        target: session
        function onStateChanged() {
            if (session.state === "signedOut" && !win.visible)
                win.bringToFront();
        }
    }
    Connections {
        target: chat
        function onQuitApproved() {
            win.quitApproved = true;
            Qt.quit();
        }
    }

    // Every key binding lives here, as a Shortcut of the window.
    Shortcut { sequence: "Ctrl+Q"; onActivated: chat.requestQuit() }
    Shortcut { sequence: "Ctrl+B"; enabled: win.signedIn; onActivated: workspace.toggleSidebar() }
    Shortcut { sequence: "Ctrl+Shift+A"; enabled: win.signedIn; onActivated: workspace.cycleSidebarMode() }
    Shortcut { sequence: "Ctrl+W"; enabled: win.signedIn; onActivated: workspace.requestCloseTab() }
    Shortcut { sequence: "Alt+T"; enabled: win.signedIn; onActivated: workspace.requestNewChat() }
    Shortcut { sequence: "Ctrl+Tab"; enabled: win.signedIn; onActivated: workspace.requestNextTab() }
    Shortcut { sequence: "Ctrl+Shift+Tab"; enabled: win.signedIn; onActivated: workspace.requestPreviousTab() }
    Shortcut { sequence: "Alt+1"; enabled: win.signedIn; onActivated: workspace.toggleTool("files") }
    Shortcut { sequence: "Alt+2"; enabled: win.signedIn; onActivated: workspace.toggleTool("artifacts") }
    Shortcut { sequence: "Alt+3"; enabled: win.signedIn; onActivated: workspace.toggleTool("browser") }
    Shortcut { sequence: "Alt+4"; enabled: win.signedIn; onActivated: workspace.toggleTool("terminal") }
    Shortcut { sequence: "Ctrl+O"; enabled: win.signedIn; onActivated: workspace.requestNewChat() }
    Shortcut { sequence: "F1"; enabled: win.signedIn; onActivated: workspace.toggleShortcuts() }
    Shortcut { sequence: "Ctrl+?"; enabled: win.signedIn; onActivated: workspace.toggleShortcuts() }
    Shortcut { sequence: "?"; enabled: win.signedIn && !win.typing; onActivated: workspace.toggleShortcuts() }
    Shortcut { sequence: "]"; enabled: win.signedIn && !win.typing; onActivated: workspace.toggleRightBar() }
    Shortcut { sequence: "Escape"; enabled: win.signedIn; onActivated: modelSheet.item ? modelSheet.item.back() : workspace.escape() }

    // Right-to-left languages mirror the window; the Translator sets the
    // application's layout direction.
    Item {
        anchors.fill: parent
        LayoutMirroring.enabled: win.rightToLeft
        LayoutMirroring.childrenInherit: true

        // Three columns: the left bar, the middle (tab strip over the chat and
        // the panel) and the right bar, which sits under the tab strip.
        RowLayout {
            id: shell

            objectName: "shell"
            anchors.fill: parent
            visible: win.signedIn
            spacing: 0

            LeftSidebar {
                Layout.preferredWidth: 260
                Layout.fillHeight: true
                visible: workspace.sidebarOpen
            }

            ColumnLayout {
                Layout.fillWidth: true
                Layout.fillHeight: true
                spacing: 0

                // The tab strip, with the button that brings back a folded left bar.
                Item {
                    Layout.fillWidth: true
                    Layout.preferredHeight: 44

                    RowLayout {
                        anchors.fill: parent
                        spacing: 0

                        Rectangle {
                            objectName: "sidebarExpandButton"
                            Layout.preferredWidth: 40
                            Layout.fillHeight: true
                            visible: !workspace.sidebarOpen
                            color: expandHover.hovered ? theme.surface : "transparent"

                            Accessible.role: Accessible.Button
                            Accessible.name: qsTr("Show the left bar (Ctrl+B)")

                            Icon {
                                anchors.centerIn: parent
                                name: "sidebar"
                                size: 16
                                color: theme.muted
                            }
                            Divider {
                                anchors.right: parent.right
                                anchors.top: parent.top
                                anchors.bottom: parent.bottom
                                vertical: true
                                tone: theme.border
                            }
                            HoverHandler {
                                id: expandHover
                                cursorShape: Qt.PointingHandCursor
                            }
                            TapHandler {
                                onTapped: workspace.toggleSidebar()
                            }
                            ToolTip.visible: expandHover.hovered
                            ToolTip.text: qsTr("Show the left bar (Ctrl+B)")
                            ToolTip.delay: 700
                        }

                        ChatTabs {
                            Layout.fillWidth: true
                            Layout.fillHeight: true
                        }
                    }
                    Divider {
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.bottom: parent.bottom
                        tone: theme.border
                    }
                }

                RowLayout {
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    spacing: 0

                    // The conversation, hidden while a panel is expanded over it.
                    ColumnLayout {
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        visible: !(workspace.drawerTool !== "" && workspace.drawerExpanded)
                        spacing: 0

                        // Where a Claude Code Session is open, when not here (ticket 271).
                        ClaudeBanner {
                            Layout.fillWidth: true
                        }
                        // A new session's worktree being made, or that it could not start (ticket 277).
                        ClaudeStartStrip {
                            Layout.fillWidth: true
                        }
                        // The CLI runs in the mode that skips every permission (ticket 274 review).
                        ClaudeBypassWarning {
                            Layout.fillWidth: true
                        }
                        ChatStream {
                            Layout.fillWidth: true
                            Layout.fillHeight: true
                        }
                        Composer {
                            Layout.fillWidth: true
                        }
                    }

                    ContextPanel {
                        Layout.fillHeight: true
                        Layout.fillWidth: workspace.drawerExpanded
                        Layout.preferredWidth: 390
                    }

                    RightBar {
                        Layout.fillHeight: true
                        Layout.preferredWidth: implicitWidth
                    }
                }
            }
        }

        LoginView {
            anchors.fill: parent
            visible: session.state === "signedOut" || session.state === "signingIn"
        }

        // The situation of a thread, chosen from the button of its card.
        SituationMenu {
            anchors.fill: parent
        }

        ShortcutsOverlay {
            anchors.fill: parent
            visible: win.signedIn && workspace.shortcutsOpen
        }

        // What is asked before a project's local chat starts (ticket 277). Loaded only while open:
        // its text fields would otherwise hold the keyboard and the single-key shortcuts would give way.
        Loader {
            anchors.fill: parent
            active: win.signedIn && workspace.openFolderOpen
            sourceComponent: OpenFolder {
                anchors.fill: parent
                visible: true
            }
        }

        // The icon of the left bar, the "+" of the tabs and Alt+T: the new chat, which asks for the
        // Project (ticket 285). Loaded only while open, like the one above.
        Loader {
            anchors.fill: parent
            active: win.signedIn && workspace.newChatOpen
            sourceComponent: NewChat {
                anchors.fill: parent
            }
        }

        // The models of this computer: download, check and delete them (ticket #531). Loaded only while open, like the ones above.
        Loader {
            anchors.fill: parent
            active: win.signedIn && workspace.modelsOpen
            sourceComponent: ModelsView {
                anchors.fill: parent
            }
        }

        // The choice of the model that answers (`/model`, or the chip of the composer). Loaded only while open, like the ones above.
        Loader {
            id: modelSheet

            anchors.fill: parent
            active: win.signedIn && chat.picker.open
            focus: active
            sourceComponent: ModelSheet {
                anchors.fill: parent
            }
        }

        // A Claude Code turn is running and a tab or the app is closing (ticket 272).
        CloseConfirm {
            anchors.fill: parent
        }
    }
}
