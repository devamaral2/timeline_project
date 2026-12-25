import QtQuick
import QtQuick.Controls

// The Threads mode of the left bar: the threads that wait for the person's review at the top, then the Reserved,
// Routines and Finished drawers. The execution drawer is not here: it sits under the list in every mode.
Item {
    id: root

    objectName: "threadsView"

    Flickable {
        id: flick
        objectName: "threadsFlick"
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.bottom: refused.top
        clip: true
        contentWidth: width
        contentHeight: column.implicitHeight
        boundsBehavior: Flickable.StopAtBounds
        visible: threads.loaded && !threads.empty && !threads.noMatches
        // The menu stays where its button was.
        onContentYChanged: workspace.closeSituationMenu()

        ScrollBar.vertical: ScrollBar {
        }

        // A positioner, not a layout: see ListDrawer.qml.
        Column {
            id: column
            width: flick.width

            Repeater {
                model: threads.reviewRows

                ThreadRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index > 0
                }
            }
            Text {
                objectName: "threadsNothingNow"
                visible: threads.reviewRows.length === 0 && !threads.searching
                x: 12
                width: column.width - 24
                topPadding: 12
                bottomPadding: 12
                text: qsTr("Nothing awaiting your review")
                color: theme.muted
                font.pixelSize: theme.textLabel
                wrapMode: Text.Wrap
            }
            ListDrawer {
                objectName: "drawerReserved"
                width: column.width
                title: qsTr("Reserved")
                rows: threads.reservedRows
                open: threads.reservedOpen
                onToggled: workspace.toggleDrawer("threads.reserved")
                delegate: ThreadRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index > 0
                }
            }
            ListDrawer {
                objectName: "drawerRoutines"
                width: column.width
                title: qsTr("Routines")
                rows: threads.routineRows
                open: threads.routinesOpen
                onToggled: workspace.toggleDrawer("threads.routines")
                delegate: ThreadRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index > 0
                }
            }
            ListDrawer {
                objectName: "drawerFinished"
                width: column.width
                title: qsTr("Finished")
                rows: threads.finishedRows
                open: threads.finishedOpen
                onToggled: workspace.toggleDrawer("threads.finished")
                delegate: ThreadRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index > 0
                }
            }
            Text {
                objectName: "threadsRefreshFailed"
                visible: threads.failed
                x: 12
                width: column.width - 24
                topPadding: 12
                bottomPadding: 12
                text: qsTr("Could not refresh the threads")
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }
        }
    }

    // One quiet sentence when there is no list to show.
    Text {
        objectName: "threadsStatus"
        visible: !flick.visible && text !== ""
        anchors.centerIn: parent
        width: parent.width - 32
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        color: theme.muted
        font.pixelSize: theme.textLabel
        text: threads.noMatches ? qsTr("No threads found")
              : threads.empty ? qsTr("No threads yet")
              : threads.failed && !threads.loaded ? qsTr("Could not load the threads") : ""
    }

    // The server refused a change of situation: the card is back where it was.
    Rectangle {
        id: refused
        objectName: "threadsChangeFailed"
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        visible: threads.changeFailed
        height: visible ? refusedText.implicitHeight + 16 : 0
        color: theme.surfaceAlt

        Accessible.role: Accessible.AlertMessage
        Accessible.name: refusedText.text

        Text {
            id: refusedText
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            anchors.leftMargin: 12
            anchors.rightMargin: 12
            text: qsTr("Could not change the situation of the thread")
            color: theme.destructive
            font.pixelSize: theme.textBody
            wrapMode: Text.Wrap
        }
    }
}
