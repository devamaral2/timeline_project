import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The Tasks mode of the left bar: the tasks of the agent that ask for you at the
// top, then the Continuous (scheduled runs), For later and Finished drawers. No filter pills, no times. The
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

        ColumnLayout {
            id: column
            width: flick.width
            spacing: 0

            Repeater {
                model: tasks.nowRows

                TaskRow {
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    row: modelData
                    divider: index < tasks.nowRows.length - 1
                }
            }
            Text {
                objectName: "tasksNothingNow"
                visible: tasks.nowRows.length === 0 && !tasks.searching
                Layout.fillWidth: true
                Layout.margins: 12
                text: qsTr("Nothing active right now")
                color: theme.muted
                font.pixelSize: theme.textLabel
                wrapMode: Text.Wrap
            }
            ListDrawer {
                objectName: "drawerContinuous"
                Layout.fillWidth: true
                title: qsTr("Continuous")
                rows: tasks.continuousRows
                open: tasks.continuousOpen
                onToggled: workspace.drawerContinuousOpen = !workspace.drawerContinuousOpen
            }
            ListDrawer {
                objectName: "drawerLater"
                Layout.fillWidth: true
                title: qsTr("For later")
                rows: tasks.laterRows
                open: tasks.laterOpen
                onToggled: workspace.drawerLaterOpen = !workspace.drawerLaterOpen
            }
            ListDrawer {
                objectName: "drawerDone"
                Layout.fillWidth: true
                title: qsTr("Finished")
                rows: tasks.doneRows
                open: tasks.doneOpen
                onToggled: workspace.drawerDoneOpen = !workspace.drawerDoneOpen
            }
            Text {
                objectName: "tasksRefreshFailed"
                visible: tasks.failed
                Layout.fillWidth: true
                Layout.margins: 12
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
