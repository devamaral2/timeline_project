import QtQuick

// A collapsible drawer of the list ("For later", "Finished"): a header with a
// chevron, the title and the count, then the rows when open. It draws nothing
// while it has no rows. The header and the count are named after the drawer:
// `<objectName>Header`, `<objectName>Count`.
//
// The lists of the left bar are positioners (Column), not layouts: their rows come and go while
// another mode is in front, and before Qt 6.7 a layout that is resized right after losing a row
// reads the row that is gone.
Column {
    id: root

    property string title
    property var rows: []
    property bool open: false
    signal toggled

    visible: rows.length > 0

    DrawerHeader {
        width: root.width
        name: root.objectName
        title: root.title
        count: root.rows.length
        open: root.open
        onToggled: root.toggled()
    }
    // Rows exist only while open: a long Finished drawer costs nothing closed.
    Repeater {
        model: root.open ? root.rows : []

        TaskRow {
            required property var modelData
            required property int index
            width: root.width
            row: modelData
            divider: index < root.rows.length - 1
        }
    }
}
