import QtQuick
import QtQuick.Layouts

// What is asked before Claude Code starts in the folder of a project's new chat, over a dimmed
// window. Two steps, all state in `claudeOpen`: the optional name and a new git worktree, and,
// only for a folder Claude Code does not know yet, a confirmation. Esc or a click outside closes it.
Rectangle {
    id: root

    readonly property string step: claudeOpen.step

    objectName: "openFolder"
    visible: workspace.openFolderOpen
    color: theme.scrim

    // Made when the flow opens (Main.qml loads it only then, so a closed one holds no focus).
    Component.onCompleted: nameField.forceActiveFocus()
    onStepChanged: if (step === "options") nameField.forceActiveFocus()

    MouseArea {
        anchors.fill: parent
        onClicked: claudeOpen.cancel()
    }

    Rectangle {
        anchors.centerIn: parent
        width: Math.min(Math.round(520 * theme.textScale), parent.width - 32)
        implicitHeight: card.implicitHeight + 40
        height: implicitHeight
        radius: theme.corners[14]
        color: theme.surface
        border.width: 1
        border.color: theme.border

        // Swallows clicks, so only the dimmed area closes the window.
        MouseArea {
            anchors.fill: parent
        }

        ColumnLayout {
            id: card
            anchors.fill: parent
            anchors.margins: 20
            spacing: 12

            RowLayout {
                Layout.fillWidth: true

                Icon {
                    name: "claude"
                    size: 14
                    color: theme.brandText
                }
                Text {
                    objectName: "openFolderTitle"
                    Layout.fillWidth: true
                    text: root.step === "confirm" ? qsTr("Open an unknown folder?")
                          : qsTr("New chat in %1").arg(claudeOpen.projectName)
                    color: theme.fg
                    font.pixelSize: theme.textHeadline
                    font.family: theme.display
                    elide: Text.ElideRight
                }
                IconButton {
                    objectName: "openFolderClose"
                    icon: "close"
                    iconSize: 14
                    tip: qsTr("Close (Esc)")
                    onClicked: claudeOpen.cancel()
                }
            }
            Divider {
                Layout.fillWidth: true
            }

            // ---- 1. The name and the worktree ----
            ColumnLayout {
                Layout.fillWidth: true
                Layout.minimumWidth: 0
                Layout.preferredWidth: card.width
                Layout.maximumWidth: card.width
                visible: root.step === "options"
                spacing: 12

                // The folder of a project's chat is its linked one; it is changed there. A model of this computer needs none.
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    visible: claudeOpen.folder !== "" && claudeOpen.programNeedsFolder

                    Icon {
                        name: "files"
                        size: 16
                        color: theme.brandText
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 0

                        Text {
                            objectName: "openFolderChosen"
                            Layout.fillWidth: true
                            text: claudeOpen.folderLabel
                            color: theme.fg
                            font.pixelSize: theme.textTitle
                            font.weight: Font.Medium
                            elide: Text.ElideRight
                        }
                        Text {
                            objectName: "openFolderChosenPath"
                            Layout.fillWidth: true
                            text: claudeOpen.shortFolder
                            color: theme.muted
                            font.pixelSize: theme.textSmall
                            font.family: theme.mono
                            elide: Text.ElideMiddle
                        }
                    }
                }

                // A project with no folder here: the programs that work on files need one, and it is linked right here.
                ColumnLayout {
                    id: noFolder

                    objectName: "openFolderNone"
                    Layout.fillWidth: true
                    visible: claudeOpen.folder === ""
                    spacing: 6
                    property bool picking: false

                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8

                        Icon {
                            name: "files"
                            size: 16
                            color: theme.muted
                        }
                        Text {
                            Layout.fillWidth: true
                            text: qsTr("No folder linked on this computer. With one, the chat works on its files.")
                            color: theme.muted
                            font.pixelSize: theme.textSmall
                            wrapMode: Text.Wrap
                        }
                        DialogButton {
                            objectName: "openFolderLink"
                            label: qsTr("Link a folder")
                            onClicked: {
                                folderLinks.clearError();
                                noFolder.picking = !noFolder.picking;
                            }
                        }
                    }
                    FolderPicker {
                        Layout.fillWidth: true
                        prefix: "openFolderPick"
                        visible: noFolder.picking
                        error: folderLinks.error
                        onPicked: path => {
                            if (!claudeOpen.linkFolder(path))
                                return;
                            noFolder.picking = false;
                            nameField.forceActiveFocus();
                        }
                    }
                }

                // Which program the chat is made with: only when this computer has more than one.
                ColumnLayout {
                    objectName: "openFolderPrograms"
                    Layout.fillWidth: true
                    visible: claudeOpen.programs.length > 1
                    spacing: 4

                    Text {
                        text: qsTr("Program")
                        color: theme.muted
                        font.pixelSize: theme.textSmall
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8

                        Repeater {
                            model: claudeOpen.programs

                            DialogButton {
                                required property var modelData
                                objectName: "openFolderProgram-" + modelData.id
                                primary: claudeOpen.program === modelData.id
                                label: modelData.name
                                Accessible.checked: claudeOpen.program === modelData.id
                                onClicked: claudeOpen.program = modelData.id
                            }
                        }
                        Item {
                            Layout.fillWidth: true
                        }
                    }
                }

                // The model of this computer that answers: the ones already downloaded, each with who made it.
                ColumnLayout {
                    objectName: "openFolderModels"
                    Layout.fillWidth: true
                    visible: claudeOpen.models.length > 0
                    spacing: 4

                    Text {
                        text: qsTr("Model")
                        color: theme.muted
                        font.pixelSize: theme.textSmall
                    }
                    Flow {
                        Layout.fillWidth: true
                        spacing: 8

                        Repeater {
                            model: claudeOpen.models

                            DialogButton {
                                required property var modelData
                                objectName: "openFolderModel-" + modelData.id
                                primary: claudeOpen.model === modelData.id
                                label: modelData.name + " · " + modelData.company
                                Accessible.checked: claudeOpen.model === modelData.id
                                onClicked: claudeOpen.model = modelData.id
                            }
                        }
                    }
                    Text {
                        Layout.fillWidth: true
                        text: qsTr("The model answers on this computer, without a server.")
                        color: theme.muted
                        font.pixelSize: theme.textSmall
                        wrapMode: Text.Wrap
                    }
                }

                ColumnLayout {
                    Layout.fillWidth: true
                    visible: claudeOpen.programStartOptions
                    spacing: 4

                    Text {
                        text: qsTr("Session name (optional)")
                        color: theme.muted
                        font.pixelSize: theme.textSmall
                    }
                    Field {
                        id: nameField
                        objectName: "openFolderName"
                        Layout.fillWidth: true
                        text: claudeOpen.name
                        placeholder: qsTr("The first message names the chat when empty")
                        onTextChanged: claudeOpen.name = text
                        onAccepted: claudeOpen.submit()
                    }
                }

                // A new worktree: only in a git repository.
                RowLayout {
                    id: worktreeRow
                    objectName: "openFolderWorktree"
                    Layout.fillWidth: true
                    visible: claudeOpen.isGit && claudeOpen.programStartOptions
                    spacing: 10

                    activeFocusOnTab: true
                    Keys.onSpacePressed: claudeOpen.useWorktree = !claudeOpen.useWorktree
                    Keys.onReturnPressed: claudeOpen.useWorktree = !claudeOpen.useWorktree
                    Keys.onEnterPressed: claudeOpen.useWorktree = !claudeOpen.useWorktree

                    Accessible.role: Accessible.CheckBox
                    Accessible.name: qsTr("Start in a new git worktree")
                    Accessible.checked: claudeOpen.useWorktree

                    Rectangle {
                        Layout.preferredWidth: 18
                        Layout.preferredHeight: 18
                        Layout.alignment: Qt.AlignTop
                        radius: theme.corners[4]
                        color: claudeOpen.useWorktree ? theme.brand : "transparent"
                        border.width: 1
                        border.color: claudeOpen.useWorktree ? theme.brand : theme.input

                        Text {
                            anchors.centerIn: parent
                            visible: claudeOpen.useWorktree
                            text: "✓"
                            color: theme.primaryFg
                            font.pixelSize: theme.textBody
                        }
                        FocusRing {
                            control: worktreeRow
                            cornerRadius: parent.radius
                            outset: 3
                        }
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 2

                        Text {
                            Layout.fillWidth: true
                            text: qsTr("Start in a new git worktree")
                            color: theme.fg
                            font.pixelSize: theme.textLabel
                        }
                        Text {
                            Layout.fillWidth: true
                            text: qsTr("Claude Code makes the worktree and runs the repository's own setup hooks, so it can take a few minutes before the session answers.")
                            color: theme.muted
                            font.pixelSize: theme.textSmall
                            wrapMode: Text.Wrap
                        }
                    }
                    TapHandler {
                        onTapped: claudeOpen.useWorktree = !claudeOpen.useWorktree
                    }

                    HoverHandler {
                        cursorShape: Qt.PointingHandCursor
                    }
                }

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    Item {
                        Layout.fillWidth: true
                    }
                    DialogButton {
                        objectName: "openFolderCancel"
                        label: qsTr("Cancel")
                        onClicked: claudeOpen.cancel()
                    }
                    DialogButton {
                        objectName: "openFolderStart"
                        primary: true
                        label: qsTr("Start chat")
                        onClicked: claudeOpen.submit()
                    }
                }
            }

            // ---- 2. A folder Claude Code does not know ----
            ColumnLayout {
                Layout.fillWidth: true
                Layout.minimumWidth: 0
                Layout.preferredWidth: card.width
                Layout.maximumWidth: card.width
                visible: root.step === "confirm"
                spacing: 12

                Text {
                    objectName: "openFolderConfirmPath"
                    Layout.fillWidth: true
                    text: claudeOpen.shortFolder
                    color: theme.fg
                    font.pixelSize: theme.textLabel
                    font.family: theme.mono
                    elide: Text.ElideMiddle
                }
                Text {
                    objectName: "openFolderConfirmBody"
                    Layout.fillWidth: true
                    text: qsTr("Claude Code has not been trusted in this folder yet. A session started from here runs without Claude Code's own trust question, so the folder's settings, hooks and MCP servers take effect at once. Only open folders you trust.")
                    color: theme.fg
                    font.pixelSize: theme.textBody
                    wrapMode: Text.Wrap
                }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    Item {
                        Layout.fillWidth: true
                    }
                    DialogButton {
                        objectName: "openFolderConfirmBack"
                        label: qsTr("Back")
                        onClicked: claudeOpen.back()
                    }
                    DialogButton {
                        objectName: "openFolderConfirmOpen"
                        primary: true
                        label: qsTr("I trust it, open")
                        onClicked: claudeOpen.confirm()
                    }
                }
            }
        }
    }
}
