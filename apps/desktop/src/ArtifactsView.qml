import QtQuick
import QtQuick.Controls

// The Artifacts mode of the left bar: the newest artifacts of the server. A
// click opens one in reading; "+ @ attach" puts it in the composer. The
// execution drawer is not here: it sits under the list in every mode.
Item {
    id: root

    objectName: "artifactsView"

    // Coming back to the window asks again.
    Window.onActiveChanged: if (Window.active) artifacts.refresh()

    Flickable {
        id: flick
        objectName: "artifactsFlick"
        anchors.fill: parent
        clip: true
        contentWidth: width
        contentHeight: column.implicitHeight
        boundsBehavior: Flickable.StopAtBounds
        visible: artifacts.rows.length > 0

        ScrollBar.vertical: ScrollBar {
        }

        // A positioner, not a layout: see ListDrawer.qml.
        Column {
            id: column
            width: flick.width

            Repeater {
                model: artifacts.rows

                ArtifactRow {
                    required property var modelData
                    required property int index
                    width: column.width
                    row: modelData
                    divider: index < artifacts.rows.length - 1
                }
            }
            Text {
                objectName: "artifactsRefreshFailed"
                visible: artifacts.failed
                x: 12
                width: column.width - 24
                topPadding: 12
                bottomPadding: 12
                text: qsTr("Could not refresh the artifacts")
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }
        }
    }

    // One quiet sentence when there is no list to show.
    Text {
        objectName: "artifactsStatus"
        visible: !flick.visible && text !== ""
        anchors.centerIn: parent
        width: parent.width - 32
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        color: theme.muted
        font.pixelSize: theme.textLabel
        text: artifacts.noMatches ? qsTr("No artifacts found")
              : artifacts.empty ? qsTr("No artifacts yet")
              : artifacts.failed && !artifacts.loaded ? qsTr("Could not load the artifacts") : ""
    }
}
