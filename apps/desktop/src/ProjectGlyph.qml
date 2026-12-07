import QtQuick
import QtQuick.Shapes

// The project's line glyph in the project's colour: the mark the server sends in
// every project reference, drawn from its catalog (`markCatalog`). With no
// drawing yet the place is kept, empty.
Item {
    id: root

    objectName: "projectGlyph"

    property string glyph
    property int hue: -1 // -1: the neutral colour
    property real size: 15
    // Read through a block so the binding follows palette changes.
    readonly property color tint: {
        void theme.light;
        void theme.muted;
        return theme.projectColor(hue);
    }
    // And through another so it follows the catalog.
    readonly property string pathData: {
        void markCatalog.version;
        return markCatalog.pathOf(glyph);
    }

    implicitWidth: size
    implicitHeight: size

    Shape {
        visible: root.pathData !== ""
        width: markCatalog.grid
        height: markCatalog.grid
        scale: root.size / markCatalog.grid
        transformOrigin: Item.TopLeft
        preferredRendererType: Shape.CurveRenderer

        ShapePath {
            strokeColor: root.tint
            strokeWidth: markCatalog.strokeWidth
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin

            PathSvg {
                path: root.pathData
            }
        }
    }
}
