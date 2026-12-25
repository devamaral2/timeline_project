import QtQuick
import QtQuick.Controls

// The Tasks mode of the left bar: the person's own tasks. The open ones by date at the top, then the Reserved, Done
// and Cancelled drawers.
Item {
    id: root

    objectName: "tasksView"

    Flickable {
        id: flick
        objectName: "tasksFlick"
        anchors.fill: parent
        clip: true
        contentWidth: width
        contentHeight: column.implicitHeight
        boundsBehavior: Flickable.StopAtBounds
        visible: tasks.loaded && !tasks.empty && !tasks.noMatches

        ScrollBar.vertical: ScrollBar {
        }

        // A positioner, not a layout: see ListDrawer.qml.
        Column {
            id: column
            width: flick.width

            Repeater {
                model: tasks.openRows

                TaskRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index > 0
                }
            }
            Text {
                objectName: "tasksNothingOpen"
                visible: tasks.openRows.length === 0 && !tasks.searching
                x: 12
                width: column.width - 24
                topPadding: 12
                bottomPadding: 12
                text: qsTr("No open tasks")
                color: theme.muted
                font.pixelSize: theme.textLabel
                wrapMode: Text.Wrap
            }
            ListDrawer {
                objectName: "drawerTasksReserved"
                width: column.width
                title: qsTr("Reserved")
                rows: tasks.reservedRows
                open: tasks.reservedOpen
                onToggled: workspace.toggleDrawer("tasks.reserved")
                delegate: TaskRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index > 0
                }
            }
            ListDrawer {
                objectName: "drawerTasksDone"
                width: column.width
                title: qsTr("Done tasks")
                rows: tasks.doneRows
                open: tasks.doneOpen
                onToggled: workspace.toggleDrawer("tasks.done")
                delegate: TaskRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index > 0
                }
            }
            ListDrawer {
                objectName: "drawerTasksCancelled"
                width: column.width
                title: qsTr("Cancelled tasks")
                rows: tasks.cancelledRows
                open: tasks.cancelledOpen
                onToggled: workspace.toggleDrawer("tasks.cancelled")
                delegate: TaskRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index > 0
                }
            }
            Text {
                objectName: "tasksRefreshFailed"
                visible: tasks.failed
                x: 12
                width: column.width - 24
                topPadding: 12
                bottomPadding: 12
                text: qsTr("Could not refresh the tasks")
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }
        }
    }

    // One quiet sentence when there is no list to show.
    Text {
        objectName: "tasksStatus"
        visible: !flick.visible && text !== ""
        anchors.centerIn: parent
        width: parent.width - 32
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        color: theme.muted
        font.pixelSize: theme.textLabel
        text: tasks.noMatches ? qsTr("No tasks found")
              : tasks.empty ? qsTr("No tasks yet")
              : tasks.failed && !tasks.loaded ? qsTr("Could not load the tasks") : ""
    }
}
