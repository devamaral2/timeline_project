import QtQuick
import QtQuick.Shapes

// The project's line glyph in the project's colour. Both come from the project's
// name, the same way on the web and on Android (see projectglyphs.h).
Item {
    id: root

    property string projectName
    property bool personal: false
    property real size: 15
    // Read through a block so the binding follows palette changes.
    readonly property color tint: {
        void theme.light;
        void theme.muted;
        return theme.projectColor(projectName, personal);
    }

    implicitWidth: size
    implicitHeight: size

    Shape {
        width: 16
        height: 16
        scale: root.size / 16
        transformOrigin: Item.TopLeft
        preferredRendererType: Shape.CurveRenderer

        ShapePath {
            strokeColor: root.tint
            strokeWidth: 1.4
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin

            PathSvg {
                path: theme.projectGlyph(root.projectName, root.personal)
            }
        }
    }
}
