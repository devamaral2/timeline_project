import QtQuick
import QtQuick.Layouts

// A collapsible drawer of the list ("For later", "Finished"): a header with a
// chevron, the title and the count, then the rows when open. It draws nothing
// while it has no rows. The header and the count are named after the drawer:
// `<objectName>Header`, `<objectName>Count`.
ColumnLayout {
    id: root

    property string title
    property var rows: []
    property bool open: false
    signal toggled

    visible: rows.length > 0
    spacing: 0

    DrawerHeader {
        Layout.fillWidth: true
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
            Layout.fillWidth: true
            row: modelData
            divider: index < root.rows.length - 1
        }
    }
}
