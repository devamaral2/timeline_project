import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The message box under the conversation: `@` chips, the text (Enter sends,
// Shift+Enter breaks the line), the model that answers (its sheet is ModelSheet.qml), an
// "@ Attach" list of artifacts, Cancel while a turn runs, and Send. The state
// is `chat`'s; this only draws it.
Item {
    id: root

    objectName: "composer"
    implicitHeight: box.implicitHeight + 24

    // A Claude Code Session (tickets 271, 272): written to through its own `claude`
    // process, with the queue of messages sent during a turn. One that is open in
    // another program is read only: the box says so and offers a copy ("Continue here")
    // instead of a field that does nothing.
    readonly property bool claude: chat.activeKind === "claude"
    // A chat of another computer that is off, or without its session or folder here, is only read (ticket 288).
    readonly property bool elsewhereChat: chat.elsewhere
    readonly property bool readOnly: elsewhereChat || (claude && chat.activeClaude.readOnly === true)
    property bool attachOpen: false
    // Ticket 275: the Claude model list, and the `/` list of commands.
    property bool claudeModelOpen: false
    property bool claudeEffortOpen: false
    readonly property bool slashOpen: claude && !readOnly && chat.claudeSlash.active
    readonly property string frontKey: chat.activeKey
    readonly property string chatDraft: chat.draft

    Wording {
        id: wording
    }

    function errorText(code) {
        switch (code) {
        case "tooLong": return qsTr("Messages are limited to %1 characters").arg(chat.maxTextLength);
        case "modelOff": return chat.picker.statusText;
        case "forbidden": return qsTr("Model mode is not allowed for this account");
        case "sensitive":
        case "refused": return chat.sendErrorText;
        case "notAVideo": return qsTr("That link is not of a YouTube video.");
        case "invalid": return qsTr("The server refused this message");
        case "terminalOnly": return qsTr("This command only works in the Claude Code terminal");
        case "modelRefused": return qsTr("%1 did not accept this model").arg(wording.programName());
        case "effortRefused": return qsTr("%1 did not accept this effort level").arg(wording.programName());
        default: return qsTr("Could not send. Try again");
        }
    }
    function toggleAttach() {
        attachOpen = !attachOpen;
        if (attachOpen)
            chat.loadAttachChoices();
    }
    // Ticket 276: in a Claude Code Session, `@` cites a file of its folder (fileMentions) and a
    // picture can be pasted or dropped (chat.images).
    function updateMentions() {
        fileMentions.update(input.text, input.cursorPosition,
                            root.claude && !root.readOnly ? chat.claudeCwd : "");
    }
    function pickMention(index) {
        const picked = fileMentions.accept(input.text, input.cursorPosition, index);
        if (picked.text !== undefined) {
            input.text = picked.text;
            input.cursorPosition = picked.cursor;
        }
        input.forceActiveFocus();
    }
    // The keys of the open file list and of Ctrl+V with a picture; true when handled.
    function claudeKey(event) {
        if (!root.claude)
            return false;
        if (event.matches(StandardKey.Paste))
            return chat.pasteImage();
        if (!fileMentions.visible || fileMentions.results.length === 0)
            return false;
        switch (event.key) {
        case Qt.Key_Up:
            fileMentions.move(-1);
            return true;
        case Qt.Key_Down:
            fileMentions.move(1);
            return true;
        case Qt.Key_Tab:
            pickMention(-1);
            return true;
        case Qt.Key_Return:
        case Qt.Key_Enter:
            if (event.modifiers & Qt.ShiftModifier)
                return false;
            pickMention(-1);
            return true;
        case Qt.Key_Escape:
            fileMentions.close();
            return true;
        }
        return false;
    }

    // The keys of the open `/` list (ticket 275): the arrows pick, Enter and Tab choose.
    function slashKey(event) {
        if (event.key === Qt.Key_Down || event.key === Qt.Key_Up) {
            chat.slashMove(event.key === Qt.Key_Down ? 1 : -1);
            return true;
        }
        const enter = (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && !(event.modifiers & Qt.ShiftModifier);
        return (enter || event.key === Qt.Key_Tab) && chat.slashAccept(event.key === Qt.Key_Tab);
    }

    property bool ready: false

    // A tab brought up (a new one, or another picked) takes the keyboard.
    onFrontKeyChanged: {
        attachOpen = false;
        claudeModelOpen = false;
        claudeEffortOpen = false;
        if (ready && !readOnly)
            input.forceActiveFocus();
    }
    onChatDraftChanged: {
        if (input.text !== chatDraft) {
            input.text = chatDraft;
            input.cursorPosition = input.length;
        }
    }
    Connections {
        target: chat
        function onNewChatOpened() {
            Qt.callLater(() => input.forceActiveFocus()); // after the dialog is gone
        }
        function onClaudeModelPickerRequested() {
            root.attachOpen = false;
            root.claudeEffortOpen = false;
            root.claudeModelOpen = true;
            chat.prepareClaude();
        }
    }
    // The model was chosen: back to the message.
    Connections {
        target: chat.picker
        function onOpenChanged() {
            root.attachOpen = false;
            if (!chat.picker.open && !root.readOnly)
                input.forceActiveFocus();
        }
    }
    // No focus grab at startup: single-key shortcuts (`]`, `?`) work until the
    // user clicks into the box or opens a tab.
    Component.onCompleted: {
        input.text = chat.draft;
        ready = true;
    }

    // The `/` commands and the Claude models open above the box too.
    ClaudeSlashList {
        anchors.left: box.left
        anchors.right: box.right
        anchors.bottom: box.top
        anchors.bottomMargin: 8
    }
    ClaudeModelMenu {
        visible: root.claudeModelOpen && root.claude
        z: 2
        anchors.left: box.left
        anchors.bottom: box.top
        anchors.bottomMargin: 8
        width: Math.round(380 * theme.textScale)
        onChosen: {
            root.claudeModelOpen = false;
            input.forceActiveFocus();
        }
    }

    ClaudeEffortMenu {
        visible: root.claudeEffortOpen && root.claude
        z: 2
        anchors.left: box.left
        anchors.bottom: box.top
        anchors.bottomMargin: 8
        width: Math.round(240 * theme.textScale)
        onChosen: {
            root.claudeEffortOpen = false;
            input.forceActiveFocus();
        }
    }

    // "@ Attach" opens above the box.
    Rectangle {
        id: attachPopover

        objectName: "attachPopover"
        visible: root.attachOpen
        z: 2
        anchors.left: box.left
        anchors.bottom: box.top
        anchors.bottomMargin: 8
        width: Math.round(310 * theme.textScale)
        implicitHeight: Math.min(attachList.contentHeight, 190) + attachHead.implicitHeight + 16
        height: implicitHeight
        radius: theme.corners[8]
        color: theme.surface
        border.width: 1
        border.color: theme.border

        ColumnLayout {
            anchors.fill: parent
            anchors.margins: 6
            spacing: 4

            RowLayout {
                id: attachHead
                Layout.fillWidth: true
                Layout.leftMargin: 6
                Layout.rightMargin: 6

                Text {
                    Layout.fillWidth: true
                    text: qsTr("Attach an artifact to the turn")
                    color: theme.muted
                    font.pixelSize: theme.textBody
                    font.weight: Font.Medium
                }
                Text {
                    text: "@"
                    color: theme.muted
                    font.family: theme.mono
                    font.pixelSize: theme.textBody
                }
            }
            Divider {
                Layout.fillWidth: true
            }
            Text {
                visible: attachList.count === 0 && !chat.attachLoading
                Layout.leftMargin: 6
                text: qsTr("No artifacts yet")
                color: theme.muted
                font.pixelSize: theme.textBody
            }
            ListView {
                id: attachList

                objectName: "attachList"
                Layout.fillWidth: true
                Layout.fillHeight: true
                clip: true
                model: chat.attachChoices
                boundsBehavior: Flickable.StopAtBounds

                delegate: Rectangle {
                    id: option

                    required property var modelData

                    objectName: "attachOption_" + modelData.id
                    width: attachList.width
                    height: 30
                    radius: theme.corners[4]
                    color: optionHover.hovered ? theme.surfaceAlt : "transparent"

                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        spacing: 8

                        Text {
                            Layout.fillWidth: true
                            text: option.modelData.name
                            color: theme.fg
                            font.pixelSize: theme.textLabel
                            elide: Text.ElideRight
                        }
                        Text {
                            text: option.modelData.type
                            color: theme.muted
                            font.family: theme.mono
                            font.pixelSize: theme.textSmall
                        }
                    }
                    HoverHandler {
                        id: optionHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: {
                            chat.addChip(option.modelData.id, option.modelData.name);
                            root.attachOpen = false;
                            input.forceActiveFocus();
                        }
                    }
                }
            }
        }
    }

    FileMentionPopup {
        id: mentionPopup

        z: 2
        anchors.left: box.left
        anchors.bottom: box.top
        anchors.bottomMargin: 8
        onPicked: index => root.pickMention(index)
    }

    Rectangle {
        id: box

        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 16
        width: Math.min(parent.width - 40, 740)
        implicitHeight: boxColumn.implicitHeight + 16
        radius: theme.corners[10]
        color: theme.surface
        border.width: 1
        border.color: input.activeFocus || pictureDrop.hot ? theme.brand : theme.border

        ColumnLayout {
            id: boxColumn

            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.margins: 10
            spacing: 6

            // The attached artifacts, one chip each.
            Flow {
                objectName: "composerChips"
                Layout.fillWidth: true
                Layout.leftMargin: 2
                visible: chat.chips.length > 0
                spacing: 6

                Repeater {
                    model: chat.chips

                    Rectangle {
                        id: chip

                        required property var modelData

                        objectName: "composerChip_" + modelData.id
                        implicitWidth: chipRow.implicitWidth + 16
                        implicitHeight: 24
                        radius: theme.corners[4]
                        color: theme.surfaceAlt
                        border.width: 1
                        border.color: theme.border

                        RowLayout {
                            id: chipRow
                            anchors.centerIn: parent
                            spacing: 6

                            Text {
                                text: "@" + chip.modelData.name
                                color: theme.fg
                                font.family: theme.mono
                                font.pixelSize: theme.textBody
                            }
                            Rectangle {
                                objectName: "composerChipRemove_" + chip.modelData.id
                                Layout.preferredWidth: 14
                                Layout.preferredHeight: 14
                                color: "transparent"

                                Accessible.role: Accessible.Button
                                Accessible.name: qsTr("Remove the attachment")

                                Icon {
                                    anchors.centerIn: parent
                                    name: "close"
                                    size: 10
                                    color: theme.fg
                                }
                                TapHandler {
                                    onTapped: chat.removeChip(chip.modelData.id)
                                }
                            }
                        }
                    }
                }
            }

            // The pictures to send with the message of a Claude Code Session.
            Flow {
                objectName: "composerImages"
                Layout.fillWidth: true
                Layout.leftMargin: 2
                visible: root.claude && chat.images.length > 0
                spacing: 6

                Repeater {
                    model: root.claude ? chat.images : []

                    Rectangle {
                        id: picture

                        required property var modelData

                        objectName: "composerImage_" + modelData.id
                        implicitWidth: pictureRow.implicitWidth + 12
                        implicitHeight: 40
                        radius: theme.corners[4]
                        color: theme.surfaceAlt
                        border.width: 1
                        border.color: theme.border

                        RowLayout {
                            id: pictureRow
                            anchors.centerIn: parent
                            spacing: 8

                            Image {
                                objectName: "composerImageThumb_" + picture.modelData.id
                                Layout.preferredWidth: 28
                                Layout.preferredHeight: 28
                                source: picture.modelData.preview
                                fillMode: Image.PreserveAspectCrop
                                asynchronous: false
                            }
                            Text {
                                text: picture.modelData.name
                                color: theme.fg
                                font.pixelSize: theme.textBody
                                elide: Text.ElideMiddle
                                Layout.maximumWidth: Math.round(160 * theme.textScale)
                            }
                            Rectangle {
                                objectName: "composerImageRemove_" + picture.modelData.id
                                Layout.preferredWidth: 14
                                Layout.preferredHeight: 14
                                color: "transparent"

                                Accessible.role: Accessible.Button
                                Accessible.name: qsTr("Remove the image")

                                Icon {
                                    anchors.centerIn: parent
                                    name: "close"
                                    size: 10
                                    color: theme.fg
                                }
                                TapHandler {
                                    onTapped: chat.removeImage(picture.modelData.id)
                                }
                            }
                        }
                    }
                }
            }

            Text {
                objectName: "composerImageError"
                Layout.fillWidth: true
                Layout.leftMargin: 4
                visible: root.claude && chat.imageError !== ""
                text: chat.imageError === "tooMany" ? qsTr("At most 10 images go with one message")
                                                    : qsTr("That file is not an image Claude can read (png, jpeg, gif or webp)")
                color: theme.destructive
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }

            Text {
                objectName: "composerDropHint"
                Layout.fillWidth: true
                Layout.leftMargin: 4
                visible: pictureDrop.hot
                text: qsTr("Drop the image to attach it")
                color: theme.brandText
                font.pixelSize: theme.textBody
            }

            // The messages sent while a turn runs, until the CLI takes them.
            Column {
                objectName: "composerQueue"
                Layout.fillWidth: true
                Layout.leftMargin: 4
                Layout.rightMargin: 4
                visible: root.claude && chat.claudeHasQueue
                spacing: 4

                Repeater {
                    model: root.claude ? chat.claudeQueue : []

                    Rectangle {
                        id: queued

                        required property var modelData

                        objectName: "composerQueued_" + modelData.uuid
                        width: parent.width
                        implicitHeight: queuedRow.implicitHeight + 10
                        radius: theme.corners[4]
                        color: theme.surfaceAlt

                        RowLayout {
                            id: queuedRow
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            anchors.leftMargin: 8
                            anchors.rightMargin: 6
                            spacing: 8

                            Text {
                                text: qsTr("Queued")
                                color: theme.muted
                                font.pixelSize: theme.textSmall
                                font.weight: Font.Medium
                            }
                            Text {
                                objectName: "composerQueuedText"
                                Layout.fillWidth: true
                                text: queued.modelData.text
                                color: theme.fg
                                font.pixelSize: theme.textBody
                                elide: Text.ElideRight
                                maximumLineCount: 1
                            }
                            Rectangle {
                                objectName: "composerQueuedRemove_" + queued.modelData.uuid
                                Layout.preferredWidth: 16
                                Layout.preferredHeight: 16
                                color: "transparent"

                                Accessible.role: Accessible.Button
                                Accessible.name: qsTr("Withdraw the queued message")

                                Icon {
                                    anchors.centerIn: parent
                                    name: "close"
                                    size: 10
                                    color: theme.muted
                                }
                                TapHandler {
                                    onTapped: chat.removeQueuedMessage(queued.modelData.uuid)
                                }
                            }
                        }
                    }
                }
            }

            Text {
                objectName: "composerReadOnly"
                Layout.fillWidth: true
                Layout.leftMargin: 4
                Layout.topMargin: 4
                Layout.bottomMargin: 4
                visible: root.readOnly
                text: root.elsewhereChat
                      ? (chat.activeProgram === "local-model"
                         ? qsTr("Read only. Chats with the old Model on this computer can no longer be continued. Start a new chat and choose the model there.")
                         : qsTr("Read only. This chat runs on a computer, and its session or the project's folder is not on this one."))
                      : chat.activeClaude.canContinueHere === true
                      ? qsTr("Read only. This Claude Code Session is open in another program, and two processes must not write the same history. Continue here to work on a copy in Candeia.")
                      : qsTr("Read only. This Claude Code Session is shown as it is on disk, live, and cannot be written to from here.")
                color: theme.muted
                font.pixelSize: theme.textLabel
                wrapMode: Text.Wrap
            }

            Rectangle {
                objectName: "composerContinueHere"
                visible: root.readOnly && chat.activeClaude.canContinueHere === true
                Layout.leftMargin: 4
                Layout.bottomMargin: 4
                implicitWidth: continueLabel.implicitWidth + 24
                implicitHeight: 28
                radius: theme.corners[4]
                color: theme.primary

                Accessible.role: Accessible.Button
                Accessible.name: continueLabel.text

                Text {
                    id: continueLabel
                    anchors.centerIn: parent
                    text: qsTr("Continue here")
                    color: theme.primaryFg
                    font.pixelSize: theme.textBody
                    font.weight: Font.Medium
                }
                HoverHandler {
                    cursorShape: Qt.PointingHandCursor
                }
                TapHandler {
                    onTapped: chat.continueHere()
                }
            }

            // The text: grows to a few lines, then scrolls.
            Flickable {
                id: flick

                visible: !root.readOnly
                Layout.fillWidth: true
                Layout.leftMargin: 4
                Layout.rightMargin: 4
                Layout.preferredHeight: Math.min(170, Math.max(44, input.contentHeight + 4))
                contentWidth: width
                contentHeight: input.contentHeight
                clip: true
                boundsBehavior: Flickable.StopAtBounds

                TextEdit {
                    id: input

                    objectName: "composerInput"
                    enabled: !root.readOnly
                    width: flick.width
                    height: Math.max(contentHeight, flick.height)
                    color: theme.fg
                    selectionColor: theme.brandSoft
                    selectedTextColor: theme.fg
                    font.pixelSize: theme.textTitle
                    wrapMode: TextEdit.Wrap
                    textFormat: TextEdit.PlainText

                    onTextChanged: {
                        chat.draft = text;
                        root.updateMentions();
                    }
                    onCursorPositionChanged: root.updateMentions()
                    onCursorRectangleChanged: {
                        if (cursorRectangle.y < flick.contentY)
                            flick.contentY = cursorRectangle.y;
                        else if (cursorRectangle.y + cursorRectangle.height > flick.contentY + flick.height)
                            flick.contentY = cursorRectangle.y + cursorRectangle.height - flick.height;
                    }

                    // The file list takes Esc before the shortcut that interrupts the turn does.
                    Keys.onShortcutOverride: event => {
                        event.accepted = event.key === Qt.Key_Escape && root.claude && fileMentions.visible;
                    }
                    Keys.onPressed: event => {
                        if (root.slashOpen && root.slashKey(event)) {
                            event.accepted = true;
                        } else if (root.claudeKey(event)) {
                            event.accepted = true;
                        } else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
                            if (event.modifiers & Qt.ShiftModifier)
                                input.insert(input.cursorPosition, "\n");
                            else
                                chat.send();
                            event.accepted = true;
                        } else if (event.text === "@" && !root.claude
                                   && (input.cursorPosition === 0
                                       || /\s/.test(input.getText(input.cursorPosition - 1, input.cursorPosition)))) {
                            // "@" at the start of a word opens the artifact list.
                            root.toggleAttach();
                            event.accepted = true;
                        }
                    }

                    Text {
                        visible: input.text === "" && input.preeditText === ""
                        width: parent.width
                        text: root.claude ? qsTr("Message %1… (@ for files, paste an image)").arg(wording.programName())
                                          : qsTr("Write to the agent or ask for something in the agenda, work or code… (@ to attach)")
                        color: theme.muted
                        font.pixelSize: theme.textTitle
                        wrapMode: Text.Wrap
                    }
                }
            }

            Text {
                objectName: "composerClaudeSetup"
                Layout.fillWidth: true
                Layout.leftMargin: 4
                visible: root.claude && (chat.activeClaude.setup === "missing" || chat.activeClaude.setup === "notLoggedIn" || chat.activeClaude.setup === "unsupported" || chat.activeClaude.setup === "outdated")
                text: chat.activeClaude.setup === "missing"
                      ? wording.programError("missing", "")
                      : chat.activeClaude.setup === "outdated"
                        ? wording.programError("outdated", chat.activeClaude.setupDetail)
                      : chat.activeClaude.setup === "unsupported"
                        ? qsTr("This version of %1 (%2) was not tried with this app, so it is not used. Install a version the app supports, then send again.").arg(wording.programName()).arg(chat.activeClaude.setupDetail)
                        : qsTr("%1 is not signed in. Run `%2` in a terminal, then send again.").arg(wording.programName()).arg(wording.loginCommand())
                color: theme.destructive
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }

            // What the chat did with a command, or with the link of a video.
            Text {
                objectName: "composerNotice"
                Layout.fillWidth: true
                Layout.leftMargin: 4
                visible: chat.notice !== ""
                text: chat.notice
                textFormat: Text.PlainText
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }

            RowLayout {
                Layout.fillWidth: true
                Layout.leftMargin: 4
                visible: chat.sendError !== ""
                spacing: 12

                Text {
                    objectName: "composerError"
                    Layout.fillWidth: true
                    visible: chat.sendError !== ""
                    text: root.errorText(chat.sendError)
                    textFormat: Text.PlainText
                    color: theme.destructive
                    font.pixelSize: theme.textBody
                    wrapMode: Text.Wrap
                }
                PanelButton {
                    objectName: "composerSendAnyway"
                    visible: chat.sendError === "sensitive"
                    text: qsTr("Send anyway")
                    onClicked: chat.sendAnyway()
                }
            }

            RowLayout {
                Layout.fillWidth: true
                visible: !root.readOnly
                spacing: 6

                // The program of this computer that answers the chat, from start to end.
                Rectangle {
                    objectName: "composerProgram"
                    visible: root.claude
                    implicitWidth: programRow.implicitWidth + 20
                    implicitHeight: 28
                    radius: theme.corners[4]
                    color: theme.surfaceAlt
                    border.width: 1
                    border.color: theme.border

                    RowLayout {
                        id: programRow
                        anchors.centerIn: parent
                        spacing: 6

                        StatusDot {
                            tone: theme.brand
                        }
                        Text {
                            objectName: "composerProgramLabel"
                            text: wording.routeName("local")
                            color: theme.fg
                            font.pixelSize: theme.textBody
                            font.weight: Font.Medium
                        }
                    }
                }

                // Which model answers; a click, or `/model`, opens the choice.
                Rectangle {
                    objectName: "composerModel"
                    visible: !root.claude
                    implicitWidth: modelRow.implicitWidth + 20
                    implicitHeight: 28
                    radius: theme.corners[4]
                    color: modelHover.hovered ? theme.hover : "transparent"
                    border.width: 1
                    border.color: theme.border

                    Accessible.role: Accessible.Button
                    Accessible.name: qsTr("Model: %1").arg(modelLabel.text)

                    RowLayout {
                        id: modelRow
                        anchors.centerIn: parent
                        spacing: 6

                        BrandMark {
                            visible: !!chat.picker.current.mark
                            mark: chat.picker.current.mark || ""
                            size: 15
                        }
                        Text {
                            id: modelLabel
                            objectName: "composerModelLabel"
                            text: chat.picker.current.name || qsTr("Model")
                            textFormat: Text.PlainText
                            color: theme.fg
                            font.pixelSize: theme.textBody
                            Layout.maximumWidth: Math.round(220 * theme.textScale)
                            elide: Text.ElideRight
                        }
                        Text {
                            objectName: "composerModelEffort"
                            visible: text !== ""
                            text: chat.picker.current.effort || ""
                            color: theme.muted
                            font.pixelSize: theme.textBody
                        }
                    }
                    HoverHandler {
                        id: modelHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: chat.picker.show()
                    }
                    ToolTip.visible: modelHover.hovered
                    ToolTip.text: chat.picker.current.note ? qsTr("%1. Click, or write /model, to change").arg(chat.picker.current.note)
                                                           : qsTr("Choose the model (/model)")
                    ToolTip.delay: 700
                }

                ClaudeModelChips {
                    visible: root.claude
                    onMenuRequested: {
                        root.attachOpen = false;
                        root.claudeEffortOpen = false;
                        root.claudeModelOpen = !root.claudeModelOpen;
                        if (root.claudeModelOpen)
                            chat.prepareClaude();
                    }
                    onEffortMenuRequested: {
                        root.attachOpen = false;
                        root.claudeModelOpen = false;
                        root.claudeEffortOpen = !root.claudeEffortOpen;
                    }
                }

                Rectangle {
                    objectName: "composerAttach"
                    visible: !root.claude
                    implicitWidth: attachRow.implicitWidth + 20
                    implicitHeight: 28
                    radius: theme.corners[4]
                    color: attachHover.hovered || root.attachOpen ? theme.hover : "transparent"
                    border.width: 1
                    border.color: theme.border

                    Accessible.role: Accessible.Button
                    Accessible.name: qsTr("Attach an artifact (@)")

                    RowLayout {
                        id: attachRow
                        anchors.centerIn: parent
                        spacing: 4

                        Text {
                            text: "@"
                            color: theme.muted
                            font.family: theme.mono
                            font.pixelSize: theme.textBody
                        }
                        Text {
                            text: qsTr("Attach")
                            color: theme.muted
                            font.pixelSize: theme.textBody
                        }
                    }
                    HoverHandler {
                        id: attachHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: root.toggleAttach()
                    }
                }

                ClaudeModeChip {
                    visible: root.claude && chat.activeClaude.hasModes !== false
                }

                Item {
                    Layout.fillWidth: true
                }

                Rectangle {
                    objectName: "composerCancel"
                    visible: chat.activeRunning
                    implicitWidth: cancelLabel.implicitWidth + 24
                    implicitHeight: 28
                    radius: theme.corners[4]
                    color: cancelHover.hovered ? theme.hover : "transparent"
                    border.width: 1
                    border.color: theme.destructive

                    Accessible.role: Accessible.Button
                    Accessible.name: cancelLabel.text

                    Text {
                        id: cancelLabel
                        anchors.centerIn: parent
                        text: qsTr("Cancel")
                        color: theme.destructive
                        font.pixelSize: theme.textBody
                        font.weight: Font.Medium
                    }
                    HoverHandler {
                        id: cancelHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: chat.cancel()
                    }
                }

                Rectangle {
                    objectName: "composerSend"
                    implicitWidth: sendRow.implicitWidth + 24
                    implicitHeight: 28
                    radius: theme.corners[4]
                    color: theme.primary
                    opacity: chat.canSend ? 1 : 0.4

                    Accessible.role: Accessible.Button
                    Accessible.name: qsTr("Send")

                    RowLayout {
                        id: sendRow
                        anchors.centerIn: parent
                        spacing: 6

                        Text {
                            text: qsTr("Send")
                            color: theme.primaryFg
                            font.pixelSize: theme.textBody
                            font.weight: Font.Medium
                        }
                        Text {
                            text: "↵"
                            color: theme.primaryFg
                            font.family: theme.mono
                            font.pixelSize: theme.textBody
                        }
                    }
                    HoverHandler {
                        cursorShape: chat.canSend ? Qt.PointingHandCursor : Qt.ArrowCursor
                    }
                    TapHandler {
                        enabled: chat.canSend
                        onTapped: chat.send()
                    }
                }
            }
        }
    }

    // A picture dragged onto the box of a Claude Code Session: files from a file manager (urls), or
    // the image bytes of a page (an `image/*` format with no file behind it).
    DropArea {
        id: pictureDrop

        property bool hot: false

        // The first dragged format that is a picture the CLI takes, "" for none.
        function imageFormat(formats) {
            for (const format of formats)
                if (/^image\/(png|jpeg|gif|webp)$/.test(format))
                    return format;
            return "";
        }

        objectName: "composerDrop"
        anchors.fill: box
        onEntered: drag => {
            hot = root.claude && !root.readOnly && (drag.hasUrls || imageFormat(drag.formats) !== "");
            if (!hot)
                drag.accepted = false;
        }
        onExited: hot = false
        onDropped: drop => {
            hot = false;
            if (!root.claude || root.readOnly)
                return;
            if (drop.hasUrls) {
                chat.attachImageFiles(drop.urls);
                drop.accept();
            } else if (imageFormat(drop.formats) !== "") {
                chat.attachImageBytes(drop.getDataAsArrayBuffer(imageFormat(drop.formats)), qsTr("Dropped picture"));
                drop.accept();
            }
        }
    }
}
