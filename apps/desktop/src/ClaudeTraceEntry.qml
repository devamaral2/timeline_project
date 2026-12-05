import QtQuick
import QtQuick.Layouts

// One entry of the trace of a Claude Code turn (a tool call, a subagent, a
// thought, a sentence said before a call): a line that opens to show its
// sections (the command and its output, the diff of an edit, the subagent's
// report). `entry` is a trace entry of ClaudeConversation (see
// claudeconversation.h); whether it is open lives in the chat (`chat.toggleEntry`),
// because the rows are rebuilt on every line the session writes.
ColumnLayout {
    id: root

    required property var entry
    required property string turnId
    required property bool open

    readonly property bool expandable: entry.sections.length > 0
    readonly property bool isAgent: entry.kind === "agent"
    readonly property string stateText: !isAgent ? ""
                                        : entry.status === "running" ? qsTr("Running")
                                        : entry.status === "done" ? qsTr("Done")
                                        : entry.status === "failed" ? qsTr("Failed") : ""

    Wording {
        id: wording
    }
    // The default font family, for the lines that are not code.
    Text {
        id: plainText
        visible: false
    }

    // The section titles are keys (claudeconversation.h), so the words follow the language.
    function sectionTitle(key) {
        switch (key) {
        case "input": return qsTr("Input");
        case "command": return qsTr("Command");
        case "output": return qsTr("Output");
        case "result": return qsTr("Result");
        case "error": return qsTr("Error");
        case "diff": return qsTr("Changes");
        case "report": return qsTr("Report");
        case "prompt": return qsTr("Prompt");
        case "thought": return qsTr("Thinking");
        default: return qsTr("Message");
        }
    }
    function line() {
        const summary = entry.summary;
        switch (entry.kind) {
        case "agent":
            return qsTr("Subagent") + (entry.label !== "" ? " · " + entry.label : "") + (summary !== "" ? " · " + summary : "");
        case "thought":
            return qsTr("Thinking") + (summary !== "" ? " · " + summary : "");
        case "message":
            return summary;
        case "routing":
            return qsTr("Conversation compacted");
        default:
            return summary !== "" ? entry.label + " · " + summary : entry.label;
        }
    }
    function dotColor() {
        if (entry.status === "failed")
            return theme.destructive;
        if (entry.status === "running")
            return theme.brand;
        return entry.status === "pending" ? theme.input : theme.muted;
    }
    // A diff of thousands of lines would be thousands of items: the first ones.
    function diffLines(text) {
        const all = text.split("\n");
        return all.length > 300 ? all.slice(0, 300).concat(["…"]) : all;
    }

    objectName: "claudeEntry-" + entry.id
    spacing: 4

    Rectangle {
        id: head

        objectName: "claudeEntryHead"
        Layout.fillWidth: true
        implicitHeight: headRow.implicitHeight + 8
        radius: Math.min(4, theme.radius)
        color: root.expandable && headHover.hovered ? theme.surfaceAlt : "transparent"

        Accessible.role: Accessible.Button
        Accessible.name: lineText.text

        RowLayout {
            id: headRow
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            anchors.leftMargin: 4
            anchors.rightMargin: 4
            spacing: 8

            Rectangle {
                id: dot
                Layout.alignment: Qt.AlignTop
                Layout.topMargin: 5
                Layout.preferredWidth: 6
                Layout.preferredHeight: 6
                radius: Math.min(3, theme.radius)
                color: root.dotColor()

                SequentialAnimation on opacity {
                    running: root.entry.status === "running"
                    loops: Animation.Infinite
                    NumberAnimation { to: 0.35; duration: 700 }
                    NumberAnimation { to: 1; duration: 700 }
                }
            }
            Text {
                id: lineText
                objectName: "claudeEntryText"
                Layout.fillWidth: true
                text: root.line()
                color: root.entry.kind === "message" || root.entry.kind === "thought" ? theme.muted : theme.fg
                font.family: root.entry.kind === "tool" ? theme.mono : plainText.font.family
                font.italic: root.entry.kind === "message" || root.entry.kind === "thought"
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
                maximumLineCount: root.open ? 6 : 2
                elide: Text.ElideRight
            }
            Text {
                objectName: "claudeEntryState"
                visible: text !== ""
                text: root.stateText
                color: root.entry.status === "failed" ? theme.destructive : theme.muted
                font.pixelSize: theme.textBody
            }
            Text {
                visible: text !== ""
                text: wording.duration(root.entry.durationMs)
                color: theme.muted
                font.family: theme.mono
                font.pixelSize: theme.textBody
            }
            Text {
                visible: root.expandable
                text: root.open ? "▴" : "▾"
                color: theme.muted
                font.pixelSize: theme.textSmall
            }
        }
        HoverHandler {
            id: headHover
            cursorShape: root.expandable ? Qt.PointingHandCursor : Qt.ArrowCursor
        }
        TapHandler {
            enabled: root.expandable
            onTapped: chat.toggleEntry(root.turnId, root.entry.id)
        }
    }

    Repeater {
        model: root.open ? root.entry.sections : []

        ColumnLayout {
            id: section

            required property var modelData

            objectName: "claudeSection-" + modelData.title
            Layout.fillWidth: true
            Layout.leftMargin: 14
            spacing: 3

            Text {
                text: root.sectionTitle(section.modelData.title)
                color: theme.muted
                font.pixelSize: theme.textSmall
                font.weight: Font.Medium
            }
            // A diff: one tinted line per line of the patch.
            Rectangle {
                visible: section.modelData.diff
                Layout.fillWidth: true
                implicitHeight: diffColumn.implicitHeight + 12
                radius: Math.min(4, theme.radius)
                color: theme.surfaceAlt
                clip: true

                Column {
                    id: diffColumn
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.margins: 6

                    Repeater {
                        model: section.modelData.diff ? root.diffLines(section.modelData.text) : []

                        Rectangle {
                            id: diffLine

                            required property string modelData
                            readonly property string mark: modelData.charAt(0)

                            objectName: "claudeDiffLine"
                            width: diffColumn.width
                            implicitHeight: diffText.implicitHeight
                            height: implicitHeight
                            color: mark === "+" ? Qt.alpha(theme.colors.green, 0.2)
                                   : mark === "-" ? Qt.alpha(theme.destructive, 0.2)
                                   : "transparent"

                            Text {
                                id: diffText
                                width: parent.width
                                text: diffLine.modelData === "" ? " " : diffLine.modelData
                                color: diffLine.mark === "@" ? theme.muted : theme.fg
                                font.family: theme.mono
                                font.pixelSize: theme.textBody
                                wrapMode: Text.WrapAnywhere
                                textFormat: Text.PlainText
                            }
                        }
                    }
                }
            }
            // Anything else: code in a box, prose as it is.
            Rectangle {
                visible: !section.modelData.diff
                Layout.fillWidth: true
                implicitHeight: bodyText.implicitHeight + (section.modelData.code ? 12 : 0)
                radius: Math.min(4, theme.radius)
                color: section.modelData.code ? theme.surfaceAlt : "transparent"

                Text {
                    id: bodyText
                    objectName: "claudeSectionText"
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.margins: section.modelData.code ? 6 : 0
                    text: section.modelData.text
                    color: theme.fg
                    font.family: section.modelData.code ? theme.mono : plainText.font.family
                    font.pixelSize: theme.textBody
                    wrapMode: section.modelData.code ? Text.WrapAnywhere : Text.Wrap
                    textFormat: section.modelData.title === "report" || section.modelData.title === "say" ? Text.MarkdownText : Text.PlainText
                    linkColor: theme.brand
                    onLinkActivated: link => Qt.openUrlExternally(link)
                }
            }
        }
    }
}
