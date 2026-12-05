import QtQuick
import QtQuick.Layouts

// A drawer of the Claude mode ("Open now", "Recent"): a header with a chevron,
// the title and the count, then, when open, the sessions grouped by folder (a
// worktree is a folder). It draws nothing while it has no sessions. Named after
// the drawer: `<objectName>Header`, `<objectName>Count`; a folder is
// `claudeFolder-<path>`.
ColumnLayout {
    id: root

    property string title
    property var groups: []
    property int count: 0
    // Sessions that match but are not drawn (the list is capped).
    property int hidden: 0
    property bool open: false
    signal toggled

    visible: count > 0
    spacing: 0

    DrawerHeader {
        Layout.fillWidth: true
        name: root.objectName
        title: root.title
        count: root.count
        open: root.open
        onToggled: root.toggled()
    }
    // Rows exist only while open.
    Repeater {
        model: root.open ? root.groups : []

        ColumnLayout {
            id: group
            required property var modelData
            Layout.fillWidth: true
            spacing: 0

            Item {
                objectName: "claudeFolder-" + group.modelData.folder
                Layout.fillWidth: true
                implicitHeight: 28

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 12
                    anchors.rightMargin: 12
                    spacing: 8

                    ProjectGlyph {
                        projectName: group.modelData.folderLabel
                        size: 13
                    }
                    Text {
                        objectName: "claudeFolderLabel"
                        Layout.fillWidth: true
                        text: group.modelData.folderLabel !== "" ? group.modelData.folderLabel : qsTr("No folder")
                        color: theme.fg
                        font.pixelSize: theme.textBody
                        font.weight: Font.DemiBold
                        elide: Text.ElideRight
                    }
                }
            }
            Repeater {
                model: group.modelData.rows

                ClaudeSessionRow {
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    row: modelData
                    divider: index < group.modelData.rows.length - 1
                }
            }
        }
    }
    Text {
        objectName: root.objectName + "Hidden"
        visible: root.open && root.hidden > 0
        Layout.fillWidth: true
        Layout.margins: 12
        text: qsTr("%n more sessions, search to find them", "", root.hidden)
        color: theme.muted
        font.pixelSize: theme.textBody
        wrapMode: Text.Wrap
    }
}
