import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The tab strip's contents: one tab per open conversation, then the "+" that
// starts a new one. Ticket 263 fills in the tabs; the "+" and its Alt+T key
// already go through `workspace.requestNewTab()`.
Item {
    id: root

    objectName: "chatTabs"
    implicitHeight: 44

    RowLayout {
        anchors.fill: parent
        spacing: 0

        // Tabs go here (ticket 263).
        Item {
            Layout.fillWidth: false
        }

        Rectangle {
            objectName: "newTabButton"
            Layout.preferredWidth: 42
            Layout.fillHeight: true
            color: plusHover.hovered ? theme.surface : "transparent"

            Accessible.role: Accessible.Button
            Accessible.name: qsTr("New chat task (Alt+T)")

            Icon {
                anchors.centerIn: parent
                name: "plus"
                size: 17
                strokeWidth: 1.75
            }
            Divider {
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.bottom: parent.bottom
                vertical: true
                tone: theme.border
            }
            HoverHandler {
                id: plusHover
                cursorShape: Qt.PointingHandCursor
            }
            TapHandler {
                onTapped: workspace.requestNewTab()
            }
            ToolTip.visible: plusHover.hovered
            ToolTip.text: qsTr("New chat task (Alt+T)")
            ToolTip.delay: 700
        }

        Item {
            Layout.fillWidth: true
        }
    }
}
