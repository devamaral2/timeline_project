import QtQuick
import QtQuick.Controls

// A small outlined text button for the tool panels (files, terminal, browser).
// `primary` is the brand-coloured one; a disabled one is dimmed and inert.
Rectangle {
    id: root

    property string text
    property bool primary: false
    signal clicked

    implicitWidth: label.implicitWidth + 18
    implicitHeight: 26
    radius: Math.min(4, theme.radius)
    opacity: enabled ? 1 : 0.4
    color: primary ? theme.brandSoft : hover.hovered && enabled ? theme.surfaceAlt : "transparent"
    border.width: 1
    border.color: primary ? theme.brand : theme.border

    Accessible.role: Accessible.Button
    Accessible.name: text

    Label {
        id: label
        anchors.centerIn: parent
        text: root.text
        color: root.primary ? theme.brand : theme.fg
        font.pixelSize: theme.textBody
        font.weight: root.primary ? Font.Medium : Font.Normal
    }
    HoverHandler {
        id: hover
        cursorShape: Qt.PointingHandCursor
    }
    TapHandler {
        enabled: root.enabled
        onTapped: root.clicked()
    }
}
