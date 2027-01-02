import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The artifacts of the conversation in front (created or changed by its turns)
// and, under them, the one being read, formatted from its markdown. Which one
// is read lives in `inspector` (a request from the left bar or a chat
// reference arrives there, even before this panel exists). "+ @" puts an
// artifact in the composer.
Item {
    id: root

    objectName: "artifactsPanel"

    readonly property var shown: inspector.selectedArtifact
    readonly property string loadState: inspector.artifactState

    Component.onCompleted: inspector.ensureArtifactSelected()

    // "+ @" button, the same look as the lists'.
    component AttachButton: Rectangle {
        id: attach

        property string artifactId
        property string artifactName

        implicitWidth: attachLabel.implicitWidth + 12
        implicitHeight: 20
        radius: theme.corners[4]
        color: attachHover.hovered ? theme.brandSoft : "transparent"
        border.width: 1
        border.color: attachHover.hovered ? theme.brand : theme.border
        Accessible.role: Accessible.Button
        Accessible.name: qsTr("Attach to the message")

        Text {
            id: attachLabel
            anchors.centerIn: parent
            text: "+ @"
            color: attachHover.hovered ? theme.brandText : theme.muted
            font.pixelSize: theme.textSmall
            font.family: theme.mono
        }
        HoverHandler {
            id: attachHover
            cursorShape: Qt.PointingHandCursor
        }
        TapHandler {
            gesturePolicy: TapHandler.ReleaseWithinBounds
            onTapped: workspace.attachArtifact(attach.artifactId, attach.artifactName)
        }
    }

    Flickable {
        id: flick

        anchors.fill: parent
        contentWidth: width
        contentHeight: column.implicitHeight + 28
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: ScrollBar {
        }

        ColumnLayout {
            id: column
            x: 14
            y: 14
            width: flick.width - 28 - 10
            spacing: 14

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 6

                RowLayout {
                    Layout.fillWidth: true
                    Label {
                        Layout.fillWidth: true
                        text: qsTr("Artifacts of this conversation")
                        color: theme.muted
                        font.pixelSize: theme.textBody
                        font.weight: Font.DemiBold
                        font.capitalization: Font.AllUppercase
                        font.letterSpacing: 0.6
                        elide: Text.ElideRight
                    }
                    Label {
                        objectName: "artifactsPanelCount"
                        text: inspector.artifactsCount
                        color: theme.muted
                        font.family: theme.mono
                        font.pixelSize: theme.textBody
                    }
                }
                Label {
                    objectName: "artifactsPanelEmpty"
                    Layout.fillWidth: true
                    visible: inspector.artifactsCount === 0
                    text: inspector.claudeActive ? qsTr("A Claude Code Session creates files in its folder, not Candeia artifacts.")
                          : inspector.hasConversation ? qsTr("No artifact was created in this conversation yet.")
                                                      : qsTr("Open a conversation to see its artifacts.")
                    color: theme.muted
                    font.pixelSize: theme.textLabel
                    wrapMode: Text.Wrap
                }
                Repeater {
                    model: inspector.artifacts

                    delegate: Rectangle {
                        id: row

                        required property var modelData
                        readonly property bool current: inspector.selectedArtifactId === modelData.id

                        objectName: "artifactsPanelRow-" + modelData.id
                        Layout.fillWidth: true
                        implicitHeight: 38
                        radius: theme.corners[4]
                        color: rowHover.hovered ? theme.surface : theme.bg
                        border.width: 1
                        border.color: row.current ? theme.brand : theme.border

                        Accessible.role: Accessible.Button
                        Accessible.name: modelData.name

                        TapHandler {
                            onTapped: inspector.selectArtifact(row.modelData.id)
                        }
                        HoverHandler {
                            id: rowHover
                            cursorShape: Qt.PointingHandCursor
                        }
                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 8
                            anchors.rightMargin: 8
                            spacing: 8

                            TypeCapsule {
                                type: row.modelData.type
                            }
                            Label {
                                Layout.fillWidth: true
                                text: row.modelData.name
                                color: theme.fg
                                font.pixelSize: theme.textLabel
                                font.weight: Font.Medium
                                elide: Text.ElideRight
                            }
                            AttachButton {
                                objectName: "artifactsPanelAttach-" + row.modelData.id
                                artifactId: row.modelData.id
                                artifactName: row.modelData.name
                            }
                        }
                    }
                }
            }

            Divider {
                Layout.fillWidth: true
            }

            // The one being read.
            Label {
                objectName: "artifactHint"
                Layout.fillWidth: true
                visible: inspector.selectedArtifactId === ""
                text: qsTr("Choose an artifact to read it here.")
                color: theme.muted
                font.pixelSize: theme.textLabel
                wrapMode: Text.Wrap
            }
            Label {
                objectName: "artifactLoading"
                visible: root.loadState === "loading" && !root.shown.id
                text: qsTr("Loading…")
                color: theme.muted
                font.pixelSize: theme.textLabel
            }
            Label {
                objectName: "artifactFailed"
                Layout.fillWidth: true
                visible: root.loadState === "failed"
                text: qsTr("Could not open this artifact.")
                color: theme.muted
                font.pixelSize: theme.textLabel
                wrapMode: Text.Wrap
            }

            ColumnLayout {
                objectName: "artifactContent"
                Layout.fillWidth: true
                visible: root.shown.id !== undefined
                spacing: 10

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    TypeCapsule {
                        type: root.shown.type !== undefined ? root.shown.type : ""
                    }
                    Label {
                        objectName: "artifactReaderTitle"
                        Layout.fillWidth: true
                        text: root.shown.name !== undefined ? root.shown.name : ""
                        color: theme.fg
                        font.pixelSize: theme.textHeading
                        font.family: theme.display
                        font.weight: theme.designSystem ? Font.Normal : Font.DemiBold
                        wrapMode: Text.Wrap
                    }
                    AttachButton {
                        objectName: "artifactAttach"
                        artifactId: root.shown.id !== undefined ? root.shown.id : ""
                        artifactName: root.shown.name !== undefined ? root.shown.name : ""
                    }
                }
                ProjectMark {
                    objectName: "artifactReaderProject"
                    Layout.fillWidth: true
                    visible: root.shown.projectName !== undefined && root.shown.projectName !== ""
                    projectName: root.shown.projectName !== undefined ? root.shown.projectName : ""
                    glyph: root.shown.projectGlyph !== undefined ? root.shown.projectGlyph : ""
                    hue: root.shown.projectHue !== undefined ? root.shown.projectHue : -1
                    size: 14
                    nameSize: theme.textBody
                    nameBold: false
                    nameColor: theme.muted
                    spacing: 6
                }
                Divider {
                    Layout.fillWidth: true
                }
                // Sleep, workouts, meals and the person's own types: the screen
                // the server built, in blocks. A saved page or video has its author, date and
                // summary here, above the text.
                ViewBlocks {
                    objectName: "artifactBlocks"
                    Layout.fillWidth: true
                    visible: blocks.length > 0
                    blocks: root.shown.viewBlocks !== undefined ? root.shown.viewBlocks : []
                    hue: root.shown.viewHue !== undefined ? root.shown.viewHue : -1
                }
                // A read-only Text, never a TextEdit: a text field in focus
                // would count as typing and turn the single-key shortcuts off.
                Text {
                    objectName: "artifactBody"
                    Layout.fillWidth: true
                    visible: text !== ""
                    text: root.shown.body !== undefined ? root.shown.body : ""
                    color: theme.fg
                    font.pixelSize: theme.textTitle
                    wrapMode: Text.Wrap
                    textFormat: Text.MarkdownText
                    linkColor: theme.brandText
                    onLinkActivated: link => links.open(link)
                }
                Label {
                    objectName: "artifactNoText"
                    Layout.fillWidth: true
                    visible: root.shown.id !== undefined && !root.shown.body && !(root.shown.viewBlocks && root.shown.viewBlocks.length > 0)
                    text: qsTr("This kind of artifact has no text to show here.")
                    color: theme.muted
                    font.pixelSize: theme.textLabel
                    wrapMode: Text.Wrap
                }
            }
        }
    }
}
