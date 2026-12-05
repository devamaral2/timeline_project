import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The real history of the conversation's worktree: hash, subject and a short
// summary per commit, read from git off the GUI thread (`worktree.commits`).
// Only a count is shown anywhere, never added or removed lines.
Item {
    id: root

    objectName: "commitsPanel"

    WorktreeEmpty {
        objectName: "commitsUnavailable"
        anchors.fill: parent
        icon: "commits"
        visible: !worktree.available && !worktree.loading
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 14
        spacing: 10
        visible: worktree.available

        RowLayout {
            Layout.fillWidth: true
            spacing: 8

            Label {
                objectName: "commitsBranch"
                Layout.fillWidth: true
                text: worktree.branch
                color: theme.muted
                font.family: theme.mono
                font.pixelSize: theme.textBody
                elide: Text.ElideRight
            }
            Label {
                objectName: "commitsCount"
                text: qsTr("%n commits", "", worktree.commitCount)
                color: theme.muted
                font.family: theme.mono
                font.pixelSize: theme.textBody
            }
        }
        Label {
            objectName: "commitsScope"
            Layout.fillWidth: true
            text: worktree.commitsScope === "recent" ? qsTr("Commits of the last %n days", "", worktree.recentDays)
                                                     : qsTr("Commits not yet in %1").arg(worktree.commitsBase)
            color: theme.muted
            font.pixelSize: theme.textBody
            wrapMode: Text.Wrap
        }
        Divider {
            Layout.fillWidth: true
        }

        Label {
            objectName: "commitsEmpty"
            Layout.fillWidth: true
            visible: worktree.commits.length === 0 && !worktree.loading
            text: qsTr("No commits on this worktree's branch yet.")
            color: theme.muted
            font.pixelSize: theme.textLabel
            wrapMode: Text.Wrap
        }

        ListView {
            objectName: "commitsList"
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            spacing: 8
            model: worktree.commits
            ScrollBar.vertical: ScrollBar {
            }

            delegate: Rectangle {
                id: row

                required property var modelData
                readonly property string hash: modelData.hash
                readonly property string subject: modelData.subject
                readonly property string summary: modelData.summary

                objectName: "commitRow:" + hash
                width: ListView.view.width - 10
                implicitHeight: body.implicitHeight + 20
                radius: Math.min(6, theme.radius)
                color: theme.bg
                border.width: 1
                border.color: theme.border

                ColumnLayout {
                    id: body
                    anchors.fill: parent
                    anchors.margins: 10
                    spacing: 4

                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8
                        Label {
                            Layout.fillWidth: true
                            text: row.hash
                            color: theme.brand
                            font.family: theme.mono
                            font.pixelSize: theme.textBody
                        }
                        Label {
                            text: Qt.locale().toString(new Date(row.modelData.time), "d MMM, HH:mm")
                            color: theme.muted
                            font.pixelSize: theme.textBody
                        }
                    }
                    Label {
                        Layout.fillWidth: true
                        text: row.subject
                        color: theme.fg
                        font.pixelSize: theme.textLabel
                        wrapMode: Text.Wrap
                    }
                    Label {
                        Layout.fillWidth: true
                        visible: row.summary !== ""
                        text: row.summary
                        color: theme.muted
                        font.pixelSize: theme.textBody
                        wrapMode: Text.Wrap
                        maximumLineCount: 3
                        elide: Text.ElideRight
                    }
                }
            }
        }
    }
}
