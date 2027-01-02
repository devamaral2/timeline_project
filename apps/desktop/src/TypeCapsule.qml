import QtQuick

// An artifact's type as the small capsule of the lists: two letters in the
// type's colour. The translated name is its accessible name.
Rectangle {
    id: root

    property string type
    // The capsule's size in pixels at the shell's base text size of 12; it
    // grows with the text so the two letters keep their room.
    property real size: 20

    // Read through a block so the binding follows palette changes.
    readonly property color tone: {
        void theme.light;
        void theme.muted;
        return theme.typeColor(type);
    }
    readonly property string label: typeLabel(type)

    function typeLabel(kind) {
        switch (kind) {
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
        case "web_page":
            return qsTr("Page");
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
        case "custom":
            return qsTr("Record");
        default:
            return qsTr("Artifact");
        }
    }

    function typeCode(kind) {
        const codes = {
            "text": "Nt", "news": "Nw", "email_summary": "Em", "whatsapp_summary": "Wa", "youtube_transcript": "Yt", "web_page": "Wp",
            "food": "Fd", "sleep": "Sl", "training": "Tr", "workout": "Wo", "skill": "Sk", "agent": "Ag", "router": "Rt", "custom": "Rc"
        };
        return codes[kind] || "Ar";
    }

    implicitWidth: Math.round(size * theme.textScale)
    implicitHeight: implicitWidth
    radius: theme.corners[5]
    color: Qt.rgba(tone.r, tone.g, tone.b, 0.14)
    border.width: 1
    border.color: Qt.rgba(tone.r, tone.g, tone.b, 0.24)

    Accessible.role: Accessible.StaticText
    Accessible.name: label

    Text {
        anchors.centerIn: parent
        text: root.typeCode(root.type)
        color: root.tone
        font.pixelSize: Math.round(root.size / 2 * theme.textScale)
        font.weight: Font.DemiBold
    }
}
