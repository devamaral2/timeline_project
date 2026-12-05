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

    PanelEmpty {
        objectName: "projectEmpty"
        anchors.fill: parent
        visible: !inspector.hasConversation
        icon: "tasks"
        message: qsTr("Open a conversation to see its project")
    }

    Flickable {
        id: flick

        anchors.fill: parent
        visible: inspector.hasConversation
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

            ProjectMark {
                objectName: "projectHeader"
                Layout.fillWidth: true
                projectName: inspector.projectName
                personal: inspector.projectPersonal
                size: 18
                nameSize: theme.textLarge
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
                    radius: Math.min(4, theme.radius)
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
                        radius: Math.min(4, theme.radius)
                        color: taskHover.hovered && modelData.kind === "chat" ? theme.surface : "transparent"

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 6
                            anchors.rightMargin: 6
                            spacing: 8

                            Icon {
                                name: taskRow.modelData.kind === "chat" ? "tasks" : "agenda"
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
                        radius: Math.min(4, theme.radius)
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
