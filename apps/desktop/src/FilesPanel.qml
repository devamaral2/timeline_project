import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The folder tree of the worktree in front (opened folder by folder), with the
// git state of each file (A added, M modified, ? untracked) and a read-only
// preview of the selected file. Expanded, the tree and the preview sit side by
// side. Nothing here edits a file.
Item {
    id: root

    objectName: "filesPanel"

    readonly property bool wide: workspace.drawerExpanded

    function markColor(mark) {
        switch (mark) {
        case "A":
            return theme.brand;
        case "D":
            return theme.destructive;
        case "R":
            return theme.routine;
        case "?":
            return theme.muted;
        }
        return theme.warning;
    }

    // Fresh listings and git state each time the panel opens.
    Component.onCompleted: files.refresh()

    WorktreeEmpty {
        objectName: "filesUnavailable"
        anchors.fill: parent
        icon: "files"
        visible: !worktree.available && !worktree.loading
    }

    GridLayout {
        anchors.fill: parent
        anchors.margins: 12
        visible: worktree.available
        columns: root.wide ? 2 : 1
        columnSpacing: 12
        rowSpacing: 12

        // The tree. Stacked, it and the preview ask for the same height, so they share it.
        ColumnLayout {
            Layout.fillWidth: !root.wide || files.selectedPath === ""
            Layout.fillHeight: true
            Layout.preferredWidth: root.wide ? 300 : -1
            Layout.preferredHeight: 1
            spacing: 8

            RowLayout {
                Layout.fillWidth: true
                spacing: 8

                Label {
                    objectName: "filesChanged"
                    Layout.fillWidth: true
                    text: files.gitAvailable ? qsTr("%n changed", "", files.changedCount) : qsTr("Not a git work tree")
                    color: files.changedCount > 0 ? theme.warning : theme.muted
                    font.pixelSize: theme.textBody
                    elide: Text.ElideRight
                }
                PanelButton {
                    objectName: "filesRefresh"
                    text: qsTr("Refresh")
                    onClicked: files.refresh()
                }
            }

            Rectangle {
                Layout.fillWidth: true
                Layout.fillHeight: true
                radius: theme.corners[6]
                color: theme.bg
                border.width: 1
                border.color: theme.border
                clip: true

                ListView {
                    id: tree

                    objectName: "fileTree"
                    anchors.fill: parent
                    anchors.margins: 4
                    clip: true
                    model: files
                    boundsBehavior: Flickable.StopAtBounds
                    ScrollBar.vertical: ScrollBar {
                    }

                    delegate: Rectangle {
                        id: row

                        required property int index
                        required property string name
                        required property string path
                        required property int depth
                        required property bool isDir
                        required property bool expandable
                        required property bool expanded
                        required property bool loading
                        required property string git
                        required property bool gitInside

                        objectName: "fileRow:" + name
                        width: tree.width - (tree.ScrollBar.vertical.visible ? 10 : 0)
                        height: 26
                        radius: theme.corners[4]
                        color: files.selectedPath === path ? theme.brandSoft : rowHover.hovered ? theme.surfaceAlt : "transparent"

                        Accessible.role: Accessible.Button
                        Accessible.name: name

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 6 + row.depth * 14
                            anchors.rightMargin: 8
                            spacing: 4

                            Item {
                                implicitWidth: 12
                                implicitHeight: 12
                                Icon {
                                    anchors.centerIn: parent
                                    visible: row.expandable
                                    name: "chevronRight"
                                    size: 11
                                    color: theme.muted
                                    rotation: row.expanded ? 90 : 0
                                }
                            }
                            Label {
                                Layout.fillWidth: true
                                text: row.name
                                color: row.isDir ? theme.fg : files.selectedPath === row.path ? theme.brandText : theme.fg
                                font.family: theme.mono
                                font.pixelSize: theme.textBody
                                font.weight: row.isDir ? Font.Medium : Font.Normal
                                elide: Text.ElideRight
                            }
                            Label {
                                visible: row.loading
                                text: "…"
                                color: theme.muted
                                font.pixelSize: theme.textBody
                            }
                            Rectangle {
                                objectName: "fileInside:" + row.name
                                visible: row.isDir && row.gitInside && !row.expanded
                                implicitWidth: 6
                                implicitHeight: 6
                                radius: theme.corners[3]
                                color: theme.warning
                            }
                            Label {
                                objectName: "fileMark:" + row.name
                                visible: row.git !== ""
                                text: row.git
                                color: root.markColor(row.git)
                                font.family: theme.mono
                                font.pixelSize: theme.textSmall
                                font.weight: Font.DemiBold
                            }
                        }
                        HoverHandler {
                            id: rowHover
                            cursorShape: Qt.PointingHandCursor
                        }
                        TapHandler {
                            onTapped: row.isDir ? files.toggle(row.index) : files.select(row.index)
                        }
                    }
                }

                Label {
                    objectName: "filesNote"
                    anchors.centerIn: parent
                    width: parent.width - 32
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.Wrap
                    visible: tree.count === 0
                    text: files.loading ? qsTr("Loading…") : files.error !== "" ? files.error : qsTr("This folder is empty.")
                    color: theme.muted
                    font.pixelSize: theme.textBody
                }
            }
        }

        // The selected file, read-only.
        ColumnLayout {
            objectName: "filePreview"
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.preferredHeight: 1
            visible: files.selectedPath !== ""
            spacing: 8

            RowLayout {
                Layout.fillWidth: true
                spacing: 8

                Label {
                    objectName: "filePreviewName"
                    Layout.fillWidth: true
                    text: files.selectedRelative
                    color: theme.brandText
                    font.family: theme.mono
                    font.pixelSize: theme.textBody
                    elide: Text.ElideMiddle
                }
                Label {
                    visible: files.selectedMark !== ""
                    text: files.selectedMark
                    color: root.markColor(files.selectedMark)
                    font.family: theme.mono
                    font.pixelSize: theme.textSmall
                    font.weight: Font.DemiBold
                }
                IconButton {
                    objectName: "filePreviewClose"
                    implicitWidth: 24
                    implicitHeight: 24
                    icon: "close"
                    iconSize: 12
                    outlined: false
                    tip: qsTr("Close the file")
                    onClicked: files.clearSelection()
                }
            }

            Rectangle {
                Layout.fillWidth: true
                Layout.fillHeight: true
                radius: theme.corners[6]
                color: theme.bg
                border.width: 1
                border.color: theme.border
                clip: true

                ListView {
                    id: lines

                    objectName: "filePreviewLines"
                    anchors.fill: parent
                    anchors.margins: 8
                    clip: true
                    visible: files.previewState === "text"
                    model: files.previewLines
                    boundsBehavior: Flickable.StopAtBounds
                    ScrollBar.vertical: ScrollBar {
                    }

                    delegate: Row {
                        id: line

                        required property int index
                        required property string modelData

                        width: lines.width - (lines.ScrollBar.vertical.visible ? 10 : 0)
                        spacing: 8

                        Label {
                            width: Math.round(36 * theme.textScale)
                            horizontalAlignment: Text.AlignRight
                            text: line.index + 1
                            color: theme.muted
                            opacity: 0.6
                            font.family: theme.mono
                            font.pixelSize: theme.textBody
                        }
                        Label {
                            width: parent.width - 44
                            text: line.modelData === "" ? " " : line.modelData
                            color: theme.fg
                            font.family: theme.mono
                            font.pixelSize: theme.textBody
                            wrapMode: Text.WrapAnywhere
                            textFormat: Text.PlainText
                        }
                    }
                }

                Label {
                    objectName: "filePreviewNote"
                    anchors.centerIn: parent
                    width: parent.width - 32
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.Wrap
                    visible: files.previewState !== "text"
                    text: {
                        switch (files.previewState) {
                        case "loading":
                            return qsTr("Loading…");
                        case "binary":
                            return qsTr("Binary file: not shown.");
                        case "empty":
                            return qsTr("Empty file.");
                        case "error":
                            return qsTr("Could not read the file: %1").arg(files.previewError);
                        }
                        return "";
                    }
                    color: theme.muted
                    font.pixelSize: theme.textBody
                }
            }

            Label {
                objectName: "filePreviewTruncated"
                Layout.fillWidth: true
                visible: files.previewState === "text" && files.previewTruncated
                text: qsTr("Only the start of the file is shown.")
                color: theme.muted
                font.pixelSize: theme.textSmall
            }
        }
    }
}
