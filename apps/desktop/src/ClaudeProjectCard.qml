import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// Where a local chat runs (tickets 273 and 289): the folder Claude Code runs in and the repository
// that folder sits in, read from the same worktree the other panels use (`worktree`). Nothing to
// change here: the chat stays in the folder it started in. Part of the Project panel, below the
// project and its folder link.
ColumnLayout {
    id: root

    objectName: "claudeProjectPanel"
    spacing: 14

    Wording {
        id: wording
    }

    readonly property var claudeSession: inspector.claude
    readonly property bool inRepository: worktree.available
    readonly property string repositoryName: worktree.repoPath.split("/").pop()

    RowLayout {
        Layout.fillWidth: true
        spacing: 10

        Icon {
            name: "claude"
            size: 18
            color: theme.brandText
        }
        Label {
            objectName: "claudeProjectTitle"
            Layout.fillWidth: true
            text: root.claudeSession.title ? root.claudeSession.title : qsTr("New chat task")
            color: theme.fg
            font.pixelSize: theme.textLarge
            font.weight: Font.DemiBold
            elide: Text.ElideRight
        }
    }

    Label {
        Layout.fillWidth: true
        text: qsTr("%1 answers on this computer, in this folder: the worktree, commits, files, terminal and browser follow it.").arg(wording.programName())
        color: theme.muted
        font.pixelSize: theme.textBody
        wrapMode: Text.Wrap
    }

    GridLayout {
        Layout.fillWidth: true
        columns: 2
        columnSpacing: 12
        rowSpacing: 8

        Label { text: qsTr("Folder");color: theme.muted; font.pixelSize: theme.textBody; Layout.alignment: Qt.AlignTop }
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
