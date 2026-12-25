import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// Every shortcut, over a dimmed window: `?` or F1 opens it, Esc or a click
// outside closes it. Add a row to `shortcuts` when a ticket adds a key.
Rectangle {
    id: root

    objectName: "shortcutsOverlay"
    visible: workspace.shortcutsOpen
    color: theme.scrim

    readonly property var shortcuts: [
        {"keys": "Ctrl + B", "action": qsTr("Show or hide the left bar")},
        {"keys": "Ctrl + Shift + A", "action": qsTr("Cycle Agenda, Threads, Tasks and Artifacts")},
        {"keys": "]", "action": qsTr("Fold or expand the right bar")},
        {"keys": "Alt + T", "action": qsTr("New chat task")},
        {"keys": "Ctrl + W", "action": qsTr("Close the tab")},
        {"keys": "Ctrl + Tab", "action": qsTr("Next tab")},
        {"keys": "Ctrl + Shift + Tab", "action": qsTr("Previous tab")},
        {"keys": "Ctrl + O", "action": qsTr("New chat task")},
        {"keys": "/", "action": qsTr("List the commands of Claude Code, in a local chat (first character of the message)")},
        {"keys": "Alt + 1", "action": qsTr("Files")},
        {"keys": "Alt + 2", "action": qsTr("Artifacts")},
        {"keys": "Alt + 3", "action": qsTr("Browser")},
        {"keys": "Alt + 4", "action": qsTr("Terminal")},
        {"keys": "Esc", "action": qsTr("Close the panel or this window, or stop the running Claude Code turn")},
        {"keys": "?", "action": qsTr("Show the shortcuts")},
        {"keys": "F1", "action": qsTr("Show the shortcuts, also while typing")},
        {"keys": "Ctrl + ?", "action": qsTr("Same as F1")},
        {"keys": "Ctrl + C", "action": qsTr("Stop the running command (Terminal)")},
        {"keys": "↑ / ↓", "action": qsTr("Previous or next command (Terminal)")},
        {"keys": "Ctrl + Q", "action": qsTr("Quit")}
    ]

    MouseArea {
        anchors.fill: parent
        onClicked: workspace.shortcutsOpen = false
    }

    Rectangle {
        anchors.centerIn: parent
        width: Math.min(Math.round(500 * theme.textScale), parent.width - 32)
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
            spacing: 4

            RowLayout {
                Layout.fillWidth: true
                Layout.bottomMargin: 8

                Label {
                    Layout.fillWidth: true
                    text: qsTr("Keyboard shortcuts")
                    color: theme.fg
                    font.pixelSize: theme.textHeadline
                    font.family: theme.display
                }
                IconButton {
                    objectName: "shortcutsClose"
                    icon: "close"
                    iconSize: 14
                    tip: qsTr("Close (Esc)")
                    onClicked: workspace.shortcutsOpen = false
                }
            }
            Divider {
                Layout.fillWidth: true
                Layout.bottomMargin: 6
            }

            Repeater {
                model: root.shortcuts

                delegate: RowLayout {
                    id: row

                    required property var modelData

                    objectName: "shortcut " + modelData.keys
                    Layout.fillWidth: true
                    spacing: 12

                    Label {
                        Layout.fillWidth: true
                        text: row.modelData.action
                        color: theme.fg
                        font.pixelSize: theme.textLabel
                        elide: Text.ElideRight
                    }
                    Rectangle {
                        implicitWidth: keys.implicitWidth + 16
                        implicitHeight: 22
                        radius: theme.corners[4]
                        color: theme.surfaceAlt
                        border.width: 1
                        border.color: theme.border

                        Label {
                            id: keys
                            anchors.centerIn: parent
                            text: row.modelData.keys
                            color: theme.fg
                            font.pixelSize: theme.textBody
                            font.family: theme.mono
                        }
                    }
                }
            }
        }
    }
}
