import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The Project panel of a Claude Code Session (ticket 273): the session's folder
// and the repository it sits in, read from the same worktree the other panels
// use (`worktree`). There is no Candeia project here, so nothing to change.
Item {
    id: root

    objectName: "claudeProjectPanel"

    readonly property var claudeSession: inspector.claude
    readonly property bool inRepository: worktree.available
    readonly property string repositoryName: worktree.repoPath.split("/").pop()

    Flickable {
        id: flick

        anchors.fill: parent
        contentWidth: width
        contentHeight: column.implicitHeight + 28
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: ScrollBar {
        }

        ColumnLayout {
            id: column
            x: 14
            y: 14
            width: flick.width - 28 - 10
            spacing: 14

            RowLayout {
                Layout.fillWidth: true
                spacing: 10

                Icon {
                    name: "claude"
                    size: 18
                    color: theme.brand
                }
                Label {
                    objectName: "claudeProjectTitle"
                    Layout.fillWidth: true
                    text: root.claudeSession.title ? root.claudeSession.title : qsTr("Claude Code Session")
                    color: theme.fg
                    font.pixelSize: theme.textLarge
                    font.weight: Font.DemiBold
                    elide: Text.ElideRight
                }
            }

            Label {
                Layout.fillWidth: true
                text: qsTr("A Claude Code Session. Its folder is the project: the worktree, commits, files, terminal and browser follow it.")
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }

            GridLayout {
                Layout.fillWidth: true
                columns: 2
                columnSpacing: 12
                rowSpacing: 8

                Label { text: qsTr("Folder"); color: theme.muted; font.pixelSize: theme.textBody; Layout.alignment: Qt.AlignTop }
                Label {
                    objectName: "claudeProjectFolder"
                    Layout.fillWidth: true
                    text: root.claudeSession.folder ? root.claudeSession.folder : "—"
                    color: theme.fg
                    font.family: theme.mono
                    font.pixelSize: theme.textBody
                    wrapMode: Text.WrapAnywhere
                }

                Label { visible: root.inRepository; text: qsTr("Repository"); color: theme.muted; font.pixelSize: theme.textBody; Layout.alignment: Qt.AlignTop }
                Label {
                    objectName: "claudeProjectRepository"
                    visible: root.inRepository
                    Layout.fillWidth: true
                    text: root.repositoryName
                    color: theme.fg
                    font.pixelSize: theme.textBody
                    wrapMode: Text.WrapAnywhere
                }

                Label { visible: root.inRepository; text: qsTr("Branch"); color: theme.muted; font.pixelSize: theme.textBody; Layout.alignment: Qt.AlignTop }
                Label {
                    objectName: "claudeProjectBranch"
                    visible: root.inRepository
                    Layout.fillWidth: true
                    text: worktree.branch
                    color: theme.fg
                    font.family: theme.mono
                    font.pixelSize: theme.textBody
                    wrapMode: Text.WrapAnywhere
                }

                Label { visible: root.inRepository; text: qsTr("Worktree"); color: theme.muted; font.pixelSize: theme.textBody; Layout.alignment: Qt.AlignTop }
                Label {
                    objectName: "claudeProjectWorktree"
                    visible: root.inRepository
                    Layout.fillWidth: true
                    text: worktree.isMain ? qsTr("The main checkout") : qsTr("A linked worktree: %1").arg(worktree.name)
                    color: theme.fg
                    font.pixelSize: theme.textBody
                    wrapMode: Text.Wrap
                }
            }

            Label {
                objectName: "claudeProjectLoading"
                visible: !root.inRepository && worktree.loading
                text: qsTr("Loading…")
                color: theme.muted
                font.pixelSize: theme.textLabel
            }
            // Why there is no repository (a plain folder, git failing).
            Label {
                objectName: "claudeProjectNoRepository"
                Layout.fillWidth: true
                visible: !root.inRepository && !worktree.loading
                text: worktree.errorText
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }
        }
    }
}
