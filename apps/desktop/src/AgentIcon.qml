import QtQuick
import QtQuick.Shapes

// The icon of an agent of the person, of the conversation or of the router, as the web draws it (brandart.h).
Item {
    id: root

    property string icon
    property real size: 26
    property color color: theme.fg

    implicitWidth: size
    implicitHeight: size

    SmoothShape {
        width: 24
        height: 24
        scale: root.size / 24
        transformOrigin: Item.TopLeft

        ShapePath {
            strokeColor: root.color
            strokeWidth: 1.6
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin

            PathSvg {
                path: brandMarks.agentIcon(root.icon)
            }
        }
    }
}
