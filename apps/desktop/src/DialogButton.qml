import QtQuick

// A text button of the small dialogs: a quiet outlined one, or the filled `primary`
// (the brand colour), or `destructive`.
Rectangle {
    id: root

    property string label
    property bool primary: false
    property bool enabledLook: true
    signal clicked

    implicitWidth: text.implicitWidth + 24
    implicitHeight: 30
    radius: Math.min(4, theme.radius)
    color: primary ? theme.brand : hover.hovered && enabledLook ? theme.hover : "transparent"
    border.width: primary ? 0 : 1
    border.color: theme.border
    opacity: enabledLook ? 1 : 0.5

    Accessible.role: Accessible.Button
    Accessible.name: label

    Text {
        id: text
        anchors.centerIn: parent
        text: root.label
        color: root.primary ? theme.primaryFg : theme.fg
        font.pixelSize: theme.textBody
        font.weight: Font.Medium
    }
    HoverHandler {
        id: hover
        cursorShape: Qt.PointingHandCursor
    }
    TapHandler {
        onTapped: if (root.enabledLook) root.clicked()
    }
}
