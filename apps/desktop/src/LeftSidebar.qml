import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The left bar: the three modes, search, collapse, then the list of the active
// mode, the execution drawer and a quiet footer. TasksView, AgendaView and
// ArtifactsView (tickets 261 and 262) fill the list area.
Rectangle {
    id: root

    objectName: "leftSidebar"
    color: theme.bg

    readonly property string modeLabel: {
        switch (workspace.sidebarMode) {
        case "agenda":
            return qsTr("Agenda");
        case "artifacts":
            return qsTr("Artifacts");
        case "claude":
            return qsTr("Claude");
        default:
            return qsTr("Tasks");
        }
    }

    Divider {
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.bottom: parent.bottom
        vertical: true
        tone: theme.border
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.rightMargin: 1
        spacing: 0

        // Header: the mode switcher, then search and collapse.
        Item {
            Layout.fillWidth: true
            Layout.preferredHeight: 44

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 10
                anchors.rightMargin: 10
                spacing: 4

                IconButton {
                    objectName: "modeAgenda"
                    icon: "agenda"
                    tip: qsTr("Agenda")
                    active: workspace.sidebarMode === "agenda"
                    onClicked: workspace.setSidebarMode("agenda")
                }
                IconButton {
                    objectName: "modeTasks"
                    icon: "tasks"
                    tip: qsTr("Chat tasks (Ctrl+Shift+A)")
                    active: workspace.sidebarMode === "tasks"
                    onClicked: workspace.setSidebarMode("tasks")
                }
                IconButton {
                    objectName: "modeArtifacts"
                    icon: "artifacts"
                    tip: qsTr("Artifacts (Ctrl+Shift+A)")
                    active: workspace.sidebarMode === "artifacts"
                    onClicked: workspace.setSidebarMode("artifacts")
                }
                IconButton {
                    objectName: "modeClaude"
                    icon: "claude"
                    tip: qsTr("Claude Code sessions (Ctrl+Shift+A)")
                    active: workspace.sidebarMode === "claude"
                    onClicked: workspace.setSidebarMode("claude")
                }
                Label {
                    objectName: "sidebarModeLabel"
                    Layout.fillWidth: true
                    Layout.leftMargin: 4
                    text: root.modeLabel
                    color: theme.muted
                    font.pixelSize: theme.textBody
                    font.weight: Font.Medium
                    elide: Text.ElideRight
                }
                IconButton {
                    objectName: "newChatButton"
                    implicitWidth: 26
                    implicitHeight: 26
                    icon: "plus"
                    iconSize: 14
                    outlined: false
                    tip: qsTr("New chat (Alt+T)")
                    onClicked: workspace.requestNewChat()
                }
                IconButton {
                    objectName: "sidebarSearchButton"
                    implicitWidth: 26
                    implicitHeight: 26
                    icon: "search"
                    iconSize: 14
                    outlined: false
                    active: workspace.sidebarSearchOpen
                    tip: qsTr("Search")
                    onClicked: workspace.toggleSearch()
                }
                IconButton {
                    objectName: "sidebarCollapseButton"
                    implicitWidth: 26
                    implicitHeight: 26
                    icon: "sidebar"
                    iconSize: 14
                    outlined: false
                    tip: qsTr("Hide the left bar (Ctrl+B)")
                    onClicked: workspace.toggleSidebar()
                }
            }
            Divider {
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: parent.bottom
                tone: theme.border
            }
        }

        // The search field opens from the magnifier and takes the keyboard.
        Item {
            Layout.fillWidth: true
            Layout.preferredHeight: visible ? 46 : 0
            visible: workspace.sidebarSearchOpen
            onVisibleChanged: if (visible) searchField.forceActiveFocus()

            Field {
                id: searchField
                objectName: "sidebarSearch"
                anchors.fill: parent
                anchors.margins: 8
                anchors.topMargin: 8
                placeholder: workspace.sidebarMode === "claude" ? qsTr("Filter sessions by name, folder or branch…")
                             : qsTr("Filter agenda, tasks or artifacts…")
                text: workspace.sidebarSearch
                onTextChanged: workspace.sidebarSearch = text
            }
            Divider {
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: parent.bottom
            }
        }

        // One list per mode; the mode picks which one shows.
        StackLayout {
            objectName: "sidebarList"
            Layout.fillWidth: true
            Layout.fillHeight: true
            currentIndex: Math.max(0, ["agenda", "tasks", "artifacts", "claude"].indexOf(workspace.sidebarMode))

            AgendaView {
            }
            TasksView {
            }
            ArtifactsView {
            }
            ClaudeView {
            }
        }

        // Work in progress, above the footer, in every mode (ticket 261).
        ExecutionDrawer {
            Layout.fillWidth: true
        }

        Divider {
            Layout.fillWidth: true
        }
        Item {
            objectName: "sidebarFooter"
            Layout.fillWidth: true
            Layout.preferredHeight: 36

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 12
                anchors.rightMargin: 12
                spacing: 6

                Rectangle {
                    implicitWidth: 8
                    implicitHeight: 8
                    radius: Math.min(4, theme.radius)
                    color: theme.brand
                }
                Label {
                    Layout.fillWidth: true
                    text: session.baseUrl.replace(/^https?:\/\//, "")
                    color: theme.muted
                    font.pixelSize: theme.textBody
                    elide: Text.ElideRight
                }
                Label {
                    text: session.name !== "" ? session.name : session.email
                    color: theme.muted
                    font.pixelSize: theme.textBody
                    font.family: theme.mono
                    elide: Text.ElideRight
                    Layout.maximumWidth: Math.round(100 * theme.textScale)
                }
            }
        }
    }
}
