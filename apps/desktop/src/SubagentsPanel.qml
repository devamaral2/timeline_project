import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The subagents of the conversation in front, running and finished: a Hermes
// subagent or a step of the Assistente route, with its model and how long it
// took. A running one breathes.
Item {
    id: root

    objectName: "subagentsPanel"

    function duration(ms) {
        if (ms === undefined || ms < 0)
            return "";
        if (ms < 60000)
            return qsTr("%1 s").arg((ms / 1000).toFixed(1));
        return qsTr("%1 min %2 s").arg(Math.floor(ms / 60000)).arg(Math.round((ms % 60000) / 1000));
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
            spacing: 8

            RowLayout {
                Layout.fillWidth: true
                Label {
                    Layout.fillWidth: true
                    text: qsTr("Running and finished subagents")
                    color: theme.muted
                    font.pixelSize: 12
                    elide: Text.ElideRight
                }
                Label {
                    objectName: "subagentsTotal"
                    text: qsTr("%n total", "", inspector.subagentsCount)
                    color: theme.muted
                    font.family: "monospace"
                    font.pixelSize: 12
                }
            }
            Divider {
                Layout.fillWidth: true
            }
            Label {
                objectName: "subagentsEmpty"
                Layout.fillWidth: true
                visible: inspector.subagentsCount === 0
                text: inspector.hasConversation ? qsTr("No subagent was started in this conversation.")
                                                : qsTr("Open a conversation to see its subagents.")
                color: theme.muted
                font.pixelSize: 13
                wrapMode: Text.Wrap
            }

            Repeater {
                model: inspector.subagents

                delegate: Rectangle {
                    id: row

                    required property var modelData
                    readonly property bool failed: modelData.status === "failed"

                    objectName: "subagentRow-" + modelData.id
                    Layout.fillWidth: true
                    implicitHeight: body.implicitHeight + 20
                    radius: Math.min(6, theme.radius)
                    color: theme.bg
                    border.width: 1
                    border.color: theme.border

                    RowLayout {
                        id: body
                        anchors.fill: parent
                        anchors.margins: 10
                        spacing: 10

                        Item {
                            Layout.preferredWidth: 8
                            Layout.preferredHeight: 8
                            Layout.alignment: Qt.AlignTop
                            Layout.topMargin: 4

                            PulseDot {
                                objectName: "subagentPulse-" + row.modelData.id
                                width: 8
                                height: 8
                                visible: row.modelData.running
                                running: visible
                            }
                            Rectangle {
                                width: 8
                                height: 8
                                radius: 4
                                visible: !row.modelData.running
                                color: row.failed ? theme.destructive : theme.input
                            }
                        }
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 2

                            Label {
                                Layout.fillWidth: true
                                text: row.modelData.name
                                color: theme.fg
                                font.pixelSize: 13
                                font.weight: Font.Medium
                                wrapMode: Text.Wrap
                                maximumLineCount: 2
                                elide: Text.ElideRight
                            }
                            Label {
                                Layout.fillWidth: true
                                visible: text !== ""
                                text: row.modelData.role
                                color: theme.muted
                                font.pixelSize: 12
                                elide: Text.ElideRight
                            }
                        }
                        ColumnLayout {
                            Layout.alignment: Qt.AlignTop
                            spacing: 2

                            Label {
                                Layout.alignment: Qt.AlignRight
                                visible: text !== ""
                                text: row.modelData.running ? qsTr("running") : root.duration(row.modelData.durationMs)
                                color: row.modelData.running ? theme.brand : theme.muted
                                font.family: "monospace"
                                font.pixelSize: 12
                            }
                            Label {
                                Layout.alignment: Qt.AlignRight
                                Layout.maximumWidth: 120
                                visible: text !== ""
                                text: row.modelData.model
                                color: theme.muted
                                font.family: "monospace"
                                font.pixelSize: 11
                                elide: Text.ElideRight
                            }
                        }
                    }
                }
            }
        }
    }
}
