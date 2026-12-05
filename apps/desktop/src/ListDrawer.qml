import QtQuick
import QtQuick.Layouts

// A collapsible drawer of the list ("For later", "Finished"): a header with a
// chevron, the title and the count, then the rows when open. It draws nothing
// while it has no rows. The header and the count are named after the drawer:
// `<objectName>Header`, `<objectName>Count`.
ColumnLayout {
    id: root

    property string title
    property var rows: []
    property bool open: false
    signal toggled

    visible: rows.length > 0
    spacing: 0

    Divider {
        Layout.fillWidth: true
        Layout.topMargin: 8
    }
    Item {
        objectName: root.objectName + "Header"
        Layout.fillWidth: true
        implicitHeight: 34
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
                radius: Math.min(5, theme.radius)
                color: theme.surfaceAlt

                Text {
                    id: countLabel
                    objectName: root.objectName + "Count"
                    anchors.centerIn: parent
                    text: root.rows.length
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
    }
    // Rows exist only while open: a long Finished drawer costs nothing closed.
    Repeater {
        model: root.open ? root.rows : []

        TaskRow {
            required property var modelData
            required property int index
            Layout.fillWidth: true
            row: modelData
            divider: index < root.rows.length - 1
        }
    }
}
