import QtQuick
import QtQuick.Controls

// The right bar: 178 px with labels, 44 px folded to icons. This is the frame
// with its fold toggle (the `]` key); ticket 264 puts the five groups in it.
Rectangle {
    id: root

    objectName: "rightBar"
    color: theme.bg
    implicitWidth: workspace.rightBarCollapsed ? 44 : 178

    Divider {
        anchors.left: parent.left
        anchors.top: parent.top
        anchors.bottom: parent.bottom
        vertical: true
        tone: theme.border
    }

    // Expanded: the toggle sits at the top right of the project row.
    IconButton {
        objectName: "rightBarToggle"
        x: workspace.rightBarCollapsed ? (root.width - width) / 2 : root.width - width - 10
        y: 10
        implicitWidth: workspace.rightBarCollapsed ? 30 : 22
        implicitHeight: workspace.rightBarCollapsed ? 24 : 22
        icon: workspace.rightBarCollapsed ? "chevronLeft" : "chevronRight"
        iconSize: 13
        outlined: false
        tip: workspace.rightBarCollapsed ? qsTr("Expand the right bar (])") : qsTr("Fold the right bar to icons (])")
        onClicked: workspace.toggleRightBar()
    }

    Label {
        visible: !workspace.rightBarCollapsed
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.margins: 16
        anchors.topMargin: 52
        text: qsTr("Details of the open conversation appear here")
        color: theme.muted
        font.pixelSize: 12
        wrapMode: Text.Wrap
    }
}
