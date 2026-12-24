import QtQuick
import QtQuick.Layouts

// Over the conversation of a local chat just started, while its process has
// not said anything yet or could not start: "making the worktree" (Claude Code runs the
// repository's WorktreeCreate hook first and is silent until it is done, which can take
// minutes: this is a wait, not a hang) and what went wrong. State is `chat.activeClaude`.
Rectangle {
    id: root

    Wording {
        id: wording
    }

    readonly property var info: chat.activeClaude
    readonly property bool creating: info.creatingWorktree === true
    // A local model is being loaded into memory: seconds, or minutes for a large one.
    readonly property bool opening: info.opening === true
    readonly property var problem: info.startError !== undefined ? info.startError : ({})
    readonly property bool failed: problem.kind !== undefined
    // Whole seconds since the process started: the clock is the live session's (C++).
    readonly property int elapsed: creating && info.elapsed !== undefined ? info.elapsed : 0

    function elapsedText(seconds) {
        const minutes = Math.floor(seconds / 60);
        const rest = seconds % 60;
        return minutes > 0 ? qsTr("%1 min %2 s").arg(minutes).arg(rest) : qsTr("%1 s").arg(rest);
    }
    function problemText(kind) {
        switch (kind) {
        case "worktree":
            return qsTr("%1 could not make the worktree").arg(wording.programName());
        case "worktreeTimeout":
            return qsTr("Making the worktree took too long, so it was stopped");
        case "missing":
            return qsTr("%1 is not installed on this computer").arg(wording.programName());
        case "auth":
        case "version":
        case "outdated":
        case "permission":
        case "ranUnasked":
            return wording.programError(kind, problem.detail);
        default:
            return qsTr("%1 stopped before the session started").arg(wording.programName());
        }
    }

    objectName: "claudeStartStrip"
    visible: chat.activeKind === "claude" && (creating || opening || failed)
    implicitHeight: column.implicitHeight + 20
    color: theme.surface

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
            text: qsTr("%1 runs the repository's setup hooks first and says nothing until they finish, which can take a few minutes. You can write your first message meanwhile; it is sent when the session is ready.").arg(wording.programName())
            color: theme.muted
            font.pixelSize: theme.textSmall
            wrapMode: Text.Wrap
        }

        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            visible: root.opening

            PulseDot {
                running: root.opening
            }
            Text {
                objectName: "claudeOpeningText"
                Layout.fillWidth: true
                text: qsTr("Opening the model…")
                color: theme.fg
                font.pixelSize: theme.textBody
                font.weight: Font.Medium
                elide: Text.ElideRight
            }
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
            visible: root.failed && root.problem.detail !== undefined && root.problem.detail !== "" && wording.showsDetail(root.problem.kind)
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
