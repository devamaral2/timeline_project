import QtQuick
import QtQuick.Layouts

// One artifact in the list: its TypeCapsule, the title, a one-line snippet of
// the text, and under it the project's glyph with its name and the "+ @ attach"
// action. A click on the row opens the artifact in reading; the action puts it
// in the composer's queue and is not a click on the row. `row` is an
// ArtifactList row.
Rectangle {
    id: root

    property var row
    property bool divider: true

    readonly property string rowId: row ? row.id : ""
    readonly property string typeKey: row ? row.type : ""

    objectName: "artifactRow-" + rowId
    implicitHeight: content.implicitHeight + 20
    color: hover.hovered ? theme.surface : "transparent"

    Accessible.role: Accessible.Button
    Accessible.name: row ? row.title : ""

    // The row's own click: open in reading. The action below takes an
    // exclusive grab, so its click never reaches this one.
    TapHandler {
        onTapped: workspace.openArtifact(root.rowId)
    }
    HoverHandler {
        id: hover
        cursorShape: Qt.PointingHandCursor
    }

    RowLayout {
        id: content
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: 12
        anchors.rightMargin: 12
        anchors.topMargin: 10
        spacing: 10

        TypeCapsule {
            objectName: "artifactCapsule"
            Layout.alignment: Qt.AlignTop
            type: root.typeKey
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 3

            Text {
                objectName: "artifactTitle"
                Layout.fillWidth: true
                text: root.row ? root.row.title : ""
                color: theme.fg
                font.pixelSize: theme.textTitle
                font.weight: Font.Medium
                elide: Text.ElideRight
            }
            Text {
                objectName: "artifactSnippet"
                Layout.fillWidth: true
                visible: text !== ""
                text: root.row ? root.row.snippet : ""
                color: theme.muted
                font.pixelSize: theme.textBody
                elide: Text.ElideRight
            }
            RowLayout {
                Layout.fillWidth: true
                Layout.topMargin: 1
                spacing: 8

                ProjectMark {
                    objectName: "artifactProject"
                    Layout.fillWidth: true
                    projectName: root.row ? root.row.projectName : ""
                    glyph: root.row ? root.row.projectGlyph : ""
                    hue: root.row ? root.row.projectHue : -1
                    size: 14
                    nameSize: theme.textBody
                    nameBold: false
                    nameColor: theme.muted
                    spacing: 6
                }
                Rectangle {
                    id: attach
                    objectName: "artifactAttach-" + root.rowId
                    implicitWidth: attachLabel.implicitWidth + 12
                    implicitHeight: 20
                    radius: Math.min(4, theme.radius)
                    color: attachHover.hovered ? theme.brandSoft : "transparent"
                    border.width: 1
                    border.color: attachHover.hovered ? theme.brand : theme.border

                    Accessible.role: Accessible.Button
                    Accessible.name: qsTr("Attach to the message")

                    Text {
                        id: attachLabel
                        anchors.centerIn: parent
                        text: qsTr("+ @ attach")
                        color: attachHover.hovered ? theme.brand : theme.muted
                        font.pixelSize: theme.textSmall
                        font.family: theme.mono
                    }
                    HoverHandler {
                        id: attachHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        gesturePolicy: TapHandler.ReleaseWithinBounds
                        onTapped: workspace.attachArtifact(root.rowId, root.row ? root.row.title : "")
                    }
                }
            }
        }
    }

    Divider {
        visible: root.divider
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.leftMargin: 42
    }
}
