import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// How full the context of the conversation in front is: the percentage, a bar,
// and the figures it comes from (input, cache read, output, the model's
// window). The server tells no limit, so this is an estimate and says so.
Item {
    id: root

    objectName: "contextUsagePanel"

    readonly property var usage: inspector.context
    readonly property bool known: usage.known === true

    function count(value) {
        return Number(value).toLocaleString(Qt.locale(), "f", 0);
    }

    PanelEmpty {
        objectName: "contextUnknown"
        anchors.fill: parent
        visible: !root.known
        icon: "context"
        message: inspector.hasConversation ? qsTr("No answer of this conversation has reported its usage yet.")
                                           : qsTr("Open a conversation to see how full its context is.")
    }

    Flickable {
        id: flick

        anchors.fill: parent
        visible: root.known
        contentWidth: width
        contentHeight: column.implicitHeight + 32
        clip: true
        boundsBehavior: Flickable.StopAtBounds

        ColumnLayout {
            id: column
            x: 16
            y: 16
            width: flick.width - 32
            spacing: 14

            Rectangle {
                Layout.fillWidth: true
                implicitHeight: card.implicitHeight + 28
                radius: Math.min(6, theme.radius)
                color: theme.bg
                border.width: 1
                border.color: theme.border

                ColumnLayout {
                    id: card
                    anchors.fill: parent
                    anchors.margins: 14
                    spacing: 12

                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 10

                        ContextRing {
                            size: 22
                            percent: inspector.contextPercent
                        }
                        Label {
                            Layout.fillWidth: true
                            text: qsTr("Context use")
                            color: theme.fg
                            font.pixelSize: 13
                            font.weight: Font.DemiBold
                        }
                        Label {
                            objectName: "contextPercentLabel"
                            text: qsTr("about %1%").arg(inspector.contextPercent)
                            color: inspector.contextPercent >= 75 ? theme.warning : theme.brand
                            font.family: "monospace"
                            font.pixelSize: 13
                        }
                    }
                    Rectangle {
                        Layout.fillWidth: true
                        implicitHeight: 5
                        radius: 3
                        color: theme.surfaceAlt

                        Rectangle {
                            objectName: "contextBar"
                            width: parent.width * Math.max(0, inspector.contextPercent) / 100
                            height: parent.height
                            radius: 3
                            color: inspector.contextPercent >= 75 ? theme.warning : theme.brand
                        }
                    }

                    GridLayout {
                        Layout.fillWidth: true
                        columns: 2
                        columnSpacing: 12
                        rowSpacing: 6

                        Label { text: qsTr("Input tokens"); color: theme.muted; font.pixelSize: 12; Layout.fillWidth: true }
                        Label { objectName: "contextInput"; text: root.count(root.usage.input); color: theme.fg; font.family: "monospace"; font.pixelSize: 12 }
                        Label { text: qsTr("Read from cache"); color: theme.muted; font.pixelSize: 12; Layout.fillWidth: true }
                        Label { objectName: "contextCache"; text: root.count(root.usage.cacheRead); color: theme.fg; font.family: "monospace"; font.pixelSize: 12 }
                        Label { text: qsTr("Output tokens"); color: theme.muted; font.pixelSize: 12; Layout.fillWidth: true }
                        Label { objectName: "contextOutput"; text: root.count(root.usage.output); color: theme.fg; font.family: "monospace"; font.pixelSize: 12 }
                        Label { text: qsTr("In the window (input + cache)"); color: theme.muted; font.pixelSize: 12; Layout.fillWidth: true }
                        Label { objectName: "contextUsed"; text: root.count(root.usage.used); color: theme.fg; font.family: "monospace"; font.pixelSize: 12 }
                        Label { text: qsTr("Model window"); color: theme.muted; font.pixelSize: 12; Layout.fillWidth: true }
                        Label { objectName: "contextWindow"; text: root.count(root.usage.window); color: theme.fg; font.family: "monospace"; font.pixelSize: 12 }
                        Label { text: qsTr("Model"); color: theme.muted; font.pixelSize: 12; Layout.fillWidth: true }
                        Label {
                            objectName: "contextModel"
                            text: root.usage.model ? root.usage.model : "—"
                            color: theme.fg
                            font.family: "monospace"
                            font.pixelSize: 12
                            elide: Text.ElideRight
                            Layout.maximumWidth: 180
                        }
                    }
                }
            }

            Label {
                objectName: "contextNote"
                Layout.fillWidth: true
                text: qsTr("An estimate: the server does not report the limit, so this uses the last finished answer and a table of model windows.")
                color: theme.muted
                font.pixelSize: 12
                wrapMode: Text.Wrap
            }
        }
    }
}
