import QtQuick
import QtQuick.Controls

// A small square button with a line icon. `active` marks the current choice
// (a mode); a quiet button shows its border only under the pointer.
Rectangle {
    id: root

    property string icon
    property bool active: false
    property bool outlined: true
    property real iconSize: 15
    property string tip
    signal clicked

    implicitWidth: 28
    implicitHeight: 28
    radius: Math.min(4, theme.radius)
    color: active ? theme.brandSoft : hover.hovered ? theme.surface : "transparent"
    border.width: 1
    border.color: active ? theme.brand : (outlined || hover.hovered) ? theme.border : "transparent"

    Accessible.role: Accessible.Button
    Accessible.name: tip

    Icon {
        anchors.centerIn: parent
        name: root.icon
        size: root.iconSize
        color: root.active ? theme.brand : theme.muted
    }

    HoverHandler {
        id: hover
        cursorShape: Qt.PointingHandCursor
    }
    TapHandler {
        onTapped: root.clicked()
    }
    ToolTip.visible: hover.hovered && root.tip !== ""
    ToolTip.text: root.tip
    ToolTip.delay: 700
}
