import QtQuick
import QtQuick.Layouts

// Ctrl+O: open a folder as a new Claude Code Session, over a dimmed window. Three steps,
// all state in `claudeOpen`: pick the folder (the recent ones on top, a path, the system's
// picker), then the optional name and a new git worktree, and, only for a folder Claude Code
// does not know yet, a confirmation. Esc or a click outside closes it.
Rectangle {
    id: root

    readonly property string step: claudeOpen.step
    // The recent folder under the keyboard (-1: none).
    property int highlighted: -1

    objectName: "openFolder"
    visible: workspace.openFolderOpen
    color: theme.scrim

    function errorText() {
        return claudeOpen.error === "notFound" ? qsTr("That folder does not exist")
               : claudeOpen.error === "notFolder" ? qsTr("That is a file, not a folder") : "";
    }

    // Made when Ctrl+O opens it (Main.qml loads it only then, so a closed one holds no focus).
    Component.onCompleted: pathField.forceActiveFocus()
    onStepChanged: {
        if (step === "choose")
            pathField.forceActiveFocus();
        else if (step === "options")
            nameField.forceActiveFocus();
    }

    MouseArea {
        anchors.fill: parent
        onClicked: claudeOpen.cancel()
    }

    // The system's folder picker, made when asked for.
    Loader {
        id: chooserLoader
        objectName: "openFolderChooser"
    }
    Connections {
        target: chooserLoader.item
        ignoreUnknownSignals: true
        function onPicked(folder) {
            claudeOpen.choose(folder);
        }
    }

    Rectangle {
        anchors.centerIn: parent
        width: Math.min(Math.round(520 * theme.textScale), parent.width - 32)
        implicitHeight: card.implicitHeight + 40
        height: implicitHeight
        radius: Math.min(14, theme.radius)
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
                    color: theme.brand
                }
                Text {
                    objectName: "openFolderTitle"
                    Layout.fillWidth: true
                    text: root.step === "confirm" ? qsTr("Open an unknown folder?")
                          : claudeOpen.projectName !== "" ? qsTr("New chat in %1").arg(claudeOpen.projectName)
                          : qsTr("Open a folder")
                    color: theme.fg
                    font.pixelSize: theme.textHeadline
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

            // ---- 1. The folder ----
            ColumnLayout {
                Layout.fillWidth: true
                Layout.minimumWidth: 0
                Layout.preferredWidth: card.width
                Layout.maximumWidth: card.width
                visible: root.step === "choose"
                spacing: 8

                Text {
                    Layout.fillWidth: true
                    visible: claudeOpen.recent.length > 0
                    text: qsTr("Recent folders")
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                }
                Text {
                    objectName: "openFolderNoRecent"
                    Layout.fillWidth: true
                    visible: claudeOpen.recent.length === 0
                    text: qsTr("No recent folders yet: type a path or choose one.")
                    color: theme.muted
                    font.pixelSize: theme.textLabel
                    wrapMode: Text.Wrap
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 0

                    Repeater {
                        model: claudeOpen.recent

                        delegate: Rectangle {
                            id: row

                            required property var modelData
                            required property int index

                            objectName: "openFolderRecent-" + index
                            Layout.fillWidth: true
                            implicitHeight: 34
                            radius: Math.min(4, theme.radius)
                            color: root.highlighted === index || rowHover.hovered ? theme.hover : "transparent"

                            Accessible.role: Accessible.Button
                            Accessible.name: modelData.path

                            RowLayout {
                                anchors.fill: parent
                                anchors.leftMargin: 8
                                anchors.rightMargin: 8
                                spacing: 8

                                Icon {
                                    name: "files"
                                    size: 14
                                    color: theme.muted
                                }
                                Text {
                                    objectName: "openFolderRecentLabel-" + row.index
                                    text: row.modelData.label
                                    color: theme.fg
                                    font.pixelSize: theme.textLabel
                                    elide: Text.ElideRight
                                    Layout.maximumWidth: 180
                                }
                                Text {
                                    Layout.fillWidth: true
                                    text: row.modelData.shortPath
                                    color: theme.muted
                                    font.pixelSize: theme.textSmall
                                    font.family: theme.mono
                                    elide: Text.ElideMiddle
                                }
                            }
                            HoverHandler {
                                id: rowHover
                                cursorShape: Qt.PointingHandCursor
                            }
                            TapHandler {
                                onTapped: claudeOpen.choose(row.modelData.path)
                            }
                        }
                    }
                }
                Divider {
                    Layout.fillWidth: true
                    Layout.topMargin: 4
                }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    Field {
                        id: pathField
                        objectName: "openFolderPath"
                        Layout.fillWidth: true
                        placeholder: qsTr("Path of a folder")
                        onAccepted: {
                            if (text.trim() === "" && root.highlighted >= 0 && root.highlighted < claudeOpen.recent.length)
                                claudeOpen.choose(claudeOpen.recent[root.highlighted].path);
                            else
                                claudeOpen.choose(text);
                        }
                        Keys.onDownPressed: root.highlighted = Math.min(root.highlighted + 1, claudeOpen.recent.length - 1)
                        Keys.onUpPressed: root.highlighted = Math.max(root.highlighted - 1, -1)
                    }
                    DialogButton {
                        objectName: "openFolderOpenPath"
                        label: qsTr("Open")
                        onClicked: pathField.accepted()
                    }
                    DialogButton {
                        objectName: "openFolderBrowse"
                        label: qsTr("Choose another folder…")
                        onClicked: {
                            chooserLoader.source = "";
                            chooserLoader.source = "FolderChooser.qml";
                        }
                    }
                }
                Text {
                    objectName: "openFolderError"
                    Layout.fillWidth: true
                    visible: claudeOpen.error !== ""
                    text: root.errorText()
                    color: theme.destructive
                    font.pixelSize: theme.textBody
                }
            }

            // ---- 2. The name and the worktree ----
            ColumnLayout {
                Layout.fillWidth: true
                Layout.minimumWidth: 0
                Layout.preferredWidth: card.width
                Layout.maximumWidth: card.width
                visible: root.step === "options"
                spacing: 12

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    Icon {
                        name: "files"
                        size: 16
                        color: theme.brand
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
                    DialogButton {
                        objectName: "openFolderChange"
                        // The folder of a project's chat is its linked one; it is changed there.
                        visible: claudeOpen.projectName === ""
                        label: qsTr("Change")
                        onClicked: claudeOpen.back()
                    }
                }

                ColumnLayout {
                    Layout.fillWidth: true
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
                        placeholder: qsTr("Claude Code names it when empty")
                        onTextChanged: claudeOpen.name = text
                        onAccepted: claudeOpen.submit()
                    }
                }

                // A new worktree: only in a git repository.
                RowLayout {
                    id: worktreeRow
                    objectName: "openFolderWorktree"
                    Layout.fillWidth: true
                    visible: claudeOpen.isGit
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
                        radius: Math.min(4, theme.radius)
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
                        label: claudeOpen.projectName !== "" ? qsTr("Start chat") : qsTr("Start session")
                        onClicked: claudeOpen.submit()
                    }
                }
            }

            // ---- 3. A folder Claude Code does not know ----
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
