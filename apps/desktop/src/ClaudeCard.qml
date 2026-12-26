import QtQuick
import QtQuick.Layouts

// What Claude Code asks of the user in the middle of a turn (ticket 274): permission to use
// a tool (with what it will do), a multiple choice question as buttons, or the plan of plan
// mode to approve. `card` is one of `turn.cards` (ClaudeAsks): while it is pending it has the
// buttons, once answered it stays in the turn with what was answered.
Rectangle {
    id: root

    required property var card

    Wording {
        id: wording
    }

    readonly property bool pending: card.state === "pending"
    readonly property bool permission: card.kind === "permission"
    readonly property bool question: card.kind === "question"
    readonly property bool plan: card.kind === "plan"
    readonly property string stateText: {
        switch (card.state) {
        case "allowed": return plan ? qsTr("Plan approved") : qsTr("Allowed once");
        case "allowedAlways": return qsTr("Allowed for this session");
        case "denied": return plan ? qsTr("Still planning") : qsTr("Denied");
        case "answered": return qsTr("Answered");
        case "cancelled": return qsTr("Withdrawn");
        default: return "";
        }
    }

    objectName: "claudeCard_" + card.id
    implicitHeight: body.implicitHeight + 24
    radius: theme.corners[8]
    color: theme.surface
    border.width: 1
    border.color: pending ? theme.brand : theme.hairline

    // The default font family, for the lines that are not code.
    Text {
        id: plainText
        visible: false
    }

    ColumnLayout {
        id: body

        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.margins: 12
        spacing: 8

        RowLayout {
            Layout.fillWidth: true
            spacing: 8

            StatusDot {
                tone: root.pending ? theme.brand : theme.muted
            }
            Text {
                objectName: "claudeCardTitle"
                Layout.fillWidth: true
                text: root.question ? qsTr("%1 asks you").arg(wording.shortName())
                      : root.plan ? qsTr("%1 has a plan").arg(wording.shortName())
                      : qsTr("%1 wants to use %2").arg(wording.shortName()).arg(root.card.tool)
                color: theme.fg
                font.pixelSize: theme.textLabel
                font.weight: Font.Medium
                elide: Text.ElideRight
            }
            Text {
                objectName: "claudeCardState"
                visible: text !== ""
                text: root.stateText
                color: root.card.state === "denied" ? theme.destructive : theme.muted
                font.pixelSize: theme.textBody
            }
        }

        // A tool call: what it says (the CLI's own words) and what it will do.
        Text {
            objectName: "claudeCardDescription"
            Layout.fillWidth: true
            visible: root.permission && text !== "" && !root.card.entry.summary.endsWith(text)
            text: root.card.description
            color: theme.muted
            font.pixelSize: theme.textBody
            wrapMode: Text.Wrap
        }
        Text {
            objectName: "claudeCardReason"
            Layout.fillWidth: true
            visible: root.permission && text !== ""
            text: root.card.reason
            color: theme.muted
            font.pixelSize: theme.textBody
            wrapMode: Text.Wrap
        }
        Flickable {
            id: toolFlick

            objectName: "claudeCardTool"
            Layout.fillWidth: true
            visible: root.permission
            implicitHeight: Math.min(toolEntry.implicitHeight, Math.round(240 * theme.textScale))
            contentWidth: width
            contentHeight: toolEntry.implicitHeight
            clip: true
            boundsBehavior: Flickable.StopAtBounds

            ClaudeTraceEntry {
                id: toolEntry
                width: toolFlick.width
                entry: root.permission ? root.card.entry : ({"id": "", "kind": "tool", "label": "", "summary": "", "status": "pending", "sections": [], "durationMs": -1})
                turnId: root.card.turnId
                open: true
            }
        }

        // The plan, as the model wrote it.
        Flickable {
            id: planFlick

            objectName: "claudeCardPlan"
            Layout.fillWidth: true
            visible: root.plan
            implicitHeight: Math.min(planText.implicitHeight, Math.round(300 * theme.textScale))
            contentWidth: width
            contentHeight: planText.implicitHeight
            clip: true
            boundsBehavior: Flickable.StopAtBounds

            Text {
                id: planText
                width: planFlick.width
                text: root.card.plan
                color: theme.fg
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
                textFormat: Text.MarkdownText
                linkColor: theme.brandText
                onLinkActivated: link => links.open(link)
            }
        }

        // The questions: each option is a button; a multiple choice question keeps its picks until sent.
        Repeater {
            model: root.question ? root.card.questions : []

            // A positioner, not a ColumnLayout: before Qt 6.5 a layout made by a Repeater does not
            // notice that the Flow in it grew, and the options would sit under the field below.
            Column {
                id: questionBlock

                required property var modelData
                required property int index

                Layout.fillWidth: true
                spacing: 6

                RowLayout {
                    width: questionBlock.width
                    spacing: 8

                    Rectangle {
                        visible: questionBlock.modelData.header !== ""
                        implicitWidth: headerLabel.implicitWidth + 14
                        implicitHeight: 20
                        radius: theme.corners[4]
                        color: theme.surfaceAlt

                        Text {
                            id: headerLabel
                            anchors.centerIn: parent
                            text: questionBlock.modelData.header
                            color: theme.muted
                            font.pixelSize: theme.textSmall
                            font.weight: Font.Medium
                        }
                    }
                    Text {
                        objectName: "claudeCardQuestion"
                        Layout.fillWidth: true
                        text: questionBlock.modelData.question
                        color: theme.fg
                        font.pixelSize: theme.textLabel
                        wrapMode: Text.Wrap
                    }
                }
                Text {
                    visible: questionBlock.modelData.multiSelect && root.pending
                    text: qsTr("Pick one or more")
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                }
                Flow {
                    width: questionBlock.width
                    spacing: 6

                    Repeater {
                        model: questionBlock.modelData.options

                        Rectangle {
                            id: option

                            required property var modelData
                            readonly property bool picked: questionBlock.modelData.selected.indexOf(modelData.label) >= 0

                            objectName: "claudeCardOption_" + root.card.id + "_" + questionBlock.index + "_" + modelData.label
                            implicitWidth: Math.min(optionColumn.implicitWidth + 24, body.width)
                            implicitHeight: optionColumn.implicitHeight + 14
                            radius: theme.corners[4]
                            color: picked ? theme.brandSoft : optionHover.hovered && root.pending ? theme.hover : "transparent"
                            border.width: 1
                            border.color: picked ? theme.brand : theme.border

                            function choose() {
                                if (root.pending)
                                    chat.chooseClaudeOption(root.card.id, questionBlock.index, modelData.label);
                            }

                            activeFocusOnTab: root.pending
                            Keys.onReturnPressed: choose()
                            Keys.onEnterPressed: choose()
                            Keys.onSpacePressed: choose()

                            Accessible.role: Accessible.Button
                            Accessible.name: modelData.label

                            ColumnLayout {
                                id: optionColumn
                                anchors.centerIn: parent
                                width: parent.width - 24
                                spacing: 1

                                Text {
                                    Layout.fillWidth: true
                                    text: option.modelData.label
                                    color: theme.fg
                                    font.pixelSize: theme.textBody
                                    font.weight: Font.Medium
                                    wrapMode: Text.Wrap
                                }
                                Text {
                                    Layout.fillWidth: true
                                    visible: text !== ""
                                    text: option.modelData.description
                                    color: theme.muted
                                    font.pixelSize: theme.textSmall
                                    wrapMode: Text.Wrap
                                }
                            }
                            HoverHandler {
                                id: optionHover
                                cursorShape: root.pending ? Qt.PointingHandCursor : Qt.ArrowCursor
                            }
                            TapHandler {
                                enabled: root.pending
                                onTapped: option.choose()
                            }
                            FocusRing {
                                control: option
                                cornerRadius: option.radius
                            }
                        }
                    }
                }

                // The user's own words ("Other"): written in the field and used, or taken back.
                RowLayout {
                    width: questionBlock.width
                    visible: root.pending && questionBlock.modelData.allowsOther
                    spacing: 6

                    Field {
                        id: otherField
                        objectName: "claudeCardOtherField_" + root.card.id + "_" + questionBlock.index
                        Layout.fillWidth: true
                        placeholder: qsTr("Or write your own answer")
                        onAccepted: otherUse.clicked()
                    }
                    DialogButton {
                        id: otherUse
                        objectName: "claudeCardOtherUse_" + root.card.id + "_" + questionBlock.index
                        label: qsTr("Use this answer")
                        enabled: otherField.text.trim() !== ""
                        onClicked: {
                            chat.setClaudeOther(root.card.id, questionBlock.index, otherField.text);
                            otherField.text = "";
                        }
                    }
                }
                Rectangle {
                    id: otherPicked
                    objectName: "claudeCardOtherPicked_" + root.card.id + "_" + questionBlock.index
                    visible: root.pending && questionBlock.modelData.other !== ""
                    implicitWidth: Math.min(pickedLabel.implicitWidth + 24, body.width)
                    implicitHeight: pickedLabel.implicitHeight + 14
                    radius: theme.corners[4]
                    color: theme.brandSoft
                    border.width: 1
                    border.color: theme.brand

                    activeFocusOnTab: root.pending
                    Keys.onReturnPressed: if (root.pending) chat.setClaudeOther(root.card.id, questionBlock.index, "")
                    Keys.onEnterPressed: if (root.pending) chat.setClaudeOther(root.card.id, questionBlock.index, "")
                    Keys.onSpacePressed: if (root.pending) chat.setClaudeOther(root.card.id, questionBlock.index, "")

                    Accessible.role: Accessible.Button
                    Accessible.name: pickedLabel.text

                    Text {
                        id: pickedLabel
                        anchors.centerIn: parent
                        width: parent.width - 24
                        text: questionBlock.modelData.other
                        color: theme.fg
                        font.pixelSize: theme.textBody
                        font.weight: Font.Medium
                        wrapMode: Text.Wrap
                    }
                    HoverHandler {
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: chat.setClaudeOther(root.card.id, questionBlock.index, "")
                    }
                    FocusRing {
                        control: otherPicked
                        cornerRadius: otherPicked.radius
                    }
                }
            }
        }
        // What was answered, when it is over.
        Text {
            objectName: "claudeCardAnswers"
            Layout.fillWidth: true
            visible: root.question && root.card.state === "answered"
            text: {
                const lines = [];
                for (const key in root.card.answers)
                    lines.push(key + " · " + root.card.answers[key]);
                return lines.join("\n");
            }
            color: theme.muted
            font.pixelSize: theme.textBody
            wrapMode: Text.Wrap
        }

        // The answers.
        Flow {
            Layout.fillWidth: true
            visible: root.pending
            spacing: 6

            DialogButton {
                objectName: "claudeCardAllow_" + root.card.id
                visible: root.permission
                label: qsTr("Allow once")
                primary: true
                onClicked: chat.answerClaudeAsk(root.card.id, "once")
            }
            DialogButton {
                objectName: "claudeCardAlways_" + root.card.id
                visible: root.permission && root.card.canAlways
                label: root.card.alwaysScope === "tool" ? qsTr("Allow every %1 call in this session").arg(root.card.tool)
                       : qsTr("Allow this in this session")
                onClicked: chat.answerClaudeAsk(root.card.id, "always")
            }
            DialogButton {
                objectName: "claudeCardDeny_" + root.card.id
                visible: root.permission
                label: qsTr("Deny")
                danger: true
                onClicked: chat.answerClaudeAsk(root.card.id, "deny")
            }
            DialogButton {
                objectName: "claudeCardApprove_" + root.card.id
                visible: root.plan
                label: qsTr("Approve the plan")
                primary: true
                onClicked: chat.answerClaudeAsk(root.card.id, "once")
            }
            DialogButton {
                objectName: "claudeCardKeep_" + root.card.id
                visible: root.plan
                label: qsTr("Keep planning")
                onClicked: chat.answerClaudeAsk(root.card.id, "deny")
            }
            DialogButton {
                objectName: "claudeCardSubmit_" + root.card.id
                visible: root.question && root.card.questions.length > 0
                         && (root.card.questions.length > 1 || root.card.questions[0].multiSelect)
                label: qsTr("Send the answer")
                primary: true
                enabled: root.card.submittable
                onClicked: chat.submitClaudeQuestion(root.card.id)
            }
            DialogButton {
                objectName: "claudeCardDismiss_" + root.card.id
                visible: root.question
                label: qsTr("Dismiss")
                danger: true
                onClicked: chat.answerClaudeAsk(root.card.id, "deny")
            }
        }
    }
}
