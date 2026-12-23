import QtQuick

// Words and figures that more than one view shows the same way: a route's
// name and how long something took. Declare one (`Wording { id: wording }`)
// and call it from a binding, so the text follows the language and the
// number format live.
QtObject {
    function routeName(route) {
        if (route === "claude")
            return "Claude Code";
        if (route === "local")
            return "Claude (local)";
        if (route === "model")
            return qsTr("Model");
        return qsTr("Assistant");
    }

    // A reasoning effort level by name; one the app does not know shows as the server sends it.
    function effortName(level) {
        switch (level) {
        case "none":
            return qsTr("None");
        case "minimal":
            return qsTr("Minimal");
        case "low":
            return qsTr("Low");
        case "medium":
            return qsTr("Medium");
        case "high":
            return qsTr("High");
        case "xhigh":
            return qsTr("Extra high");
        case "max":
            return qsTr("Maximum");
        default:
            return level;
        }
    }

    // The word of an agent task's status on a card (ADR 0023); empty for a status it does not know.
    function statusWord(status) {
        switch (status) {
        case "preparing":
            return qsTr("Preparing");
        case "queued":
            return qsTr("Queued");
        case "starting":
            return qsTr("Starting");
        case "running":
            return qsTr("Running");
        case "waiting":
            return qsTr("Waiting for you");
        case "awaiting_transcription":
            return qsTr("Awaiting transcription");
        case "completed":
            return qsTr("Completed");
        case "interrupted":
            return qsTr("Interrupted");
        case "failed":
            return qsTr("Failed");
        case "cancelled":
            return qsTr("Cancelled");
        case "rolled_back":
            return qsTr("Rolled back");
        default:
            return "";
        }
    }

    // "120 ms", "2.2 s", "1 min 5 s"; empty when the server gave no time.
    function duration(ms) {
        if (ms === undefined || ms === null || ms < 0)
            return "";
        if (ms < 1000)
            return qsTr("%1 ms").arg(Math.round(ms));
        if (ms < 60000)
            return qsTr("%1 s").arg((ms / 1000).toLocaleString(Qt.locale(), "f", 1));
        const minutes = Math.floor(ms / 60000);
        const seconds = Math.round((ms % 60000) / 1000);
        return seconds === 60 ? qsTr("%1 min %2 s").arg(minutes + 1).arg(0) : qsTr("%1 min %2 s").arg(minutes).arg(seconds);
    }
}
