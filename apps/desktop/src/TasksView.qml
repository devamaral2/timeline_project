import QtQuick
import QtQuick.Controls

// The Tasks mode of the left bar: the chats that ask for you at the
// top, then the For later and Finished drawers. No filter pills, no times. The
// execution drawer is not here: it sits under the list in every mode.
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
                model: tasks.nowRows

                TaskRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index < tasks.nowRows.length - 1
                }
            }
            Text {
                objectName: "tasksNothingNow"
                visible: tasks.nowRows.length === 0 && !tasks.searching
                x: 12
                width: column.width - 24
                topPadding: 12
                bottomPadding: 12
                text: qsTr("Nothing active right now")
                color: theme.muted
                font.pixelSize: theme.textLabel
                wrapMode: Text.Wrap
            }
            ListDrawer {
                objectName: "drawerLater"
                width: column.width
                title: qsTr("For later")
                rows: tasks.laterRows
                open: tasks.laterOpen
                onToggled: workspace.drawerLaterOpen = !workspace.drawerLaterOpen
            }
            ListDrawer {
                objectName: "drawerDone"
                width: column.width
                title: qsTr("Finished")
                rows: tasks.doneRows
                open: tasks.doneOpen
                onToggled: workspace.drawerDoneOpen = !workspace.drawerDoneOpen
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
              : tasks.empty ? qsTr("No chat tasks yet")
              : tasks.failed && !tasks.loaded ? qsTr("Could not load the tasks") : ""
    }
}
