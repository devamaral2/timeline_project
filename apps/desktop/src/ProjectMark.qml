import QtQuick
import QtQuick.Layouts

// A project as the lists show it: its glyph and, when asked, its name.
RowLayout {
    id: root

    property string projectName
    property string glyph // the project's mark in use (see ProjectGlyph)
    property int hue: -1
    property real size: 15
    property bool showName: true
    property int nameSize: theme.textTitle
    property bool nameBold: true
    property color nameColor: theme.fg

    spacing: 8

    ProjectGlyph {
        glyph: root.glyph
        hue: root.hue
        size: root.size
    }
    Text {
        visible: root.showName
        Layout.fillWidth: true
        text: root.projectName
        color: root.nameColor
        font.pixelSize: root.nameSize
        font.weight: root.nameBold ? Font.DemiBold : Font.Normal
        elide: Text.ElideRight
    }
}
