import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The conversation's project: its name and description, the newest tasks and
// artifacts (`inspector.projectDetails`, read when the panel opens). A task that
// is a chat opens its tab; an artifact opens in the Artifacts panel.
Item {
    id: root

    objectName: "projectPanel"

    readonly property var details: inspector.projectDetails
    readonly property string loadState: inspector.projectState
    // The list of other projects is open (the conversation can be moved to one).
    property bool picking: false

    // Another conversation, or a finished move, closes the list.
    Connections {
        target: inspector
        function onProjectChanged() {
            root.picking = false
        }
    }

    PanelEmpty {
        objectName: "projectEmpty"
        anchors.fill: parent
        visible: !inspector.hasConversation && !inspector.claudeActive && workspace.activeProjectId === ""
        icon: "chat"
        message: qsTr("Open a conversation to see its project")
    }

    // An engine tab with no project: only where it runs. A local chat has its project, so it gets
    // the panel below, with the same card inside.
    Loader {
        anchors.fill: parent
        anchors.margins: 14
        active: inspector.claudeActive && workspace.activeProjectId === ""
        sourceComponent: Item {
            ClaudeProjectCard {
                width: parent.width
            }
        }
    }

    Flickable {
        id: flick

        anchors.fill: parent
        // A new chat that has its project but no conversation yet has the panel too (its folder).
        visible: workspace.activeProjectId !== "" || (inspector.hasConversation && !inspector.claudeActive)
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

                ProjectMark {
                    objectName: "projectHeader"
                    Layout.fillWidth: true
                    projectName: workspace.activeProjectName
                    // With a conversation the inspector has the newest mark (it also hears the project's
                    // details); a new chat or a Claude Code Session only has the tab's.
                    glyph: inspector.hasConversation ? inspector.projectGlyph : workspace.activeProjectGlyph
                    hue: inspector.hasConversation ? inspector.projectHue : workspace.activeProjectHue
                    size: 18
                    nameSize: theme.textLarge
                }
                PanelButton {
                    objectName: "projectChange"
                    text: qsTr("Move")
                    visible: inspector.hasConversation
                    enabled: inspector.moveState !== "moving"
                    onClicked: root.picking = !root.picking
                }
            }

            // The projects the conversation can move to (the server's list).
            ColumnLayout {
                objectName: "projectPicker"
                Layout.fillWidth: true
                visible: root.picking
                spacing: 2

                Label {
                    text: qsTr("Move this conversation to")
                    color: theme.muted
                    font.pixelSize: theme.textBody
                }
                Repeater {
                    model: inspector.projects

                    delegate: Rectangle {
                        id: pickRow

                        required property var modelData

                        objectName: "projectPick-" + modelData.id
                        Layout.fillWidth: true
                        implicitHeight: 32
                        visible: modelData.id !== inspector.projectId
                        radius: theme.corners[4]
                        color: pickHover.hovered ? theme.surface : "transparent"
                        Accessible.role: Accessible.Button
                        Accessible.name: modelData.name

                        ProjectMark {
                            anchors.fill: parent
                            anchors.leftMargin: 6
                            anchors.rightMargin: 6
                            projectName: pickRow.modelData.name
                            glyph: pickRow.modelData.glyph
                            hue: pickRow.modelData.hue
                            nameBold: false
                            nameSize: theme.textLabel
                        }
                        HoverHandler {
                            id: pickHover
                            cursorShape: Qt.PointingHandCursor
                        }
                        TapHandler {
                            onTapped: inspector.moveToProject(pickRow.modelData.id)
                        }
                    }
                }
            }

            Label {
                objectName: "projectMoveMessage"
                Layout.fillWidth: true
                visible: inspector.moveState === "refused" || inspector.moveState === "failed"
                text: inspector.moveState === "failed" ? qsTr("Could not move the conversation.") : inspector.moveMessage
                color: theme.destructive
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }

            // The folder of this computer the project is linked to (ticket 286): link, change, unlink.
            ColumnLayout {
                id: folderBox

                objectName: "projectFolder"
                Layout.fillWidth: true
                spacing: 6
                // The chooser is open.
                property bool picking: false

                // A folder can vanish while the app runs: read the disk when the panel opens.
                Component.onCompleted: folderLinks.refresh()
                Connections {
                    target: workspace
                    function onActiveConversationChanged() {
                        folderBox.picking = false;
                    }
                }

                Label {
                    Layout.fillWidth: true
                    text: qsTr("Folder on this computer")
                    color: theme.muted
                    font.pixelSize: theme.textBody
                    font.weight: Font.DemiBold
                    font.capitalization: Font.AllUppercase
                    font.letterSpacing: 0.6
                }
                Label {
                    objectName: "projectFolderNone"
                    Layout.fillWidth: true
                    visible: !folderLinks.linked
                    text: qsTr("No folder linked on this computer")
                    color: theme.muted
                    font.pixelSize: theme.textLabel
                    wrapMode: Text.Wrap
                }
                Label {
                    objectName: "projectFolderPathText"
                    Layout.fillWidth: true
                    visible: folderLinks.linked
                    text: folderLinks.shortFolder
                    color: folderLinks.missing ? theme.destructive : theme.fg
                    font.family: theme.mono
                    font.pixelSize: theme.textLabel
                    wrapMode: Text.WrapAnywhere
                }
                Label {
                    objectName: "projectFolderMissing"
                    Layout.fillWidth: true
                    visible: folderLinks.missing
                    text: qsTr("This folder is not there any more. Choose another one or unlink it.")
                    color: theme.destructive
                    font.pixelSize: theme.textBody
                    wrapMode: Text.Wrap
                }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    PanelButton {
                        objectName: "projectFolderLink"
                        text: folderLinks.missing ? qsTr("Choose another folder")
                              : folderLinks.linked ? qsTr("Change folder") : qsTr("Link a folder")
                        onClicked: folderBox.picking = !folderBox.picking
                    }
                    PanelButton {
                        objectName: "projectFolderUnlink"
                        visible: folderLinks.linked
                        text: qsTr("Unlink")
                        onClicked: folderLinks.unlink(workspace.activeProjectId)
                    }
                }
                FolderPicker {
                    Layout.fillWidth: true
                    prefix: "projectFolderPick"
                    visible: folderBox.picking
                    error: folderLinks.error
                    onPicked: path => {
                        if (!folderLinks.link(workspace.activeProjectId, path))
                            return;
                        folderBox.picking = false;
                        // A new chat with nothing in it yet goes on in the folder: its first message would go to the server.
                        if (chat.activeConversationId === "" && chat.activeKind === "task")
                            claudeOpen.openForActiveProject();
                    }
                }
                PanelButton {
                    objectName: "projectFolderChat"
                    visible: folderLinks.linked && !folderLinks.missing
                    text: qsTr("New chat in this folder")
                    onClicked: claudeOpen.openForActiveProject()
                }
            }

            // A local chat: the folder and repository Claude Code runs in.
            Loader {
                Layout.fillWidth: true
                active: inspector.claudeActive && workspace.activeProjectId !== ""
                visible: active
                sourceComponent: ClaudeProjectCard {
                }
            }

            Label {
                objectName: "projectDescription"
                Layout.fillWidth: true
                visible: root.loadState === "ready"
                text: root.details.description ? root.details.description : qsTr("This project has no description.")
                color: root.details.description ? theme.fg : theme.muted
                font.pixelSize: theme.textLabel
                wrapMode: Text.Wrap
            }

            Label {
                objectName: "projectLoading"
                visible: root.loadState === "loading" && !root.details.id
                text: qsTr("Loading…")
                color: theme.muted
                font.pixelSize: theme.textLabel
            }
            RowLayout {
                objectName: "projectFailed"
                Layout.fillWidth: true
                visible: root.loadState === "failed"
                spacing: 10

                Label {
                    Layout.fillWidth: true
                    text: qsTr("Could not read the project.")
                    color: theme.muted
                    font.pixelSize: theme.textLabel
                    wrapMode: Text.Wrap
                }
                Rectangle {
                    objectName: "projectRetry"
                    implicitWidth: retryLabel.implicitWidth + 16
                    implicitHeight: 24
                    radius: theme.corners[4]
                    color: retryHover.hovered ? theme.surfaceAlt : "transparent"
                    border.width: 1
                    border.color: theme.border
                    Accessible.role: Accessible.Button
                    Accessible.name: retryLabel.text

                    Label {
                        id: retryLabel
                        anchors.centerIn: parent
                        text: qsTr("Try again")
                        color: theme.fg
                        font.pixelSize: theme.textBody
                    }
                    HoverHandler {
                        id: retryHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: inspector.refreshProject()
                    }
                }
            }

            // Tasks
            ColumnLayout {
                Layout.fillWidth: true
                visible: root.details.id !== undefined
                spacing: 6

                RowLayout {
                    Layout.fillWidth: true
                    Label {
                        Layout.fillWidth: true
                        text: qsTr("Tasks")
                        color: theme.muted
                        font.pixelSize: theme.textBody
                        font.weight: Font.DemiBold
                        font.capitalization: Font.AllUppercase
                        font.letterSpacing: 0.6
                    }
                    Label {
                        objectName: "projectTasksTotal"
                        text: root.details.tasksTotal !== undefined ? root.details.tasksTotal : ""
                        color: theme.muted
                        font.family: theme.mono
                        font.pixelSize: theme.textBody
                    }
                }
                Label {
                    Layout.fillWidth: true
                    visible: root.details.tasks !== undefined && root.details.tasks.length === 0
                    text: qsTr("No tasks in this project yet.")
                    color: theme.muted
                    font.pixelSize: theme.textLabel
                }
                Repeater {
                    model: root.details.tasks !== undefined ? root.details.tasks : []

                    delegate: Rectangle {
                        id: taskRow

                        required property var modelData

                        objectName: "projectTask-" + modelData.id
                        Layout.fillWidth: true
                        implicitHeight: 32
                        radius: theme.corners[4]
                        color: taskHover.hovered && modelData.kind === "chat" ? theme.surface : "transparent"

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 6
                            anchors.rightMargin: 6
                            spacing: 8

                            Icon {
                                name: taskRow.modelData.kind === "chat" ? "chat" : "agenda"
                                size: 14
                                color: theme.muted
                            }
                            Label {
                                Layout.fillWidth: true
                                text: taskRow.modelData.name
                                color: theme.fg
                                font.pixelSize: theme.textLabel
                                elide: Text.ElideRight
                            }
                        }
                        HoverHandler {
                            id: taskHover
                            cursorShape: taskRow.modelData.kind === "chat" ? Qt.PointingHandCursor : Qt.ArrowCursor
                        }
                        TapHandler {
                            enabled: taskRow.modelData.kind === "chat"
                            onTapped: workspace.openConversation(taskRow.modelData.id, taskRow.modelData.name)
                        }
                    }
                }
            }

            // Artifacts
            ColumnLayout {
                Layout.fillWidth: true
                visible: root.details.id !== undefined
                spacing: 6

                RowLayout {
                    Layout.fillWidth: true
                    Label {
                        Layout.fillWidth: true
                        text: qsTr("Artifacts")
                        color: theme.muted
                        font.pixelSize: theme.textBody
                        font.weight: Font.DemiBold
                        font.capitalization: Font.AllUppercase
                        font.letterSpacing: 0.6
                    }
                    Label {
                        objectName: "projectArtifactsTotal"
                        text: root.details.artifactsTotal !== undefined ? root.details.artifactsTotal : ""
                        color: theme.muted
                        font.family: theme.mono
                        font.pixelSize: theme.textBody
                    }
                }
                Label {
                    Layout.fillWidth: true
                    visible: root.details.artifacts !== undefined && root.details.artifacts.length === 0
                    text: qsTr("No artifacts in this project yet.")
                    color: theme.muted
                    font.pixelSize: theme.textLabel
                }
                Repeater {
                    model: root.details.artifacts !== undefined ? root.details.artifacts : []

                    delegate: Rectangle {
                        id: artifactRow

                        required property var modelData

                        objectName: "projectArtifact-" + modelData.id
                        Layout.fillWidth: true
                        implicitHeight: 32
                        radius: theme.corners[4]
                        color: artifactHover.hovered ? theme.surface : "transparent"

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 6
                            anchors.rightMargin: 6
                            spacing: 8

                            TypeCapsule {
                                type: artifactRow.modelData.type
                                size: 18
                            }
                            Label {
                                Layout.fillWidth: true
                                text: artifactRow.modelData.name
                                color: theme.fg
                                font.pixelSize: theme.textLabel
                                elide: Text.ElideRight
                            }
                        }
                        HoverHandler {
                            id: artifactHover
                            cursorShape: Qt.PointingHandCursor
                        }
                        TapHandler {
                            onTapped: workspace.openArtifact(artifactRow.modelData.id)
                        }
                    }
                }
            }
        }
    }
}
