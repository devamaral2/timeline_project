import QtQuick
import QtQuick.Layouts

// The new chat flow (ticket 285), over a dimmed window: the Project of the chat. The projects of
// the server are listed, the last one used comes chosen, and the last row makes a new project from
// a name. Up and Down move, Enter starts the chat, Esc or a click outside closes it. All state is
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
                        name: "plus"
                        size: 14
                        color: theme.brand
                    }
                    Text {
                        objectName: "newChatTitle"
                        Layout.fillWidth: true
                        text: qsTr("New chat")
                        color: theme.fg
                        font.pixelSize: theme.textHeadline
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
                        height: 34
                        radius: Math.min(4, theme.radius)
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
                                projectName: row.modelData.name
                                personal: row.modelData.personal
                            }
                            Text {
                                objectName: "newChatProjectName-" + row.index
                                Layout.fillWidth: true
                                text: row.modelData.name
                                color: theme.fg
                                font.pixelSize: theme.textLabel
                                font.weight: row.chosen ? Font.Medium : Font.Normal
                                elide: Text.ElideRight
                            }
                            Text {
                                visible: row.chosen
                                text: "✓"
                                color: theme.brand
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

                // The last row: a new project, from a name.
                Rectangle {
                    objectName: "newChatNew"
                    Layout.fillWidth: true
                    implicitHeight: newColumn.implicitHeight + 12
                    radius: Math.min(4, theme.radius)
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
                                color: newChat.creating ? theme.brand : theme.muted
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

                Text {
                    objectName: "newChatError"
                    Layout.fillWidth: true
                    visible: newChat.error !== ""
                    text: root.errorText()
                    color: theme.destructive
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
