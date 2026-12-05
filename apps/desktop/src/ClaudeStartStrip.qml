import QtQuick
import QtQuick.Layouts

// Over the conversation of a Claude Code Session started with Ctrl+O, while its process has
// not said anything yet or could not start: "making the worktree" (Claude Code runs the
// repository's WorktreeCreate hook first and is silent until it is done, which can take
// minutes: this is a wait, not a hang) and what went wrong. State is `chat.activeClaude`.
Rectangle {
    id: root

    readonly property var info: chat.activeClaude
    readonly property bool creating: info.creatingWorktree === true
    readonly property var problem: info.startError !== undefined ? info.startError : ({})
    readonly property bool failed: problem.kind !== undefined
    // The clock of the elapsed time, in whole seconds since the process started.
    property real now: Date.now()
    readonly property int elapsed: creating && info.startedAt > 0 ? Math.max(0, Math.floor((now - info.startedAt) / 1000)) : 0

    function elapsedText(seconds) {
        const minutes = Math.floor(seconds / 60);
        const rest = seconds % 60;
        return minutes > 0 ? qsTr("%1 min %2 s").arg(minutes).arg(rest) : qsTr("%1 s").arg(rest);
    }
    function problemText(kind) {
        switch (kind) {
        case "worktree":
            return qsTr("Claude Code could not make the worktree");
        case "worktreeTimeout":
            return qsTr("Making the worktree took too long, so it was stopped");
        case "missing":
            return qsTr("Claude Code is not installed on this computer");
        default:
            return qsTr("Claude Code stopped before the session started");
        }
    }

    objectName: "claudeStartStrip"
    visible: chat.activeKind === "claude" && (creating || failed)
    implicitHeight: column.implicitHeight + 20
    color: theme.surface

    Timer {
        interval: 1000
        repeat: true
        running: root.visible && root.creating
        onTriggered: root.now = Date.now()
    }

    ColumnLayout {
        id: column
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        anchors.leftMargin: 16
        anchors.rightMargin: 16
        spacing: 4

        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            visible: root.creating

            PulseDot {
                running: root.creating
            }
            Text {
                objectName: "claudeStartText"
                Layout.fillWidth: true
                text: qsTr("Making the git worktree…")
                color: theme.fg
                font.pixelSize: theme.textBody
                font.weight: Font.Medium
                elide: Text.ElideRight
            }
            Text {
                objectName: "claudeStartElapsed"
                text: root.elapsedText(root.elapsed)
                color: theme.muted
                font.pixelSize: theme.textSmall
                font.family: theme.mono
            }
        }
        Text {
            objectName: "claudeStartHint"
            Layout.fillWidth: true
            visible: root.creating
            text: qsTr("Claude Code runs the repository's setup hooks first and says nothing until they finish, which can take a few minutes. You can write your first message meanwhile; it is sent when the session is ready.")
            color: theme.muted
            font.pixelSize: theme.textSmall
            wrapMode: Text.Wrap
        }

        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            visible: root.failed

            Text {
                objectName: "claudeStartError"
                Layout.fillWidth: true
                text: root.problemText(root.problem.kind)
                color: theme.destructive
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }
            DialogButton {
                objectName: "claudeStartRetry"
                label: qsTr("Try again")
                onClicked: chat.retryClaudeStart()
            }
        }
        Text {
            objectName: "claudeStartDetail"
            Layout.fillWidth: true
            visible: root.failed && root.problem.detail !== undefined && root.problem.detail !== ""
            text: root.problem.detail !== undefined ? root.problem.detail : ""
            color: theme.muted
            font.pixelSize: theme.textSmall
            font.family: theme.mono
            wrapMode: Text.Wrap
            maximumLineCount: 6
            elide: Text.ElideRight
        }
    }
    Divider {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        tone: theme.border
    }
}
