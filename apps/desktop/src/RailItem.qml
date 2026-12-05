import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// One row of the right bar. Expanded it is a 30 px row (glyph, label and an
// optional breathing dot); folded it is a 30 px square showing the glyph alone,
// the label moving to the tooltip. It is active while its panel is open, and a
// click opens or closes that panel. The glyph is `icon`, or anything put
// inside the item (the project's mark, the context ring).
Rectangle {
    id: root

    property string tool
    property string icon
    property string label
    // The tooltip (and accessible name): the label when empty.
    property string tip
    property bool mono: false
    property bool bold: false
    property bool pulsing: false
    property color labelColor: theme.muted
    default property alias glyph: glyphBox.data

    readonly property string textFamily: probe.font.family
    readonly property bool folded: workspace.rightBarCollapsed
    readonly property bool active: workspace.drawerTool === tool

    objectName: "rightBarItem-" + tool
    implicitHeight: 30
    implicitWidth: folded ? 30 : 100
    Layout.fillWidth: !folded
    Layout.preferredWidth: folded ? 30 : -1
    Layout.alignment: folded ? Qt.AlignHCenter : Qt.AlignLeft
    radius: Math.min(4, theme.radius)
    color: active ? theme.brandSoft : hover.hovered ? theme.surface : "transparent"
    border.width: 1
    border.color: active && folded ? theme.brand : "transparent"

    Accessible.role: Accessible.Button
    Accessible.name: tip !== "" ? tip : label

    Label {
        id: probe
        visible: false
    }

    RowLayout {
        anchors.fill: parent
        anchors.leftMargin: root.folded ? 0 : 6
        anchors.rightMargin: root.folded ? 0 : 6
        spacing: 8

        Item {
            id: glyphBox
            Layout.preferredWidth: 14
            Layout.preferredHeight: 14
            Layout.alignment: Qt.AlignVCenter
            Layout.leftMargin: root.folded ? (root.width - 14) / 2 : 0

            Icon {
                anchors.centerIn: parent
                visible: root.icon !== ""
                name: root.icon
                size: 14
                color: root.active ? theme.brand : theme.muted
            }
        }
        Text {
            objectName: root.objectName + "-label"
            visible: !root.folded
            Layout.fillWidth: true
            text: root.label
            color: root.active ? theme.brand : root.labelColor
            font.pixelSize: root.mono || root.bold ? theme.textLabel : theme.textBody
            font.family: root.mono ? theme.mono : root.textFamily
            font.weight: root.bold ? Font.DemiBold : Font.Normal
            elide: Text.ElideRight
        }
        PulseDot {
            objectName: root.objectName + "-pulse"
            visible: root.pulsing && !root.folded
            running: visible
        }
    }
    // Folded, the dot sits on the corner of the glyph.
    PulseDot {
        objectName: root.objectName + "-pulseFolded"
        visible: root.pulsing && root.folded
        running: visible
        x: root.width - width - 4
        y: 4
    }

    HoverHandler {
        id: hover
        cursorShape: Qt.PointingHandCursor
    }
    TapHandler {
        onTapped: workspace.toggleTool(root.tool)
    }
    ToolTip.visible: hover.hovered && root.folded
    ToolTip.text: root.tip !== "" ? root.tip : root.label
    ToolTip.delay: 500
}
