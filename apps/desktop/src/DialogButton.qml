import QtQuick

// A text button of the small dialogs and cards: a quiet outlined one, the filled `primary`
// (the app's primary colour, the one of the send button), or `danger` (a red outline and
// text). A disabled one (`enabled: false`) is dimmed and inert.
Rectangle {
    id: root

    property string label
    property bool primary: false
    property bool danger: false
    signal clicked

    implicitWidth: text.implicitWidth + 24
    implicitHeight: 30
    radius: Math.min(4, theme.radius)
    color: primary ? theme.primary : hover.hovered && enabled ? theme.hover : "transparent"
    border.width: primary ? 0 : 1
    border.color: danger ? theme.destructive : theme.border
    opacity: enabled ? 1 : 0.5

    Accessible.role: Accessible.Button
    Accessible.name: label

    Text {
        id: text
        anchors.centerIn: parent
        text: root.label
        color: root.primary ? theme.primaryFg : root.danger ? theme.destructive : theme.fg
        font.pixelSize: theme.textBody
        font.weight: Font.Medium
    }
    HoverHandler {
        id: hover
        cursorShape: root.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
    }
    TapHandler {
        enabled: root.enabled
        onTapped: root.clicked()
    }
}
