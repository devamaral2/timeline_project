import QtQuick
import QtQuick.Shapes

// The Situation of a task as a small glyph: "review" (an empty ring: it waits
// for you), "reviewed" (a ring with a check), "bookmarked" (a filled bookmark)
// or "pulse" (work in progress, a breathing dot).
Item {
    id: root

    property string kind: "review"
    property real size: 16

    readonly property color tint: kind === "reviewed" || kind === "pulse" ? theme.brand
                                  : kind === "bookmarked" ? theme.warning : theme.muted
    readonly property var paths: ({
        "review": "M3.5 12A8.5 8.5 0 1 0 20.5 12A8.5 8.5 0 1 0 3.5 12Z",
        "reviewed": "M3 12A9 9 0 1 0 21 12A9 9 0 1 0 3 12ZM8.5 12.2L10.8 14.5L15.6 9.5",
        "bookmarked": "M19 21L12 16L5 21V5A2 2 0 0 1 7 3H17A2 2 0 0 1 19 5Z"
    })

    implicitWidth: size
    implicitHeight: size

    Shape {
        visible: root.kind !== "pulse"
        width: 24
        height: 24
        scale: root.size * 0.94 / 24
        x: root.size * 0.03
        y: root.size * 0.03
        transformOrigin: Item.TopLeft
        preferredRendererType: Shape.CurveRenderer

        ShapePath {
            strokeColor: root.tint
            strokeWidth: root.kind === "review" ? 1.7 : 1.8
            fillColor: root.kind === "bookmarked" ? root.tint : "transparent"
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin

            PathSvg {
                path: root.paths[root.kind] || ""
            }
        }
    }

    Rectangle {
        id: dot
        visible: root.kind === "pulse"
        anchors.centerIn: parent
        width: root.size * 0.62
        height: width
        radius: width / 2
        color: root.tint

        SequentialAnimation {
            running: dot.visible && root.visible
            loops: Animation.Infinite
            ParallelAnimation {
                NumberAnimation { target: dot; property: "opacity"; to: 0.42; duration: 900; easing.type: Easing.InOutQuad }
                NumberAnimation { target: dot; property: "scale"; to: 0.84; duration: 900; easing.type: Easing.InOutQuad }
            }
            ParallelAnimation {
                NumberAnimation { target: dot; property: "opacity"; to: 1; duration: 900; easing.type: Easing.InOutQuad }
                NumberAnimation { target: dot; property: "scale"; to: 1; duration: 900; easing.type: Easing.InOutQuad }
            }
        }
    }
}
