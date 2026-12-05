import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The frame of the panel that opens beside the chat when a right-bar item is
// chosen (or Alt+1..4): a header with its title, "Expand" (over the whole chat
// area) and close, then the panel itself. Tickets 264 to 266 fill the panels.
Rectangle {
    id: root

    objectName: "contextDrawer"
    color: theme.surface
    visible: workspace.drawerTool !== ""

    readonly property string tool: workspace.drawerTool
    readonly property var meta: ({
        "project": {"title": qsTr("Project"), "icon": "tasks"},
        "worktree": {"title": qsTr("Worktree & deploy"), "icon": "worktree"},
        "commits": {"title": qsTr("Commits"), "icon": "commits"},
        "files": {"title": qsTr("Files"), "icon": "files"},
        "artifacts": {"title": qsTr("Artifacts"), "icon": "artifacts"},
        "browser": {"title": qsTr("Browser"), "icon": "browser"},
        "terminal": {"title": qsTr("Terminal"), "icon": "terminal"},
        "subagents": {"title": qsTr("Subagents"), "icon": "subagents"},
        "context": {"title": qsTr("Context"), "icon": "context"}
    })
    readonly property var current: meta[tool] || {"title": "", "icon": "files"}

    Divider {
        anchors.left: parent.left
        anchors.top: parent.top
        anchors.bottom: parent.bottom
        vertical: true
        tone: theme.border
        visible: !workspace.drawerExpanded
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        Item {
            Layout.fillWidth: true
            Layout.preferredHeight: 40

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 14
                anchors.rightMargin: 10
                spacing: 8

                Icon {
                    name: root.current.icon
                    size: 15
                    color: theme.brand
                }
                Label {
                    objectName: "drawerTitle"
                    Layout.fillWidth: true
                    text: root.current.title
                    color: theme.fg
                    font.pixelSize: 13
                    font.weight: Font.DemiBold
                    elide: Text.ElideRight
                }
                Rectangle {
                    objectName: "drawerExpand"
                    implicitWidth: expandLabel.implicitWidth + 16
                    implicitHeight: 24
                    radius: Math.min(4, theme.radius)
                    color: expandHover.hovered ? theme.surfaceAlt : "transparent"
                    border.width: 1
                    border.color: theme.border

                    Accessible.role: Accessible.Button
                    Accessible.name: expandLabel.text

                    Label {
                        id: expandLabel
                        anchors.centerIn: parent
                        text: workspace.drawerExpanded ? qsTr("Split") : qsTr("Expand")
                        color: theme.muted
                        font.pixelSize: 12
                    }
                    HoverHandler {
                        id: expandHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: workspace.toggleDrawerExpanded()
                    }
                }
                IconButton {
                    objectName: "drawerClose"
                    implicitWidth: 26
                    implicitHeight: 26
                    icon: "close"
                    iconSize: 14
                    outlined: false
                    tip: qsTr("Close (Esc)")
                    onClicked: workspace.closeTool()
                }
            }
            Divider {
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: parent.bottom
            }
        }

        // One panel at a time, made only while it is open.
        Loader {
            Layout.fillWidth: true
            Layout.fillHeight: true
            sourceComponent: {
                switch (root.tool) {
                case "project":
                    return project;
                case "worktree":
                    return worktree;
                case "commits":
                    return commits;
                case "files":
                    return files;
                case "artifacts":
                    return artifacts;
                case "browser":
                    return browser;
                case "terminal":
                    return terminal;
                case "subagents":
                    return subagents;
                case "context":
                    return usage;
                default:
                    return null;
                }
            }
        }
    }

    Component {
        id: project
        ProjectPanel {
        }
    }
    Component {
        id: worktree
        WorktreePanel {
        }
    }
    Component {
        id: commits
        CommitsPanel {
        }
    }
    Component {
        id: files
        FilesPanel {
        }
    }
    Component {
        id: artifacts
        ArtifactsPanel {
        }
    }
    Component {
        id: browser
        BrowserPanel {
        }
    }
    Component {
        id: terminal
        TerminalPanel {
        }
    }
    Component {
        id: subagents
        SubagentsPanel {
        }
    }
    Component {
        id: usage
        ContextUsagePanel {
        }
    }
}
