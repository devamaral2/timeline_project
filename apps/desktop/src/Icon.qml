import QtQuick
import QtQuick.Shapes

// A stroked line icon from the design's icon set, drawn in a 24 x 24 box and
// scaled to `size`. Add an icon by adding its path data to `paths`.
Item {
    id: root

    property string name
    property real size: 15
    property color color: theme.fg
    property real strokeWidth: 1.6

    readonly property var paths: ({
        "worktree": "M15 18A3 3 0 1 0 21 18A3 3 0 1 0 15 18ZM3 6A3 3 0 1 0 9 6A3 3 0 1 0 3 6ZM13 6h3a2 2 0 0 1 2 2v7M6 9V21",
        "commits": "M8.5 12A3.5 3.5 0 1 0 15.5 12A3.5 3.5 0 1 0 8.5 12ZM3 12H8.5M15.5 12H21",
        "files": "M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z",
        "artifacts": "M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2zM14 2V8H20M8 13H16M8 17H12.5",
        "terminal": "M4 17L10 11L4 5M12 19H20",
        "browser": "M2 12A10 10 0 1 0 22 12A10 10 0 1 0 2 12ZM2 12H22M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
        "subagents": "M9.5 5A2.5 2.5 0 1 0 14.5 5A2.5 2.5 0 1 0 9.5 5ZM3.5 18A2.5 2.5 0 1 0 8.5 18A2.5 2.5 0 1 0 3.5 18ZM15.5 18A2.5 2.5 0 1 0 20.5 18A2.5 2.5 0 1 0 15.5 18ZM12 7.5v3.5l-5 4.5M12 11l5 4.5",
        "robot": "M7 8H17A3 3 0 0 1 20 11V17A3 3 0 0 1 17 20H7A3 3 0 0 1 4 17V11A3 3 0 0 1 7 8ZM12 4V8M13 3A1 1 0 1 0 11 3A1 1 0 1 0 13 3ZM10 14A1 1 0 1 0 8 14A1 1 0 1 0 10 14ZM16 14A1 1 0 1 0 14 14A1 1 0 1 0 16 14Z",
        "chevronRight": "M9 18L15 12L9 6",
        "chevronLeft": "M15 18L9 12L15 6",
        "chevronDown": "M6 9L12 15L18 9",
        "agenda": "M5 4H19A2 2 0 0 1 21 6V20A2 2 0 0 1 19 22H5A2 2 0 0 1 3 20V6A2 2 0 0 1 5 4ZM16 2V6M8 2V6M3 10H21",
        "tasks": "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 9h8M8 13h5",
        "search": "M3 11A8 8 0 1 0 19 11A8 8 0 1 0 3 11ZM21 21L16.65 16.65",
        "sidebar": "M5 3H19A2 2 0 0 1 21 5V19A2 2 0 0 1 19 21H5A2 2 0 0 1 3 19V5A2 2 0 0 1 5 3ZM9 3V21",
        "plus": "M12 5V19M5 12H19",
        "context": "M5 12A7 7 0 1 0 19 12A7 7 0 1 0 5 12Z",
        "close": "M6 6L18 18M18 6L6 18",
        "models": "M6 4H18A2 2 0 0 1 20 6V18A2 2 0 0 1 18 20H6A2 2 0 0 1 4 18V6A2 2 0 0 1 6 4ZM9 9H15V15H9ZM9 1V4M15 1V4M9 20V23M15 20V23M20 9H23M20 14H23M1 9H4M1 14H4",
        "claude": "M12 3V21M3 12H21M5.6 5.6L18.4 18.4M18.4 5.6L5.6 18.4"
    })

    implicitWidth: size
    implicitHeight: size

    SmoothShape {
        width: 24
        height: 24
        scale: root.size / 24
        transformOrigin: Item.TopLeft

        ShapePath {
            strokeColor: root.color
            strokeWidth: root.strokeWidth
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin

            PathSvg {
                path: root.paths[root.name] || ""
            }
        }
    }
}
