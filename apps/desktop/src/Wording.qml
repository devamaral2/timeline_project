import QtQuick

// Words and figures that more than one view shows the same way: a route's
// name and how long something took. Declare one (`Wording { id: wording }`)
// and call it from a binding, so the text follows the language and the
// number format live.
QtObject {
    function routeName(route) {
        if (route === "hermes")
            return "Hermes";
        if (route === "claude")
            return "Claude Code";
        if (route === "model")
            return qsTr("Model");
        return qsTr("Assistant");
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
