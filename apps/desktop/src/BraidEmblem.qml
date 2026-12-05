import QtQuick
import QtQuick.Shapes

// Braid's three-strand emblem (viewBox 29 7 42 87), tinted by the palette.
Item {
    id: root

    property real size: 44

    implicitHeight: size
    implicitWidth: size * 42 / 87

    Shape {
        width: 42
        height: 87
        scale: root.size / 87
        transformOrigin: Item.TopLeft
        preferredRendererType: Shape.CurveRenderer

        ShapePath {
            strokeColor: Qt.rgba(theme.muted.r, theme.muted.g, theme.muted.b, 0.55)
            strokeWidth: 5.8
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin
            PathSvg { path: "M37.96 4.24L37.96 10.05L27.81 27L15.16 41.52L17.85 51.93" }
        }
        ShapePath {
            strokeColor: theme.brand
            strokeWidth: 5.8
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin
            PathSvg { path: "M4.04 4.24L4.04 10.06L25.76 33.31L14.54 56.08L21 67.22" }
        }
        ShapePath {
            strokeColor: theme.fg
            strokeWidth: 5.8
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin
            PathSvg { path: "M21 4.24L21 21.65L14.14 31.57L27.86 51.87L20.57 65.17" }
        }
        ShapePath {
            strokeColor: "transparent"
            fillColor: theme.brand
            PathSvg { path: "M14.9 79.9A6.1 6.1 0 1 0 27.1 79.9A6.1 6.1 0 1 0 14.9 79.9Z" }
        }
    }
}
