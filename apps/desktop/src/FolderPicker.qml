import QtQuick
import QtQuick.Layouts

// Choosing a folder of this computer (ticket 286): the recent folders (`folderLinks.recent`), a typed
// path and the system's picker. It only says which one was chosen (`picked`); whoever draws it
// links it, makes a project of it or says what is wrong (`error`, "notFound" | "notFolder").
// `prefix` names its parts for the tests: <prefix>Recent-<i>, <prefix>Path, <prefix>Use,
// <prefix>Browse, <prefix>Error.
ColumnLayout {
    id: root

    property string prefix
    property string error
    // How many recent folders are offered.
    property int recentShown: 4
    signal picked(string path)

    spacing: 6

    function errorText() {
        return root.error === "notFound" ? qsTr("That folder does not exist")
               : root.error === "notFolder" ? qsTr("That is a file, not a folder") : "";
    }

    onVisibleChanged: {
        if (!visible) {
            pathField.focus = false; // hidden, it would keep the keyboard of the window around it
            return;
        }
        folderLinks.refreshRecent(); // the recent folders as they are now
        pathField.forceActiveFocus();
    }

    // The system's folder picker, made when asked for.
    Loader {
        id: chooserLoader
    }
    Connections {
        target: chooserLoader.item
        ignoreUnknownSignals: true
        function onPicked(folder) {
            root.picked(folder);
        }
    }

    Text {
        Layout.fillWidth: true
        visible: folderLinks.recent.length > 0
        text: qsTr("Recent folders")
        color: theme.muted
        font.pixelSize: theme.textSmall
    }
    Repeater {
        model: folderLinks.recent.slice(0, root.recentShown)

        delegate: Rectangle {
            id: row

            required property var modelData
            required property int index

            objectName: root.prefix + "Recent-" + index
            Layout.fillWidth: true
            implicitHeight: 30
            radius: theme.corners[4]
            color: rowHover.hovered ? theme.hover : "transparent"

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
                    objectName: root.prefix + "RecentLabel-" + row.index
                    text: row.modelData.label
                    color: theme.fg
                    font.pixelSize: theme.textLabel
                    elide: Text.ElideRight
                    Layout.maximumWidth: 160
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
                onTapped: root.picked(row.modelData.path)
            }
        }
    }
    RowLayout {
        Layout.fillWidth: true
        spacing: 8

        Field {
            id: pathField
            objectName: root.prefix + "Path"
            Layout.fillWidth: true
            placeholder: qsTr("Path of a folder")
            onAccepted: root.picked(text)
            // The text input hands Return on after "accepted": it must not reach the window's own
            // Return (which would start the chat of the new chat flow).
            Keys.onReturnPressed: event => event.accepted = true
            Keys.onEnterPressed: event => event.accepted = true
        }
        DialogButton {
            objectName: root.prefix + "Use"
            label: qsTr("Use")
            onClicked: root.picked(pathField.text)
        }
        DialogButton {
            objectName: root.prefix + "Browse"
            primary: true
            label: folderLinks.recent.length > 0 ? qsTr("Choose another folder…") : qsTr("Choose a folder…")
            onClicked: {
                chooserLoader.source = "";
                chooserLoader.source = "FolderChooser.qml";
            }
        }
    }
    Text {
        objectName: root.prefix + "Error"
        Layout.fillWidth: true
        visible: root.error !== ""
        text: root.errorText()
        color: theme.destructive
        font.pixelSize: theme.textBody
        wrapMode: Text.Wrap
    }
}
