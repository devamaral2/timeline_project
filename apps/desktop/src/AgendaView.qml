import QtQuick
import QtQuick.Controls

// The Agenda mode of the left bar: today's blocks, oldest first, the one
// running now marked. A block that is a chat task (or was made by one) opens
// that conversation. The execution drawer is not here: it sits under the list
// in every mode.
Item {
    id: root

    objectName: "agendaView"

    // Coming back to the window asks again.
    Window.onActiveChanged: if (Window.active) agenda.refresh()

    Flickable {
        id: flick
        objectName: "agendaFlick"
        anchors.fill: parent
        clip: true
        contentWidth: width
        contentHeight: column.implicitHeight
        boundsBehavior: Flickable.StopAtBounds
        visible: agenda.rows.length > 0

        ScrollBar.vertical: ScrollBar {
        }

        // A positioner, not a layout: see ListDrawer.qml.
        Column {
            id: column
            width: flick.width

            Repeater {
                model: agenda.rows

                AgendaRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index < agenda.rows.length - 1
                }
            }
            Text {
                objectName: "agendaRefreshFailed"
                visible: agenda.failed
                x: 12
                width: column.width - 24
                topPadding: 12
                bottomPadding: 12
                text: qsTr("Could not refresh the agenda")
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }
        }
    }

    // One quiet sentence when there is no list to show.
    Text {
        objectName: "agendaStatus"
        visible: !flick.visible && text !== ""
        anchors.centerIn: parent
        width: parent.width - 32
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        color: theme.muted
        font.pixelSize: theme.textLabel
        text: agenda.noMatches ? qsTr("No blocks found")
              : agenda.empty ? qsTr("No agenda blocks for this day yet")
              : agenda.failed && !agenda.loaded ? qsTr("Could not load the agenda") : ""
    }
}
