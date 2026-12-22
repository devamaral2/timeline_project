import QtQuick
import QtQuick.Layouts

// One block of the day: its time (start over end, or "All day" for a day
// without hour), the title and the project's glyph with its name. The block
// running now gets the brand mark on its left edge and a soft brand fill. A
// block that is a chat task wears a chat glyph on its right. `row` is an Agenda
// row; a click opens the conversation behind the block.
Rectangle {
    id: root

    property var row
    property bool divider: true

    readonly property string rowId: row ? row.id : ""
    readonly property bool current: row ? row.current : false

    objectName: "agendaRow-" + rowId
    implicitHeight: content.implicitHeight + 20
    color: current ? theme.brandSoft : hover.hovered ? theme.surface : "transparent"

    Accessible.role: Accessible.Button
    Accessible.name: row ? row.title : ""

    Rectangle {
        objectName: "agendaCurrentMark"
        visible: root.current
        anchors.left: parent.left
        anchors.top: parent.top
        anchors.bottom: parent.bottom
        width: 2
        color: theme.brand
    }

    RowLayout {
        id: content
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: 12
        anchors.rightMargin: 12
        anchors.topMargin: 10
        spacing: 10

        // The time column.
        ColumnLayout {
            Layout.preferredWidth: Math.round(42 * theme.textScale)
            Layout.alignment: Qt.AlignTop
            spacing: 1

            Text {
                visible: root.row && root.row.allDay
                text: qsTr("All day")
                color: theme.muted
                font.pixelSize: theme.textSmall
                font.family: theme.mono
            }
            Text {
                objectName: "agendaStart"
                visible: root.row && !root.row.allDay
                text: root.row ? root.row.start : ""
                color: root.current ? theme.brandText : theme.fg
                font.pixelSize: theme.textBody
                font.weight: Font.Medium
                font.family: theme.mono
            }
            Text {
                objectName: "agendaEnd"
                visible: root.row && root.row.end !== ""
                text: root.row ? root.row.end : ""
                color: theme.muted
                font.pixelSize: theme.textBody
                font.family: theme.mono
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 4

            Text {
                objectName: "agendaTitle"
                Layout.fillWidth: true
                text: root.row ? root.row.title : ""
                color: theme.fg
                font.pixelSize: theme.textTitle
                font.weight: Font.Medium
                elide: Text.ElideRight
            }
            ProjectMark {
                objectName: "agendaProject"
                Layout.fillWidth: true
                projectName: root.row ? root.row.projectName : ""
                glyph: root.row ? root.row.projectGlyph : ""
                hue: root.row ? root.row.projectHue : -1
                size: 14
                nameSize: theme.textBody
                nameBold: false
                nameColor: theme.muted
                spacing: 6
            }
        }
        Icon {
            objectName: "agendaLinked"
            visible: root.row && root.row.linked
            Layout.alignment: Qt.AlignTop
            Layout.topMargin: 2
            name: "tasks"
            size: 13
            color: theme.muted
        }
    }

    Divider {
        visible: root.divider
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.leftMargin: 64
    }

    HoverHandler {
        id: hover
        cursorShape: Qt.PointingHandCursor
    }
    TapHandler {
        onTapped: agenda.open(root.rowId)
    }
}
