import QtQuick
import QtQuick.Layouts

// The top of a collapsible drawer of a list (ListDrawer): a divider, then a header
// with a chevron, the title and the count. A tap on it (or Return, Enter or Space with the keyboard on it) emits `toggled`. Named after the drawer
// it belongs to: the header is `<name>Header`, the count `<name>Count`.
ColumnLayout {
    id: root

    property string name
    property string title
    property int count: 0
    property bool open: false
    property int gap: 8 // above the divider
    signal toggled

    spacing: 0

    Divider {
        Layout.fillWidth: true
        Layout.topMargin: root.gap
    }
    Item {
        id: header
        objectName: root.name + "Header"
        Layout.fillWidth: true
        implicitHeight: 34
        activeFocusOnTab: true
        Keys.onReturnPressed: root.toggled()
        Keys.onEnterPressed: root.toggled()
        Keys.onSpacePressed: root.toggled()
        Accessible.role: Accessible.Button
        Accessible.name: root.title

        Rectangle {
            anchors.fill: parent
            color: hover.hovered ? theme.surface : "transparent"
        }
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: 12
            anchors.rightMargin: 12
            spacing: 6

            Icon {
                name: "chevronRight"
                size: 12
                color: theme.muted
                rotation: root.open ? 90 : 0
                Behavior on rotation {
                    NumberAnimation { duration: 120; easing.type: Easing.OutQuad }
                }
            }
            Text {
                Layout.fillWidth: true
                text: root.title
                color: theme.muted
                font.pixelSize: theme.textLabel
                font.weight: Font.Medium
            }
            Rectangle {
                implicitWidth: countLabel.implicitWidth + 12
                implicitHeight: 18
                radius: theme.corners[5]
                color: theme.surfaceAlt

                Text {
                    id: countLabel
                    objectName: root.name + "Count"
                    anchors.centerIn: parent
                    text: root.count
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                    font.family: theme.mono
                }
            }
        }
        HoverHandler {
            id: hover
            cursorShape: Qt.PointingHandCursor
        }
        TapHandler {
            onTapped: root.toggled()
        }
        FocusRing {
            control: header
        }
    }
}
