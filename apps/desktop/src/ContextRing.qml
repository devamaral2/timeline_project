import QtQuick
import QtQuick.Shapes

// How full the context is, as a ring: a faint track and an arc of `percent`
// per cent from the top, clockwise. Brand colour, warning from 75 %. A
// negative percent (unknown) draws the track alone.
Item {
    id: root

    property int percent: 0
    property real size: 14
    property color tone: percent >= 75 ? theme.warning : theme.brand

    implicitWidth: size
    implicitHeight: size

    Shape {
        width: 16
        height: 16
        scale: root.size / 16
        transformOrigin: Item.TopLeft
        preferredRendererType: Shape.CurveRenderer

        ShapePath {
            strokeColor: theme.border
            strokeWidth: 1.8
            fillColor: "transparent"

            PathAngleArc {
                centerX: 8
                centerY: 8
                radiusX: 6.2
                radiusY: 6.2
                startAngle: 0
                sweepAngle: 360
            }
        }
        ShapePath {
            objectName: "contextRingArc"
            strokeColor: root.percent > 0 ? root.tone : "transparent"
            strokeWidth: 1.8
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap

            PathAngleArc {
                centerX: 8
                centerY: 8
                radiusX: 6.2
                radiusY: 6.2
                startAngle: -90
                sweepAngle: Math.min(359.9, Math.max(0, root.percent) * 3.6)
            }
        }
    }
}
