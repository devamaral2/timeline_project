import QtQuick
import QtQuick.Shapes

// The state of a task as a small glyph. Its `kind` is a Situation ("review": an
// empty ring that waits for you, "reviewed": a ring with a check, "bookmarked":
// a filled bookmark), "pulse" (work in progress, a breathing dot) or one of the
// eleven statuses of an agent task (ADR 0023): a rounded square with its own
// drawing inside, the same ones web and Android draw (agent-status-icon.tsx), on
// a 20 x 20 grid.
Item {
    id: root

    property string kind: "review"
    property real size: 16

    readonly property var statusKinds: ["preparing", "queued", "starting", "running", "waiting", "awaiting_transcription",
                                        "completed", "interrupted", "failed", "cancelled", "rolled_back"]
    readonly property bool isStatus: statusKinds.indexOf(kind) >= 0
    readonly property color tint: kind === "reviewed" || kind === "pulse" || kind === "completed" || kind === "starting" || kind === "running" ? theme.brand
                                  : kind === "bookmarked" || kind === "waiting" || kind === "interrupted" ? theme.warning
                                  : kind === "failed" ? theme.destructive : theme.muted
    readonly property var paths: ({
        "review": "M3.5 12A8.5 8.5 0 1 0 20.5 12A8.5 8.5 0 1 0 3.5 12Z",
        "reviewed": "M3 12A9 9 0 1 0 21 12A9 9 0 1 0 3 12ZM8.5 12.2L10.8 14.5L15.6 9.5",
        "bookmarked": "M19 21L12 16L5 21V5A2 2 0 0 1 7 3H17A2 2 0 0 1 19 5Z"
    })
    // The status drawings, centred on (10, 10): the lines, and the shapes filled with the tint.
    readonly property var statusLines: ({
        "starting": "M5.75 10A4.25 4.25 0 1 0 14.25 10A4.25 4.25 0 1 0 5.75 10Z",
        "awaiting_transcription": "M7 10A3 3 0 1 0 13 10A3 3 0 1 0 7 10Z",
        "completed": "M6.2 10.2L8.8 12.8L13.8 7.4",
        "interrupted": "M6.5 10H13.5",
        "failed": "M10 5.8V10.8",
        "cancelled": "M6.8 6.8L13.2 13.2M13.2 6.8L6.8 13.2",
        "rolled_back": "M9.4 6.6L6 10L9.4 13.4M14 6.6L10.6 10L14 13.4"
    })
    readonly property var statusSolids: ({
        "queued": "M8.25 10A1.75 1.75 0 1 0 11.75 10A1.75 1.75 0 1 0 8.25 10Z",
        "running": "M7.5 6H12.5A1.5 1.5 0 0 1 14 7.5V12.5A1.5 1.5 0 0 1 12.5 14H7.5A1.5 1.5 0 0 1 6 12.5V7.5A1.5 1.5 0 0 1 7.5 6Z",
        "waiting": "M4.8 10A1.2 1.2 0 1 0 7.2 10A1.2 1.2 0 1 0 4.8 10ZM8.8 10A1.2 1.2 0 1 0 11.2 10A1.2 1.2 0 1 0 8.8 10ZM12.8 10A1.2 1.2 0 1 0 15.2 10A1.2 1.2 0 1 0 12.8 10Z",
        "failed": "M8.95 14.1A1.05 1.05 0 1 0 11.05 14.1A1.05 1.05 0 1 0 8.95 14.1Z"
    })

    implicitWidth: size
    implicitHeight: size

    Shape {
        visible: root.kind !== "pulse" && !root.isStatus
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

    // The status glyph: a rounded square (18 wide, radius 5, line 1.6) on a 20 grid, scaled to `size`.
    Item {
        objectName: "statusGlyph"
        visible: root.isStatus
        width: 20
        height: 20
        scale: root.size / 20
        transformOrigin: Item.TopLeft

        Shape {
            anchors.fill: parent
            preferredRendererType: Shape.CurveRenderer

            ShapePath {
                strokeColor: root.kind === "starting" ? Qt.alpha(root.tint, 0.4) : root.tint
                strokeWidth: 1.6
                fillColor: root.kind === "completed" ? root.tint : "transparent"
                strokeStyle: root.kind === "preparing" ? ShapePath.DashLine : ShapePath.SolidLine
                dashPattern: [1.94, 1.37]
                capStyle: root.kind === "preparing" ? ShapePath.FlatCap : ShapePath.RoundCap
                joinStyle: ShapePath.RoundJoin

                PathSvg {
                    path: "M6 1H14A5 5 0 0 1 19 6V14A5 5 0 0 1 14 19H6A5 5 0 0 1 1 14V6A5 5 0 0 1 6 1Z"
                }
            }
        }
        Shape {
            anchors.fill: parent
            transformOrigin: Item.Center
            preferredRendererType: Shape.CurveRenderer

            ShapePath {
                // The tick of a completed task is drawn in the colour of the background, over the filled square.
                strokeColor: root.kind === "completed" ? theme.bg : root.tint
                strokeWidth: 1.6
                fillColor: "transparent"
                strokeStyle: root.kind === "starting" ? ShapePath.DashLine : ShapePath.SolidLine
                dashPattern: [11.9, 4.8]
                capStyle: ShapePath.RoundCap
                joinStyle: ShapePath.RoundJoin

                PathSvg {
                    path: root.statusLines[root.kind] || ""
                }
            }
            RotationAnimation on rotation {
                running: root.kind === "starting" && root.visible
                loops: Animation.Infinite
                from: 0
                to: 360
                duration: 900
            }
        }
        Shape {
            anchors.fill: parent
            preferredRendererType: Shape.CurveRenderer

            ShapePath {
                strokeColor: "transparent"
                fillColor: root.tint

                PathSvg {
                    path: root.statusSolids[root.kind] || ""
                }
            }
            SequentialAnimation on opacity {
                running: root.kind === "running" && root.visible
                loops: Animation.Infinite
                NumberAnimation { to: 0.35; duration: 700; easing.type: Easing.InOutQuad }
                NumberAnimation { to: 1; duration: 700; easing.type: Easing.InOutQuad }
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
