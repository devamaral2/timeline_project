import QtQuick
import QtQuick.Layouts

// One turn: what the user sent, then the answer with its collapsible trace,
// the references it points at and who answered. `turn` is a row of
// `chat.turnsModel` (Chat::turnVariant).
Item {
    id: root

    required property var turn

    readonly property real contentWidth: ListView.view ? Math.min(ListView.view.width - 48, 740) : 600
    readonly property bool failed: turn.status === "failed" || turn.status === "interrupted" || turn.status === "cancelled"
    readonly property var entries: turn.trace.entries
    readonly property bool hasTrace: turn.traceCount > 0
    readonly property bool hasAnswer: turn.message !== ""
    // A Claude Code Session's turn (ticket 271): its trace entries open to show
    // the result, the diff or the report.
    readonly property bool claude: turn.route === "claude"
    // Ticket 272: what went wrong in this turn, from the live process of the tab.
    readonly property var claudeError: claude && chat.activeClaude.error !== undefined ? chat.activeClaude.error : ({})
    readonly property bool errorHere: claude && claudeError.turnId !== undefined && claudeError.turnId === turn.id
    readonly property var usage: claude && turn.usage !== undefined ? turn.usage : ({})
    // Ticket 274: what Claude asks in this turn (permissions, questions, the plan), answered or not.
    readonly property var cards: claude && turn.cards !== undefined ? turn.cards : []
    readonly property bool hasUsage: usage.costUsd !== undefined && !turn.open

    Wording {
        id: wording
    }

    function toolName(tool) {
        switch (tool) {
        case "terminal": return qsTr("Terminal");
        case "files": return qsTr("Files");
        case "worktree": return qsTr("Worktree / deploy");
        case "browser": return qsTr("Browser");
        default: return qsTr("Artifacts");
        }
    }
    function errorSentence(kind) {
        switch (kind) {
        case "auth": return qsTr("Claude Code is not signed in. Run `claude auth login` in a terminal, then try again.");
        case "usage": return qsTr("The usage limit of your Claude plan was reached. Try again when it resets.");
        case "server": return qsTr("The Claude servers are overloaded or failing. Try again in a moment.");
        case "network": return qsTr("Could not reach the Claude servers. Check the connection and try again.");
        case "model": return qsTr("The model chosen for this session is not available.");
        case "request": return qsTr("Claude Code refused the request.");
        case "notFound": return qsTr("Claude Code does not have this session any more.");
        case "missing": return qsTr("Claude Code is not installed on this computer. Install it, then run `claude auth login` in a terminal.");
        case "process": return qsTr("The Claude Code process ended before the turn did.");
        default: return qsTr("Claude Code reported an error.");
        }
    }
    function tokens(count) {
        return count >= 1000 ? (count / 1000).toFixed(1) + "k" : String(count);
    }
    function statusColor(status) {
        if (status === "failed")
            return theme.destructive;
        if (status === "running" || status === "pending")
            return theme.brand;
        return theme.muted;
    }

    objectName: "turnView"
    // The row spans the list; the turn sits centred in it, at most 740 wide.
    width: ListView.view ? ListView.view.width : contentWidth
    implicitHeight: column.implicitHeight

    // The rows of a turn change height as text arrives. Where the Qt before 6.5 would lose such a change
    // (a layout inside a layout, made by a view or a Repeater), the outer one is a positioner and
    // each inner layout stands on its own.
    Column {
        id: column

        x: (root.width - width) / 2
        width: root.contentWidth
        spacing: 14

        // The user's message, to the right.
        RowLayout {
            objectName: "turnUser"
            width: column.width
            visible: root.turn.userText !== "" || root.turn.userChips.length > 0

            Item {
                Layout.fillWidth: true
            }
            Rectangle {
                Layout.maximumWidth: root.contentWidth * 0.85
                Layout.preferredWidth: Math.min(Math.max(measure.implicitWidth, chipRow.implicitWidth) + 38, root.contentWidth * 0.85)
                implicitHeight: bubble.implicitHeight + 24
                radius: theme.corners[10]
                color: theme.surface
                border.width: 1
                border.color: theme.border

                // The natural width of the text, to size the bubble.
                Text {
                    id: measure
                    visible: false
                    text: root.turn.userText
                    font.pixelSize: theme.textTitle
                }

                ColumnLayout {
                    id: bubble
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.margins: 16
                    anchors.topMargin: 12
                    spacing: 8

                    Flow {
                        id: chipRow
                        Layout.fillWidth: true
                        visible: root.turn.userChips.length > 0
                        spacing: 6

                        Repeater {
                            model: root.turn.userChips

                            Rectangle {
                                required property var modelData

                                implicitWidth: chipLabel.implicitWidth + 16
                                implicitHeight: 22
                                radius: theme.corners[4]
                                color: theme.surfaceAlt
                                border.width: 1
                                border.color: theme.border

                                Text {
                                    id: chipLabel
                                    anchors.centerIn: parent
                                    text: "@" + parent.modelData.name
                                    color: theme.fg
                                    font.family: theme.mono
                                    font.pixelSize: theme.textBody
                                }
                            }
                        }
                    }
                    Text {
                        Layout.fillWidth: true
                        visible: text !== ""
                        text: root.turn.userText
                        color: theme.fg
                        font.pixelSize: theme.textTitle
                        wrapMode: Text.Wrap
                        textFormat: Text.PlainText
                    }
                }
            }
        }

        // The answer.
        ColumnLayout {
            id: article

            objectName: "turnAnswer"
            width: column.width
            spacing: 10
            visible: root.hasTrace || root.hasAnswer || root.turn.open || root.failed || root.cards.length > 0

            // The person's agent that answered; the conversation itself has no name of its own.
            Text {
                objectName: "turnAgent"
                Layout.fillWidth: true
                visible: text !== ""
                text: root.turn.agentName
                color: theme.fg
                font.pixelSize: theme.textLabel
                font.weight: Font.DemiBold
                textFormat: Text.PlainText
                elide: Text.ElideRight
            }

            Rectangle {
                id: traceButton

                objectName: "turnTraceToggle"
                visible: root.hasTrace
                implicitWidth: traceRow.implicitWidth + 20
                implicitHeight: 26
                radius: theme.corners[4]
                color: traceHover.hovered ? theme.surfaceAlt : theme.surface
                border.width: 1
                border.color: theme.border

                Accessible.role: Accessible.Button
                Accessible.name: traceLabel.text

                RowLayout {
                    id: traceRow
                    anchors.centerIn: parent
                    spacing: 8

                    StatusDot {
                        tone: theme.brand
                    }
                    Text {
                        id: traceLabel
                        text: qsTr("Trace · %n steps", "", root.turn.traceCount)
                        color: theme.muted
                        font.pixelSize: theme.textBody
                    }
                    Text {
                        visible: wording.duration(root.turn.durationMs) !== ""
                        text: wording.duration(root.turn.durationMs)
                        color: theme.muted
                        font.family: theme.mono
                        font.pixelSize: theme.textBody
                    }
                    Text {
                        text: root.turn.traceOpen ? "▴" : "▾"
                        color: theme.muted
                        font.pixelSize: theme.textSmall
                    }
                }
                HoverHandler {
                    id: traceHover
                    cursorShape: Qt.PointingHandCursor
                }
                TapHandler {
                    onTapped: chat.toggleTrace(root.turn.id)
                }
            }

            Rectangle {
                objectName: "turnTrace"
                Layout.fillWidth: true
                visible: root.hasTrace && root.turn.traceOpen
                implicitHeight: traceColumn.implicitHeight + 20
                radius: theme.corners[6]
                color: theme.surface
                border.width: 1
                border.color: theme.hairline

                ColumnLayout {
                    id: traceColumn
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.margins: 10
                    spacing: 6

                    Repeater {
                        model: root.claude ? root.entries : []

                        Item {
                            required property var modelData

                            Layout.fillWidth: true
                            implicitHeight: claudeEntry.implicitHeight

                            ClaudeTraceEntry {
                                id: claudeEntry
                                width: parent.width
                                entry: parent.modelData
                                turnId: root.turn.id
                                open: root.turn.openEntries.indexOf(parent.modelData.id) >= 0
                            }
                        }
                    }

                    // The trace's own entries; the Assistente route shows its steps.
                    Repeater {
                        model: root.claude ? [] : root.entries.length > 0 ? root.entries : root.turn.steps

                        Item {
                            id: traceLine

                            required property var modelData

                            objectName: "traceLine"
                            Layout.fillWidth: true
                            implicitHeight: lineRow.implicitHeight

                            RowLayout {
                                id: lineRow
                                width: parent.width
                                spacing: 8

                                StatusDot {
                                    Layout.alignment: Qt.AlignTop
                                    Layout.topMargin: 5
                                    tone: root.statusColor(traceLine.modelData.status)
                                }
                                Text {
                                    Layout.fillWidth: true
                                    text: {
                                        const entry = traceLine.modelData;
                                        return entry.summary ? entry.label + " · " + entry.summary : entry.label;
                                    }
                                    color: theme.muted
                                    font.family: theme.mono
                                    font.pixelSize: theme.textBody
                                    wrapMode: Text.Wrap
                                    maximumLineCount: 3
                                    elide: Text.ElideRight
                                }
                                Text {
                                    visible: text !== ""
                                    text: wording.duration(traceLine.modelData.durationMs)
                                    color: theme.muted
                                    font.family: theme.mono
                                    font.pixelSize: theme.textBody
                                }
                            }
                        }
                    }
                }
            }

            // Permission, question and plan cards of a Claude Code turn: outside the trace, so a folded trace never hides one.
            Repeater {
                model: root.cards

                ClaudeCard {
                    required property var modelData

                    Layout.fillWidth: true
                    card: modelData
                }
            }

            // Still working: the server's one-line progress.
            RowLayout {
                objectName: "turnWorking"
                visible: root.turn.open && !root.hasAnswer
                spacing: 8

                Rectangle {
                    id: workingDot
                    Layout.preferredWidth: 8
                    Layout.preferredHeight: 8
                    radius: theme.corners[4]
                    color: theme.brand

                    SequentialAnimation on opacity {
                        running: workingDot.visible
                        loops: Animation.Infinite
                        NumberAnimation { to: 0.3; duration: 600 }
                        NumberAnimation { to: 1; duration: 600 }
                    }
                }
                Text {
                    text: root.cards.some(card => card.state === "pending") ? qsTr("Waiting for your answer…")
                          : root.turn.progress !== "" ? root.turn.progress : qsTr("Working…")
                    color: theme.muted
                    font.pixelSize: theme.textLabel
                }
            }

            Text {
                objectName: "turnMessage"
                Layout.fillWidth: true
                visible: root.hasAnswer
                // A screen the agent drew (ADR 0073) has no drawing here: a line in its place says where to see it.
                // Any other fence is matched first and kept as it is: an OpenUI example inside a code block is code (`splitAnswer`).
                text: root.turn.message.replace(/^ {0,3}(`{3,}|~{3,})(?![`~])(?![ \t]*openui(?:-lang)?[ \t]*$)[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))|^ {0,3}```[ \t]*openui(?:-lang)?[ \t]*\n[\s\S]*?(?:^ {0,3}```[ \t]*$|(?![\s\S]))/gim,
                                                (block, code) => code ? block : "*" + qsTr("This part of the answer is a screen: open it on the web or on Android.") + "*")
                color: theme.fg
                font.pixelSize: theme.textLead
                wrapMode: Text.Wrap
                // The server's reason for a prompt injection stop ends with the address the content came from:
                // plain text, so that address never becomes a link to click.
                textFormat: root.turn.errorCode === "prompt_injection" ? Text.PlainText : Text.MarkdownText
                linkColor: theme.brandText
                onLinkActivated: link => links.open(link)
            }

            Text {
                objectName: "turnFailure"
                visible: root.failed
                text: root.turn.status === "cancelled" ? qsTr("Cancelled")
                      : root.turn.status === "interrupted" ? qsTr("Interrupted") : qsTr("Failed")
                color: theme.destructive
                font.pixelSize: theme.textLabel
            }

            // The live process failed this turn: what happened, the CLI's own words, and a way to try again.
            ColumnLayout {
                objectName: "turnClaudeError"
                Layout.fillWidth: true
                visible: root.errorHere
                spacing: 6

                Text {
                    objectName: "turnClaudeErrorText"
                    Layout.fillWidth: true
                    text: root.errorSentence(root.claudeError.kind)
                    color: theme.destructive
                    font.pixelSize: theme.textBody
                    wrapMode: Text.Wrap
                }
                Text {
                    objectName: "turnClaudeErrorDetail"
                    Layout.fillWidth: true
                    visible: root.claudeError.detail !== undefined && root.claudeError.detail !== "" && root.claudeError.detail !== root.turn.message
                    text: root.claudeError.detail !== undefined ? root.claudeError.detail : ""
                    color: theme.muted
                    font.family: theme.mono
                    font.pixelSize: theme.textSmall
                    wrapMode: Text.Wrap
                    maximumLineCount: 4
                    elide: Text.ElideRight
                }
                Rectangle {
                    objectName: "turnRetry"
                    visible: root.claudeError.retryable === true && chat.activeClaude.readOnly !== true
                    implicitWidth: retryLabel.implicitWidth + 24
                    implicitHeight: 26
                    radius: theme.corners[4]
                    color: retryHover.hovered ? theme.hover : "transparent"
                    border.width: 1
                    border.color: theme.border

                    Accessible.role: Accessible.Button
                    Accessible.name: retryLabel.text

                    Text {
                        id: retryLabel
                        anchors.centerIn: parent
                        text: qsTr("Try again")
                        color: theme.fg
                        font.pixelSize: theme.textBody
                        font.weight: Font.Medium
                    }
                    HoverHandler {
                        id: retryHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: chat.retryClaude()
                    }
                }
            }

            // What the turn cost, as the process reported it.
            Text {
                objectName: "turnUsage"
                visible: root.hasUsage && (root.usage.costUsd > 0 || root.usage.outputTokens > 0)
                text: qsTr("%1 in · %2 out · $%3")
                          .arg(root.tokens((root.usage.inputTokens || 0) + (root.usage.cacheReadTokens || 0) + (root.usage.cacheCreationTokens || 0)))
                          .arg(root.tokens(root.usage.outputTokens || 0))
                          .arg((root.usage.costUsd || 0).toFixed(4))
                color: theme.muted
                font.family: theme.mono
                font.pixelSize: theme.textSmall
            }

            // What the turn points at: its artifacts and the panels that show more.
            Flow {
                objectName: "turnRefs"
                Layout.fillWidth: true
                visible: root.turn.refs.length > 0
                spacing: 6

                Repeater {
                    model: root.turn.refs

                    Rectangle {
                        id: refButton

                        required property var modelData
                        readonly property bool isArtifact: modelData.kind === "artifact"

                        objectName: "turnRef_" + (isArtifact ? modelData.id : modelData.tool)
                        implicitWidth: refRow.implicitWidth + 20
                        implicitHeight: 26
                        radius: theme.corners[4]
                        color: refHover.hovered ? theme.surfaceAlt : theme.surface
                        border.width: 1
                        border.color: theme.border

                        Accessible.role: Accessible.Button
                        Accessible.name: refText.text

                        RowLayout {
                            id: refRow
                            anchors.centerIn: parent
                            spacing: 6

                            Icon {
                                name: refButton.isArtifact ? "artifacts" : refButton.modelData.tool
                                size: 13
                                color: theme.fg
                            }
                            Text {
                                id: refText
                                text: refButton.isArtifact ? refButton.modelData.name : root.toolName(refButton.modelData.tool)
                                color: theme.fg
                                font.pixelSize: theme.textBody
                            }
                        }
                        HoverHandler {
                            id: refHover
                            cursorShape: Qt.PointingHandCursor
                        }
                        TapHandler {
                            onTapped: refButton.isArtifact ? workspace.openArtifact(refButton.modelData.id)
                                                           : workspace.openTool(refButton.modelData.tool)
                        }
                    }
                }
            }

            // Who answered: the route, the model and how long it took.
            Text {
                objectName: "turnAuthor"
                visible: root.hasAnswer && text !== ""
                text: {
                    const parts = [wording.routeName(root.turn.route)];
                    if (root.turn.answeredBy.model !== "")
                        parts.push(root.turn.answeredBy.model);
                    const took = wording.duration(root.turn.durationMs);
                    if (took !== "")
                        parts.push(took);
                    return parts.join(" · ");
                }
                color: theme.muted
                font.pixelSize: theme.textBody
            }
        }
    }
}
