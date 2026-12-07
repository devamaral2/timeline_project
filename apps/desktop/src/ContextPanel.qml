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
                    visible: root.tool !== "context" && root.tool !== "project"
                    name: root.current.icon
                    size: 15
                    color: theme.brand
                }
                // The context panel shows its ring, the project panel the project's mark.
                ContextRing {
                    visible: root.tool === "context"
                    size: 15
                    percent: inspector.contextPercent
                }
                ProjectGlyph {
                    objectName: "contextPanelProject"
                    visible: root.tool === "project" && inspector.projectName !== "" && !inspector.claudeActive
                    size: 15
                    glyph: inspector.projectGlyph
                    hue: inspector.projectHue
                }
                Icon {
                    visible: root.tool === "project" && (inspector.projectName === "" || inspector.claudeActive)
                    name: inspector.claudeActive ? "claude" : "tasks"
                    size: 15
                    color: theme.brand
                }
                Label {
                    objectName: "drawerTitle"
                    Layout.fillWidth: true
                    text: root.current.title
                    color: theme.fg
                    font.pixelSize: theme.textLabel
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
                        font.pixelSize: theme.textBody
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
                    return projectView;
                case "worktree":
                    return worktreeView;
                case "commits":
                    return commitsView;
                case "files":
                    return filesView;
                case "artifacts":
                    return artifactsView;
                case "browser":
                    return browserView;
                case "terminal":
                    return terminalView;
                case "subagents":
                    return subagentsView;
                case "context":
                    return usageView;
                default:
                    return null;
                }
            }
        }
    }

    // The ids end in "View" on purpose: a component made here sees the ids of
    // this file before the context objects (`worktree`, `files`, `terminal`...),
    // so a plain id would shadow the object the panel binds to.
    Component {
        id: projectView
        ProjectPanel {
        }
    }
    Component {
        id: worktreeView
        WorktreePanel {
        }
    }
    Component {
        id: commitsView
        CommitsPanel {
        }
    }
    Component {
        id: filesView
        FilesPanel {
        }
    }
    Component {
        id: artifactsView
        ArtifactsPanel {
        }
    }
    Component {
        id: browserView
        BrowserPanel {
        }
    }
    Component {
        id: terminalView
        TerminalPanel {
        }
    }
    Component {
        id: subagentsView
        SubagentsPanel {
        }
    }
    Component {
        id: usageView
        ContextUsagePanel {
        }
    }
}
