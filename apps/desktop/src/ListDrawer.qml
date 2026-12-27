import QtQuick
import QtQuick.Controls

// A collapsible drawer of the Threads and Tasks lists ("Reserved", "Finished"): a header with a
// chevron, the title and the count, then the rows when open. It draws nothing
// while it has no rows. The header and the count are named after the drawer:
// `<objectName>Header`, `<objectName>Count`. `delegate` draws one row.
//
// The rows take all the room they need, or up to `maxRowsHeight` and then they scroll (`<objectName>Rows`), with the
// header in its place.
//
// The lists of the left bar are positioners (Column), not layouts: their rows come and go while
// another mode is in front, and before Qt 6.7 a layout that is resized right after losing a row
// reads the row that is gone.
Column {
    id: root

    property string title
    property var rows: []
    property bool open: false
    property alias delegate: list.delegate
    property alias gap: header.gap
    property real maxRowsHeight: Infinity
    readonly property real headerHeight: visible ? header.implicitHeight : 0
    readonly property real rowsHeight: visible ? rowsColumn.implicitHeight : 0 // of all of them, on screen or not
    signal toggled
    signal scrolled

    visible: rows.length > 0

    DrawerHeader {
        id: header
        width: root.width
        name: root.objectName
        title: root.title
        count: root.rows.length
        open: root.open
        onToggled: root.toggled()
    }
    // Rows exist only while open: a long Finished drawer costs nothing closed.
    Flickable {
        objectName: root.objectName + "Rows"
        width: root.width
        height: Math.min(contentHeight, root.maxRowsHeight)
        contentWidth: width
        contentHeight: rowsColumn.implicitHeight
        interactive: contentHeight > height
        clip: interactive
        boundsBehavior: Flickable.StopAtBounds
        onContentYChanged: root.scrolled()

        ScrollBar.vertical: ScrollBar {
        }

        Column {
            id: rowsColumn
            width: root.width

            Repeater {
                id: list
                model: root.open ? root.rows : []
            }
        }
    }
}
