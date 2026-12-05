import QtQuick
import QtQuick.Layouts

// One artifact in the list: the type capsule (20 px square in the type's colour,
// holding the type's two-letter code), the title, a one-line snippet of the
// text, and under it the project's glyph with its name and the "+ @ attach"
// action. A click on the row opens the artifact in reading; the action puts it
// in the composer's queue and is not a click on the row. `row` is an
// ArtifactList row.
Rectangle {
    id: root

    property var row
    property bool divider: true

    readonly property string rowId: row ? row.id : ""
    readonly property string typeKey: row ? row.type : ""
    // Read through a block so the binding follows palette changes.
    readonly property color tone: {
        void theme.light;
        void theme.muted;
        return theme.typeColor(typeKey);
    }

    function typeLabel(type) {
        switch (type) {
        case "text":
            return qsTr("Note");
        case "news":
            return qsTr("News");
        case "email_summary":
            return qsTr("E-mail summary");
        case "whatsapp_summary":
            return qsTr("WhatsApp summary");
        case "youtube_transcript":
            return qsTr("Transcript");
        case "food":
            return qsTr("Meal");
        case "sleep":
            return qsTr("Sleep");
        case "training":
            return qsTr("Training");
        case "workout":
            return qsTr("Workout");
        case "skill":
            return qsTr("Skill");
        case "agent":
            return qsTr("Agent");
        case "router":
            return qsTr("Router");
        default:
            return qsTr("Artifact");
        }
    }

    // The two letters in the capsule: the same in every language, and one
    // pair for each type (the translated names share initials: "Resumo de ...").
    function typeCode(type) {
        const codes = {
            "text": "Nt", "news": "Nw", "email_summary": "Em", "whatsapp_summary": "Wa", "youtube_transcript": "Yt",
            "food": "Fd", "sleep": "Sl", "training": "Tr", "workout": "Wo", "skill": "Sk", "agent": "Ag", "router": "Rt"
        };
        return codes[type] || "Ar";
    }

    objectName: "artifactRow-" + rowId
    implicitHeight: content.implicitHeight + 20
    color: hover.hovered ? theme.surface : "transparent"

    Accessible.role: Accessible.Button
    Accessible.name: row ? row.title : ""

    // The row's own click: open in reading. The action below takes an
    // exclusive grab, so its click never reaches this one.
    TapHandler {
        onTapped: workspace.openArtifact(root.rowId)
    }
    HoverHandler {
        id: hover
        cursorShape: Qt.PointingHandCursor
    }

    RowLayout {
        id: content
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: 12
        anchors.rightMargin: 12
        anchors.topMargin: 10
        spacing: 10

        Rectangle {
            objectName: "artifactCapsule"
            Layout.alignment: Qt.AlignTop
            implicitWidth: 20
            implicitHeight: 20
            radius: Math.min(5, theme.radius)
            color: Qt.rgba(root.tone.r, root.tone.g, root.tone.b, 0.14)
            border.width: 1
            border.color: Qt.rgba(root.tone.r, root.tone.g, root.tone.b, 0.24)

            Accessible.role: Accessible.StaticText
            Accessible.name: root.typeLabel(root.typeKey)

            Text {
                anchors.centerIn: parent
                text: root.typeCode(root.typeKey)
                color: root.tone
                font.pixelSize: 10
                font.weight: Font.DemiBold
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 3

            Text {
                objectName: "artifactTitle"
                Layout.fillWidth: true
                text: root.row ? root.row.title : ""
                color: theme.fg
                font.pixelSize: 14
                font.weight: Font.Medium
                elide: Text.ElideRight
            }
            Text {
                objectName: "artifactSnippet"
                Layout.fillWidth: true
                visible: text !== ""
                text: root.row ? root.row.snippet : ""
                color: theme.muted
                font.pixelSize: 12
                elide: Text.ElideRight
            }
            RowLayout {
                Layout.fillWidth: true
                Layout.topMargin: 1
                spacing: 8

                ProjectMark {
                    objectName: "artifactProject"
                    Layout.fillWidth: true
                    projectName: root.row ? root.row.projectName : ""
                    personal: root.row ? root.row.personal : false
                    size: 14
                    nameSize: 12
                    nameBold: false
                    nameColor: theme.muted
                    spacing: 6
                }
                Rectangle {
                    id: attach
                    objectName: "artifactAttach-" + root.rowId
                    implicitWidth: attachLabel.implicitWidth + 12
                    implicitHeight: 20
                    radius: Math.min(4, theme.radius)
                    color: attachHover.hovered ? theme.brandSoft : "transparent"
                    border.width: 1
                    border.color: attachHover.hovered ? theme.brand : theme.border

                    Accessible.role: Accessible.Button
                    Accessible.name: qsTr("Attach to the message")

                    Text {
                        id: attachLabel
                        anchors.centerIn: parent
                        text: qsTr("+ @ attach")
                        color: attachHover.hovered ? theme.brand : theme.muted
                        font.pixelSize: 11
                        font.family: "monospace"
                    }
                    HoverHandler {
                        id: attachHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        gesturePolicy: TapHandler.ReleaseWithinBounds
                        onTapped: workspace.attachArtifact(root.rowId, root.row ? root.row.title : "")
                    }
                }
            }
        }
    }

    Divider {
        visible: root.divider
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.leftMargin: 42
    }
}
