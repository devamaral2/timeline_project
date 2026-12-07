import QtQuick
import QtQuick.Layouts

// The right bar, "Linha Pura": 178 px with a label on every row, 44 px folded
// to icons (the label becomes the tooltip). Five groups split by 1 px lines:
// Project | Worktree, Commits | Files, Artifacts | Browser, Terminal |
// Subagents, Context. Clicking a row opens its panel beside the chat, and the
// same row again closes it (see Workspace::toggleTool). The rows say what the
// conversation in front has (branch and commits from `worktree`, artifacts,
// subagents and context from `inspector`) and stay quiet when there is none.
Rectangle {
    id: root

    objectName: "rightBar"
    color: theme.bg
    implicitWidth: folded ? 44 : 178

    readonly property bool folded: workspace.rightBarCollapsed
    readonly property bool conversation: inspector.hasConversation
    // A local chat in front: the bar describes its folder, its subagents
    // and the usage Claude Code reported. The share of the context is exact only once Claude
    // Code has reported the window of the model; until then it is over a guessed one ("≈").
    readonly property bool claude: inspector.claudeActive
    readonly property string folderName: inspector.claude.folderLabel ? inspector.claude.folderLabel : "—"
    // The project of the tab in front: a local chat has it from the start (the inspector only
    // knows the project of a conversation it reads from the server).
    readonly property string projectName: claude ? workspace.activeProjectName : inspector.projectName
    readonly property string projectGlyph: claude ? workspace.activeProjectGlyph : inspector.projectGlyph
    readonly property int projectHue: claude ? workspace.activeProjectHue : inspector.projectHue
    readonly property int percent: inspector.contextPercent
    readonly property string contextText: percent < 0 ? qsTr("context")
                                          : claude && inspector.context.windowReported === true ? qsTr("%1% of context").arg(percent)
                                          : qsTr("≈%1% of context").arg(percent)

    Divider {
        anchors.left: parent.left
        anchors.top: parent.top
        anchors.bottom: parent.bottom
        vertical: true
        tone: theme.border
    }

    // Expanded: the toggle sits at the top right of the project row.
    IconButton {
        objectName: "rightBarToggle"
        x: root.folded ? (root.width - width) / 2 : root.width - width - 10
        y: 10
        implicitWidth: root.folded ? 30 : 22
        implicitHeight: root.folded ? 24 : 22
        icon: root.folded ? "chevronLeft" : "chevronRight"
        iconSize: 13
        outlined: false
        tip: root.folded ? qsTr("Expand the right bar (])") : qsTr("Fold the right bar to icons (])")
        onClicked: workspace.toggleRightBar()
    }

    component Rule: Divider {
        Layout.fillWidth: !root.folded
        Layout.preferredWidth: root.folded ? 20 : -1
        Layout.alignment: root.folded ? Qt.AlignHCenter : Qt.AlignLeft
        Layout.topMargin: 8
        Layout.bottomMargin: 8
        Layout.leftMargin: root.folded ? 0 : 6
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.topMargin: 10
        anchors.bottomMargin: 10
        anchors.leftMargin: root.folded ? 0 : 9
        anchors.rightMargin: root.folded ? 0 : 8
        spacing: 0

        // Group 1: the project. Folded, its row sits under the fold button.
        ColumnLayout {
            objectName: "rightBarGroup-1"
            Layout.fillWidth: true
            spacing: 4

            Item {
                visible: root.folded
                Layout.preferredHeight: 24
            }
            RailItem {
                tool: "project"
                Layout.rightMargin: root.folded ? 0 : 26
                label: root.projectName !== "" ? root.projectName
                       : root.claude ? root.folderName : root.conversation ? "—" : qsTr("No conversation")
                tip: root.claude ? qsTr("Folder: %1").arg(inspector.claude.folder)
                     : root.projectName !== "" ? qsTr("Project: %1").arg(root.projectName) : qsTr("Project")
                icon: root.projectName !== "" ? "" : root.claude ? "claude" : "tasks"
                // The project's name (without one, a session's folder) is the row's title; without
                // a conversation the plain muted label is shorter and fits beside the toggle.
                bold: root.conversation || root.claude
                labelColor: root.conversation || root.claude ? theme.fg : theme.muted

                ProjectGlyph {
                    anchors.centerIn: parent
                    visible: root.projectName !== ""
                    size: 15
                    glyph: root.projectGlyph
                    hue: root.projectHue
                }
            }
        }

        Rule {
            objectName: "rightBarDivider-1"
        }

        // Group 2: worktree and commits.
        ColumnLayout {
            objectName: "rightBarGroup-2"
            Layout.fillWidth: true
            spacing: 2

            RailItem {
                tool: "worktree"
                icon: "worktree"
                mono: true
                pulsing: worktree.deployRunning
                label: worktree.available ? worktree.branch : qsTr("worktree")
                tip: worktree.available ? qsTr("Worktree: %1").arg(worktree.branch) : qsTr("Worktree")
            }
            RailItem {
                tool: "commits"
                icon: "commits"
                // Which count it is: commits ahead of the base branch, or the
                // last two weeks when there is no base (or on main).
                label: !worktree.available ? qsTr("commits")
                       : worktree.commitsScope === "recent" ? qsTr("%n commits · %1d", "", worktree.commitCount).arg(worktree.recentDays)
                                                            : qsTr("%n commits ahead", "", worktree.commitCount)
                tip: !worktree.available ? qsTr("Commits")
                     : worktree.commitsScope === "recent" ? qsTr("Commits of the last %n days", "", worktree.recentDays)
                                                          : qsTr("Commits not yet in %1").arg(worktree.commitsBase)
            }
        }

        Rule {
            objectName: "rightBarDivider-2"
        }

        // Group 3: files and artifacts.
        ColumnLayout {
            objectName: "rightBarGroup-3"
            Layout.fillWidth: true
            spacing: 2

            RailItem {
                tool: "files"
                icon: "files"
                label: qsTr("files")
                tip: qsTr("Files (Alt+1)")
            }
            RailItem {
                tool: "artifacts"
                icon: "artifacts"
                label: root.conversation ? qsTr("%n artifacts", "", inspector.artifactsCount) : qsTr("artifacts")
                tip: root.conversation ? qsTr("%n artifacts (Alt+2)", "", inspector.artifactsCount) : qsTr("Artifacts (Alt+2)")
            }
        }

        Rule {
            objectName: "rightBarDivider-3"
        }

        // Group 4: browser and terminal.
        ColumnLayout {
            objectName: "rightBarGroup-4"
            Layout.fillWidth: true
            spacing: 2

            RailItem {
                tool: "browser"
                icon: "browser"
                label: qsTr("browser")
                tip: qsTr("Browser (Alt+3)")
            }
            RailItem {
                tool: "terminal"
                icon: "terminal"
                label: qsTr("terminal")
                tip: qsTr("Terminal (Alt+4)")
            }
        }

        Rule {
            objectName: "rightBarDivider-4"
        }

        // Group 5: subagents and context. Only a percentage, never the tokens.
        ColumnLayout {
            objectName: "rightBarGroup-5"
            Layout.fillWidth: true
            spacing: 2

            RailItem {
                tool: "subagents"
                icon: "subagents"
                pulsing: inspector.runningSubagents > 0
                label: root.conversation || root.claude ? qsTr("%n subagents", "", inspector.subagentsCount) : qsTr("subagents")
                tip: inspector.runningSubagents > 0 ? qsTr("%1 · %n running", "", inspector.runningSubagents).arg(label) : label
            }
            RailItem {
                tool: "context"
                label: root.contextText

                ContextRing {
                    anchors.centerIn: parent
                    size: 14
                    percent: root.percent
                }
            }
        }

        Item {
            Layout.fillHeight: true
        }
    }
}
