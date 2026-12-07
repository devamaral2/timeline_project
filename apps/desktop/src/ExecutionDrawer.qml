import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The work the agent is doing, pinned above the footer of the left bar in every
// mode: one line and "+N" when collapsed, every run when expanded. It takes no
// room while nothing runs. A chat run opens its tab; other runs (a deploy, a
// transcription) only show their title. The Claude Code Sessions that are
// working join the runs, after them, and open as a Claude session; the ones
// waiting for you come first of all, marked "Waiting for you".
Rectangle {
    id: root

    objectName: "executionDrawer"
    // The sessions that wait for you, then the runs of the API, then the working Claude Code
    // Sessions (same fields, `kind: "claude"`, the folder where a project would be). A session that is
    // a local chat open here (ticket 288) is already among the runs as its task, so it is left out.
    readonly property var allRows: claudeSessions.waitingRows.filter(notLocalChat).map(function (row) {
        return claudeRow(row, true);
    }).concat(tasks.runRows, claudeSessions.workingRows.filter(notLocalChat).map(function (row) {
        return claudeRow(row, false);
    }))
    function notLocalChat(row) {
        return chat.localSessionIds.indexOf(row.id) < 0;
    }
    function claudeRow(row, waiting) {
        const status = waiting ? "waiting" : "running";
        return {"id": row.id, "title": row.title, "projectName": row.folderLabel, "personal": false, "kind": "claude", "openable": true, "waiting": waiting, "status": status, "glyph": status};
    }
    Wording {
        id: wording
    }
    readonly property int total: allRows.length
    readonly property var shownRows: workspace.execDrawerExpanded ? allRows : allRows.slice(0, 1)
    readonly property int extra: total - shownRows.length
    visible: total > 0
    implicitHeight: visible ? column.implicitHeight : 0
    color: theme.bg

    ColumnLayout {
        id: column
        anchors.left: parent.left
        anchors.right: parent.right
        spacing: 0

        Divider {
            Layout.fillWidth: true
        }
        Rectangle {
            objectName: "executionToggle"
            Layout.fillWidth: true
            implicitHeight: 34
            color: theme.surfaceAlt
            Accessible.role: Accessible.Button
            Accessible.name: qsTr("Running")

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 12
                anchors.rightMargin: 12
                spacing: 8

                SituationGlyph {
                    kind: "pulse"
                    size: 12
                }
                Text {
                    text: qsTr("Running")
                    color: theme.fg
                    font.pixelSize: theme.textLabel
                    font.weight: Font.Medium
                }
                Text {
                    objectName: "executionCount"
                    Layout.fillWidth: true
                    text: root.total
                    color: theme.brand
                    font.pixelSize: theme.textBody
                    font.family: theme.mono
                }
                Text {
                    objectName: "executionMore"
                    visible: root.extra > 0
                    text: "+" + root.extra
                    color: theme.muted
                    font.pixelSize: theme.textBody
                    font.family: theme.mono
                }
                Icon {
                    name: "chevronDown"
                    size: 13
                    color: theme.muted
                    rotation: workspace.execDrawerExpanded ? 180 : 0
                    Behavior on rotation {
                        NumberAnimation { duration: 120; easing.type: Easing.OutQuad }
                    }
                }
            }
            TapHandler {
                onTapped: workspace.execDrawerExpanded = !workspace.execDrawerExpanded
            }
            HoverHandler {
                cursorShape: Qt.PointingHandCursor
            }
        }
        Divider {
            Layout.fillWidth: true
        }
        Flickable {
            id: flick
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(contentHeight, 168)
            contentWidth: width
            contentHeight: rows.implicitHeight
            clip: true
            boundsBehavior: Flickable.StopAtBounds

            ScrollBar.vertical: ScrollBar {
            }

            ColumnLayout {
                id: rows
                width: flick.width
                spacing: 0

                Repeater {
                    model: root.shownRows

                    Rectangle {
                        id: runRow
                        required property var modelData
                        required property int index
                        readonly property bool claude: modelData.kind === "claude"
                        readonly property bool current: modelData.openable && !claude && workspace.activeConversationId === modelData.id

                        objectName: (claude ? "executionRow-claude-" : "executionRow-") + modelData.id
                        Layout.fillWidth: true
                        implicitHeight: 32
                        color: current ? theme.brandSoft : rowHover.hovered && modelData.openable ? theme.surface : "transparent"

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 12
                            anchors.rightMargin: 12
                            spacing: 8

                            SituationGlyph {
                                objectName: "executionGlyph"
                                kind: runRow.modelData.glyph
                                size: 14
                            }
                            Text {
                                Layout.fillWidth: true
                                text: runRow.modelData.title
                                color: theme.fg
                                font.pixelSize: theme.textLabel
                                font.weight: Font.Medium
                                elide: Text.ElideRight
                            }
                            Text {
                                objectName: "executionWaiting"
                                visible: runRow.modelData.waiting === true
                                text: qsTr("Waiting for you")
                                color: theme.warning
                                font.pixelSize: theme.textBody
                                font.weight: Font.Medium
                            }
                            // The status in words (a session that waits for you says so above instead).
                            Text {
                                objectName: "executionStatus"
                                visible: runRow.modelData.waiting !== true
                                text: wording.statusWord(runRow.modelData.status)
                                color: theme.muted
                                font.pixelSize: theme.textBody
                                font.weight: Font.Medium
                            }
                            Text {
                                visible: runRow.modelData.waiting !== true
                                Layout.maximumWidth: Math.round(70 * theme.textScale)
                                text: runRow.modelData.projectName
                                color: theme.muted
                                font.pixelSize: theme.textBody
                                elide: Text.ElideRight
                            }
                        }
                        Divider {
                            visible: runRow.index < root.shownRows.length - 1
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.bottom: parent.bottom
                        }
                        HoverHandler {
                            id: rowHover
                            cursorShape: runRow.modelData.openable ? Qt.PointingHandCursor : Qt.ArrowCursor
                        }
                        TapHandler {
                            enabled: runRow.modelData.openable
                            onTapped: {
                                if (runRow.claude)
                                    workspace.openClaudeSession(runRow.modelData.id);
                                else
                                    workspace.openConversation(runRow.modelData.id, runRow.modelData.title);
                            }
                        }
                    }
                }
            }
        }
    }
}
