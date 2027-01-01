import QtQuick
import QtQuick.Layouts

// The new chat flow (ticket 285), over a dimmed window: the Project of the chat. The projects of
// the server are listed (with the folder of this computer each is linked to, ticket 286), the last
// one used comes chosen, then a row that makes a new project from a name and a row that makes
// one from a folder (and links it). Up and Down move, Enter starts the chat, Esc or a click outside closes it. All state is
// in `newChat`. Main.qml loads it only while it is open, so its field never holds the keyboard
// (and the single-key shortcuts) of a closed one.
FocusScope {
    id: root

    objectName: "newChat"
    focus: true

    function errorText() {
        switch (newChat.error) {
        case "empty":
            return qsTr("Give the new project a name");
        case "tooLong":
            return qsTr("A project name has at most 60 characters");
        case "invalid":
            return qsTr("The server did not accept that name");
        case "unavailable":
            return qsTr("Could not reach the server, try again");
        case "folder":
            return qsTr("That folder is not there any more");
        default:
            return "";
        }
    }

    Component.onCompleted: forceActiveFocus()
    // The new project row takes the keyboard for its name; any other row gives it back.
    Connections {
        target: newChat
        function onStateChanged() {
            if (newChat.creating)
                nameField.forceActiveFocus();
            else if (newChat.fromFolder)
                folderRow.focusInput();
            else
                root.forceActiveFocus();
        }
    }

    Keys.onUpPressed: newChat.move(-1)
    Keys.onDownPressed: newChat.move(1)
    Keys.onReturnPressed: newChat.submit()
    Keys.onEnterPressed: newChat.submit()

    Rectangle {
        anchors.fill: parent
        color: theme.scrim

        MouseArea {
            anchors.fill: parent
            onClicked: newChat.cancel()
        }

        Rectangle {
            anchors.centerIn: parent
            width: Math.min(Math.round(460 * theme.textScale), parent.width - 32)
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
                        name: "plus"
                        size: 14
                        color: theme.brandText
                    }
                    Text {
                        objectName: "newChatTitle"
                        Layout.fillWidth: true
                        text: qsTr("New chat")
                        color: theme.fg
                        font.pixelSize: theme.textHeadline
                        font.family: theme.display
                        elide: Text.ElideRight
                    }
                    IconButton {
                        objectName: "newChatClose"
                        icon: "close"
                        iconSize: 14
                        tip: qsTr("Close (Esc)")
                        onClicked: newChat.cancel()
                    }
                }
                Divider {
                    Layout.fillWidth: true
                }

                Text {
                    Layout.fillWidth: true
                    text: qsTr("Project")
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                }
                Text {
                    objectName: "newChatLoading"
                    Layout.fillWidth: true
                    visible: newChat.loading && newChat.projects.length === 0
                    text: qsTr("Loading the projects…")
                    color: theme.muted
                    font.pixelSize: theme.textLabel
                }
                Text {
                    objectName: "newChatFailed"
                    Layout.fillWidth: true
                    visible: newChat.failed
                    text: qsTr("Could not read the projects: you can still make a new one.")
                    color: theme.destructive
                    font.pixelSize: theme.textBody
                    wrapMode: Text.Wrap
                }

                ListView {
                    id: list

                    objectName: "newChatProjects"
                    Layout.fillWidth: true
                    Layout.preferredHeight: Math.min(contentHeight, Math.round(250 * theme.textScale))
                    visible: count > 0
                    clip: true
                    interactive: contentHeight > height
                    boundsBehavior: Flickable.StopAtBounds
                    model: newChat.projects
                    currentIndex: newChat.current < count ? newChat.current : -1
                    onCurrentIndexChanged: if (currentIndex >= 0) positionViewAtIndex(currentIndex, ListView.Contain)

                    delegate: Rectangle {
                        id: row

                        required property var modelData
                        required property int index
                        readonly property bool chosen: newChat.current === index

                        objectName: "newChatProject-" + index
                        width: ListView.view.width
                        height: modelData.linked ? 46 : 34
                        radius: theme.corners[4]
                        color: chosen ? theme.brandSoft : rowHover.hovered ? theme.hover : "transparent"

                        Accessible.role: Accessible.RadioButton
                        Accessible.name: modelData.name
                        Accessible.checked: chosen

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 8
                            anchors.rightMargin: 8
                            spacing: 8

                            ProjectGlyph {
                                size: 14
                                glyph: row.modelData.glyph
                                hue: row.modelData.hue
                            }
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 0

                                Text {
                                    objectName: "newChatProjectName-" + row.index
                                    Layout.fillWidth: true
                                    text: row.modelData.name
                                    color: theme.fg
                                    font.pixelSize: theme.textLabel
                                    font.weight: row.chosen ? Font.Medium : Font.Normal
                                    elide: Text.ElideRight
                                }
                                // The folder of this computer the project is linked to; a warning when it is gone.
                                RowLayout {
                                    objectName: "newChatLinked-" + row.index
                                    Layout.fillWidth: true
                                    visible: row.modelData.linked
                                    spacing: 6

                                    Icon {
                                        name: "files"
                                        size: 11
                                        color: row.modelData.missing ? theme.destructive : theme.muted
                                    }
                                    Text {
                                        objectName: "newChatFolderText-" + row.index
                                        Layout.fillWidth: true
                                        text: row.modelData.folder
                                        color: theme.muted
                                        font.pixelSize: theme.textSmall
                                        font.family: theme.mono
                                        elide: Text.ElideMiddle
                                    }
                                    Text {
                                        objectName: "newChatMissing-" + row.index
                                        visible: row.modelData.missing
                                        text: qsTr("Folder not found")
                                        color: theme.destructive
                                        font.pixelSize: theme.textSmall
                                    }
                                }
                            }
                            Text {
                                visible: row.chosen
                                text: "✓"
                                color: theme.brandText
                                font.pixelSize: theme.textBody
                            }
                        }
                        HoverHandler {
                            id: rowHover
                            cursorShape: Qt.PointingHandCursor
                        }
                        TapHandler {
                            onTapped: newChat.select(row.index)
                        }
                    }
                }

                // The folder of the project chosen: link it, change it or unlink it (ticket 286).
                ColumnLayout {
                    id: rowFolder

                    objectName: "newChatRowFolder"
                    Layout.fillWidth: true
                    visible: !newChat.creating && !newChat.fromFolder && newChat.projects.length > 0
                    spacing: 6
                    // The row whose chooser is open (-1: none).
                    property int pickingRow: -1
                    readonly property var project: visible && newChat.current < newChat.projects.length
                                                   ? newChat.projects[newChat.current] : ({})

                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8

                        Text {
                            Layout.fillWidth: true
                            text: rowFolder.project.linked ? (rowFolder.project.missing ? qsTr("The linked folder is gone")
                                                                                        : qsTr("Linked folder"))
                                                           : qsTr("No folder linked on this computer")
                            color: rowFolder.project.missing ? theme.destructive : theme.muted
                            font.pixelSize: theme.textSmall
                            elide: Text.ElideRight
                        }
                        DialogButton {
                            objectName: "newChatRowLink"
                            label: rowFolder.project.missing ? qsTr("Choose another folder")
                                   : rowFolder.project.linked ? qsTr("Change folder") : qsTr("Link a folder")
                            onClicked: rowFolder.pickingRow = rowFolder.pickingRow === newChat.current ? -1 : newChat.current
                        }
                        DialogButton {
                            objectName: "newChatRowUnlink"
                            visible: rowFolder.project.linked === true
                            label: qsTr("Unlink")
                            onClicked: newChat.unlinkRowFolder()
                        }
                    }
                    FolderPicker {
                        Layout.fillWidth: true
                        prefix: "newChatRow"
                        visible: rowFolder.pickingRow === newChat.current
                        error: folderLinks.error
                        onPicked: path => {
                            if (!newChat.linkRowFolder(path))
                                return;
                            rowFolder.pickingRow = -1;
                            root.forceActiveFocus(); // Enter starts the chat again
                        }
                    }
                }

                // The last row: a new project, from a name.
                Rectangle {
                    objectName: "newChatNew"
                    Layout.fillWidth: true
                    implicitHeight: newColumn.implicitHeight + 12
                    radius: theme.corners[4]
                    color: newChat.creating ? theme.brandSoft : newHover.hovered ? theme.hover : "transparent"

                    Accessible.role: Accessible.RadioButton
                    Accessible.name: qsTr("New project")
                    Accessible.checked: newChat.creating

                    ColumnLayout {
                        id: newColumn
                        anchors.fill: parent
                        anchors.margins: 6
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        spacing: 6

                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 8

                            Icon {
                                name: "plus"
                                size: 14
                                color: newChat.creating ? theme.brandText : theme.muted
                            }
                            Text {
                                Layout.fillWidth: true
                                text: qsTr("New project")
                                color: theme.fg
                                font.pixelSize: theme.textLabel
                                font.weight: newChat.creating ? Font.Medium : Font.Normal
                            }
                        }
                        Field {
                            id: nameField
                            objectName: "newChatName"
                            Layout.fillWidth: true
                            visible: newChat.creating
                            placeholder: qsTr("Name of the project (up to 60 characters)")
                            text: newChat.name
                            onTextChanged: newChat.name = text
                            onAccepted: newChat.submit()
                            Keys.onUpPressed: newChat.move(-1)
                        }
                        Text {
                            objectName: "newChatReuse"
                            Layout.fillWidth: true
                            visible: newChat.creating && newChat.reusedName !== ""
                            text: qsTr("%1 already exists: the chat will use it.").arg(newChat.reusedName)
                            color: theme.muted
                            font.pixelSize: theme.textSmall
                            wrapMode: Text.Wrap
                        }
                    }
                    HoverHandler {
                        id: newHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        enabled: !newChat.creating
                        onTapped: newChat.select(newChat.projects.length)
                    }
                }

                // A folder of this computer: it becomes the project of the same name, and is linked to it.
                Rectangle {
                    id: folderRow

                    objectName: "newChatFolder"
                    Layout.fillWidth: true
                    implicitHeight: folderColumn.implicitHeight + 12
                    radius: theme.corners[4]
                    color: newChat.fromFolder ? theme.brandSoft : folderHover.hovered ? theme.hover : "transparent"
                    // The folder was chosen and another one is wanted.
                    property bool changing: false

                    function focusInput() {
                        if (newChat.folder !== "" && !changing)
                            folderNameField.forceActiveFocus();
                    }

                    Accessible.role: Accessible.RadioButton
                    Accessible.name: qsTr("A folder of this computer")
                    Accessible.checked: newChat.fromFolder

                    ColumnLayout {
                        id: folderColumn
                        anchors.fill: parent
                        anchors.margins: 6
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        spacing: 6

                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 8

                            Icon {
                                name: "files"
                                size: 14
                                color: newChat.fromFolder ? theme.brandText : theme.muted
                            }
                            Text {
                                Layout.fillWidth: true
                                text: qsTr("A folder of this computer")
                                color: theme.fg
                                font.pixelSize: theme.textLabel
                                font.weight: newChat.fromFolder ? Font.Medium : Font.Normal
                            }
                        }
                        FolderPicker {
                            Layout.fillWidth: true
                            prefix: "newChatFolder"
                            visible: newChat.fromFolder && (newChat.folder === "" || folderRow.changing)
                            error: newChat.folderError
                            onPicked: path => {
                                if (newChat.chooseFolder(path))
                                    folderRow.changing = false;
                            }
                        }
                        RowLayout {
                            Layout.fillWidth: true
                            visible: newChat.fromFolder && newChat.folder !== "" && !folderRow.changing
                            spacing: 8

                            Text {
                                objectName: "newChatFolderChosen"
                                Layout.fillWidth: true
                                text: newChat.folderShort
                                color: theme.muted
                                font.pixelSize: theme.textSmall
                                font.family: theme.mono
                                elide: Text.ElideMiddle
                            }
                            DialogButton {
                                objectName: "newChatFolderChange"
                                label: qsTr("Choose another folder")
                                onClicked: folderRow.changing = true
                            }
                        }
                        Field {
                            id: folderNameField
                            objectName: "newChatFolderName"
                            Layout.fillWidth: true
                            visible: newChat.fromFolder && newChat.folder !== ""
                            placeholder: qsTr("Name of the project (up to 60 characters)")
                            text: newChat.folderName
                            onTextChanged: newChat.folderName = text
                            onAccepted: newChat.submit()
                            Keys.onUpPressed: newChat.move(-1)
                        }
                        Text {
                            objectName: "newChatFolderReuse"
                            Layout.fillWidth: true
                            visible: newChat.fromFolder && newChat.folderReusedName !== ""
                            text: qsTr("%1 already exists: the chat will use it, linked to this folder.").arg(newChat.folderReusedName)
                            color: theme.muted
                            font.pixelSize: theme.textSmall
                            wrapMode: Text.Wrap
                        }
                    }
                    HoverHandler {
                        id: folderHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        enabled: !newChat.fromFolder
                        onTapped: newChat.select(newChat.projects.length + 1)
                    }
                }

                Text {
                    objectName: "newChatError"
                    Layout.fillWidth: true
                    visible: newChat.error !== ""
                    text: root.errorText()
                    color: theme.destructive
                    font.pixelSize: theme.textBody
                    wrapMode: Text.Wrap
                }

                Text {
                    objectName: "newChatModel"
                    Layout.fillWidth: true
                    visible: newChat.modelName !== ""
                    text: qsTr("The Assistant answers with %1, which runs on this computer.").arg(newChat.modelName)
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                    wrapMode: Text.Wrap
                }

                // Nobody has a model on this computer yet: the way to get one.
                RowLayout {
                    objectName: "newChatModels"
                    Layout.fillWidth: true
                    visible: !modelLibrary.anyReady
                    spacing: 8

                    Text {
                        Layout.fillWidth: true
                        text: qsTr("No model runs on this computer yet.")
                        color: theme.muted
                        font.pixelSize: theme.textSmall
                        wrapMode: Text.Wrap
                    }
                    DialogButton {
                        objectName: "newChatModelsOpen"
                        label: qsTr("Download a model")
                        onClicked: {
                            newChat.cancel();
                            workspace.modelsOpen = true;
                        }
                    }
                }

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    Item {
                        Layout.fillWidth: true
                    }
                    DialogButton {
                        objectName: "newChatCancel"
                        label: qsTr("Cancel")
                        onClicked: newChat.cancel()
                    }
                    DialogButton {
                        objectName: "newChatStart"
                        primary: true
                        enabled: newChat.canSubmit
                        label: qsTr("Start chat")
                        onClicked: newChat.submit()
                    }
                }
            }
        }
    }
}
