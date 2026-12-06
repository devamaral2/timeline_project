import QtQuick

// A text button of the small dialogs and cards: a quiet outlined one, the filled `primary`
// (the app's primary colour, the one of the send button), or `danger` (a red outline and
// text). A disabled one (`enabled: false`) is dimmed and inert. Tab reaches it; Return, Enter and
// Space press it.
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

    // The keyboard: reachable with Tab, a ring where it is, and Return, Enter or Space press it.
    activeFocusOnTab: true
    Keys.onReturnPressed: if (enabled) root.clicked()
    Keys.onEnterPressed: if (enabled) root.clicked()
    Keys.onSpacePressed: if (enabled) root.clicked()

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
    FocusRing {
        control: root
        cornerRadius: root.radius
    }
}
