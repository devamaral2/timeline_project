import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The Claude mode of the left bar: the Claude Code Sessions on this machine.
// The ones open now come first (terminal, Claude app or Candeia, with their
// state), then the recent ones saved on disk; both grouped by folder, and
// filtered by the search (name, folder or branch). The list follows the files
// of Claude Code by itself (see claudesessions.h).
Item {
    id: root

    objectName: "claudeView"

    Flickable {
        id: flick
        objectName: "claudeFlick"
        anchors.fill: parent
        clip: true
        contentWidth: width
        contentHeight: column.implicitHeight
        boundsBehavior: Flickable.StopAtBounds
        visible: claudeSessions.loaded && !claudeSessions.empty && !claudeSessions.noMatches

        ScrollBar.vertical: ScrollBar {
        }

        ColumnLayout {
            id: column
            width: flick.width
            spacing: 0

            ClaudeDrawer {
                objectName: "claudeDrawerOpen"
                Layout.fillWidth: true
                title: qsTr("Open now")
                groups: claudeSessions.openGroups
                count: claudeSessions.openCount
                open: workspace.claudeOpenDrawerOpen
                onToggled: workspace.claudeOpenDrawerOpen = !workspace.claudeOpenDrawerOpen
            }
            ClaudeDrawer {
                objectName: "claudeDrawerRecent"
                Layout.fillWidth: true
                title: qsTr("Recent")
                groups: claudeSessions.recentGroups
                count: claudeSessions.recentCount
                hidden: claudeSessions.recentHidden
                open: workspace.claudeRecentDrawerOpen
                onToggled: workspace.claudeRecentDrawerOpen = !workspace.claudeRecentDrawerOpen
            }
        }
    }

    // One quiet sentence when there is no list to show.
    Text {
        objectName: "claudeStatus"
        visible: !flick.visible
        anchors.centerIn: parent
        width: parent.width - 32
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        color: theme.muted
        font.pixelSize: theme.textLabel
        text: !claudeSessions.loaded ? qsTr("Reading the sessions…")
              : claudeSessions.noMatches ? qsTr("No sessions found")
              : qsTr("No Claude Code sessions yet")
    }
}
