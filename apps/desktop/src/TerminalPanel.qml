import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// A console in the worktree's folder. Each line typed runs as `bash -lc`, its
// output arrives as it is written (errors tinted), and its exit code ends it.
// Ctrl+C or Stop ends a running command; closing the panel does too. Up and
// Down walk the commands typed before. The field counts as typing, so the
// single-key shortcuts stand aside while it has focus.
Item {
    id: root

    objectName: "terminalPanel"

    function lineColor(kind, code) {
        switch (kind) {
        case "cmd":
            return theme.brand;
        case "err":
            return theme.destructive;
        case "exit":
            return code === 0 ? theme.brand : theme.destructive;
        case "error":
            return theme.destructive;
        case "stopped":
            return theme.warning;
        }
        return theme.fg;
    }
    function display(kind, text, code) {
        switch (kind) {
        case "cmd":
            return "$ " + text;
        case "in":
            return "> " + text;
        case "exit":
            return qsTr("exit %1").arg(code);
        case "stopped":
            return qsTr("stopped");
        }
        return text;
    }

    Component.onCompleted: input.forceActiveFocus()

    WorktreeEmpty {
        objectName: "terminalUnavailable"
        anchors.fill: parent
        icon: "terminal"
        visible: !worktree.available && !worktree.loading
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 12
        visible: worktree.available
        spacing: 8

        RowLayout {
            Layout.fillWidth: true
            spacing: 8

            Label {
                objectName: "terminalCwd"
                Layout.fillWidth: true
                text: "bash · " + terminal.cwd
                color: theme.muted
                font.family: theme.mono
                font.pixelSize: theme.textBody
                elide: Text.ElideMiddle
            }
            Label {
                objectName: "terminalStatus"
                visible: terminal.running
                text: terminal.stopping ? qsTr("Stopping…") : qsTr("Running…")
                color: theme.warning
                font.pixelSize: theme.textBody
            }
            PanelButton {
                objectName: "terminalStop"
                visible: terminal.running
                enabled: !terminal.stopping
                text: qsTr("Stop")
                onClicked: terminal.stop()
            }
            PanelButton {
                objectName: "terminalClear"
                text: qsTr("Clear")
                onClicked: terminal.clear()
            }
        }

        Rectangle {
            Layout.fillWidth: true
            Layout.fillHeight: true
            radius: Math.min(6, theme.radius)
            color: theme.bg
            border.width: 1
            border.color: theme.border
            clip: true

            ListView {
                id: output

                objectName: "terminalOutput"
                anchors.fill: parent
                anchors.margins: 8
                clip: true
                model: terminal
                boundsBehavior: Flickable.StopAtBounds
                // Stays at the end while the user has not scrolled up.
                property bool following: true
                onMovementEnded: following = atYEnd
                onCountChanged: if (following) Qt.callLater(positionViewAtEnd)
                ScrollBar.vertical: ScrollBar {
                }

                Connections {
                    target: terminal
                    function onDataChanged() {
                        if (output.following)
                            Qt.callLater(output.positionViewAtEnd);
                    }
                }

                delegate: Label {
                    id: line

                    required property string lineText
                    required property string kind
                    required property int code

                    width: output.width - (output.ScrollBar.vertical.visible ? 10 : 0)
                    objectName: "terminalLine:" + kind
                    // Exit codes and "stopped" are worded here, so a language switch applies.
                    text: root.display(kind, lineText, code)
                    textFormat: Text.PlainText
                    color: root.lineColor(kind, code)
                    font.family: theme.mono
                    font.pixelSize: theme.textBody
                    font.weight: kind === "cmd" ? Font.Medium : Font.Normal
                    font.italic: kind === "in"
                    wrapMode: Text.WrapAtWordBoundaryOrAnywhere
                }
            }

            Label {
                objectName: "terminalHint"
                anchors.centerIn: parent
                width: parent.width - 32
                horizontalAlignment: Text.AlignHCenter
                wrapMode: Text.Wrap
                visible: output.count === 0
                text: qsTr("Type a command and press Enter. Ctrl+C stops it.")
                color: theme.muted
                font.pixelSize: theme.textBody
            }

            TapHandler {
                onTapped: input.forceActiveFocus()
            }
        }

        RowLayout {
            Layout.fillWidth: true
            spacing: 6

            Label {
                text: terminal.running ? ">" : "$"
                color: theme.brand
                font.family: theme.mono
                font.pixelSize: theme.textLabel
            }
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: 30
                radius: Math.min(4, theme.radius)
                color: "transparent"
                border.width: 1
                border.color: input.activeFocus ? theme.brand : theme.input

                Text {
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.leftMargin: 10
                    anchors.rightMargin: 10
                    anchors.verticalCenter: parent.verticalCenter
                    visible: input.text === "" && input.preeditText === ""
                    text: terminal.running ? qsTr("Send a line to the command") : qsTr("git status, pnpm test, ls…")
                    color: theme.muted
                    font.family: theme.mono
                    font.pixelSize: theme.textBody
                    elide: Text.ElideRight
                }
                TextInput {
                    id: input

                    objectName: "terminalInput"
                    anchors.fill: parent
                    anchors.leftMargin: 10
                    anchors.rightMargin: 10
                    verticalAlignment: TextInput.AlignVCenter
                    color: theme.fg
                    selectionColor: theme.brandSoft
                    selectedTextColor: theme.fg
                    font.family: theme.mono
                    font.pixelSize: theme.textBody
                    clip: true
                    focus: true
                    onAccepted: {
                        if (terminal.submit(text))
                            text = "";
                    }
                    // Ctrl+C is the shell's: it ends a running command (or drops
                    // the line); with text selected it stays a copy.
                    Keys.onPressed: event => {
                        if (event.key === Qt.Key_C && (event.modifiers & Qt.ControlModifier) && selectedText === "") {
                            if (terminal.running)
                                terminal.stop();
                            else
                                text = "";
                            event.accepted = true;
                        }
                    }
                    Keys.onUpPressed: {
                        text = terminal.historyUp(text);
                        cursorPosition = text.length;
                    }
                    Keys.onDownPressed: {
                        text = terminal.historyDown();
                        cursorPosition = text.length;
                    }
                }
            }
        }
    }
}
