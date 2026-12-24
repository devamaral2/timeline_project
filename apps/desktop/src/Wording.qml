import QtQuick

// Words and figures that more than one view shows the same way: a route's
// name and how long something took. Declare one (`Wording { id: wording }`)
// and call it from a binding, so the text follows the language and the
// number format live.
QtObject {
    // ---- The program that answers the local chat in front (spec #501, ADR 0089) ----
    // What the texts that name it say: "Claude Code", "OpenCode", the command that signs in to it. With no local chat in front it is
    // Claude Code, the one a chat is made with when nothing else is chosen.
    function program() {
        return chat.activeProgram !== "" ? chat.activeProgram : "claude";
    }
    function programName() {
        return chat.programName(program());
    }
    // The short name some sentences use ("Claude asks you"): Claude Code is "Claude".
    function shortName() {
        return program() === "claude" ? "Claude" : programName();
    }
    function loginCommand() {
        return chat.programLoginCommand(program());
    }
    // The sentence for an error of the program, whatever program it is: `kind` and `detail` are the session's own (`error()`).
    function programError(kind, detail) {
        const name = programName();
        if (program() === "local-model") {
            const own = localModelError(kind, detail);
            if (own !== "")
                return own;
        }
        switch (kind) {
        case "auth": return qsTr("%1 is not signed in. Run `%2` in a terminal, then try again.").arg(name).arg(loginCommand());
        case "usage": return program() === "claude" ? qsTr("The usage limit of your Claude plan was reached. Try again when it resets.")
                                                    : qsTr("The usage limit of your plan was reached. Try again when it resets.");
        case "server": return program() === "claude" ? qsTr("The Claude servers are overloaded or failing. Try again in a moment.")
                                                     : qsTr("The servers of the model are overloaded or failing. Try again in a moment.");
        case "network": return program() === "claude" ? qsTr("Could not reach the Claude servers. Check the connection and try again.")
                                                      : qsTr("Could not reach the servers of the model. Check the connection and try again.");
        case "model": return qsTr("The model chosen for this session is not available.");
        case "request": return qsTr("%1 refused the request.").arg(name);
        case "notFound": return qsTr("%1 does not have this session any more.").arg(name);
        case "missing": return qsTr("%1 is not installed on this computer. Install it, then run `%2` in a terminal.").arg(name).arg(loginCommand());
        case "process": return qsTr("The %1 process ended before the turn did.").arg(name);
        case "version": return qsTr("This version of %1 (%2) was not tried with this app, so it is not used. Install a version the app supports.").arg(name).arg(detail);
        case "outdated": return qsTr("This version of %1 (%2) is older than the app can open. Update it with `%3` in a terminal, then try again.").arg(name).arg(detail).arg(chat.programUpdateCommand(program()));
        case "permission":
            if (detail === "rules")
                return qsTr("A rule file of %1, in this folder or in your own configuration, lets commands run without asking. The app cannot override it, so it did not open the conversation. Remove the rule that allows them, then try again.").arg(name);
            if (detail === "hooks")
                return qsTr("A hook of %1 that you trusted lets commands run without asking. The app cannot override it, so it did not open the conversation. Remove the hook or take back its trust, then try again.").arg(name);
            if (detail === "mcp")
                return qsTr("A tool server set up in %1 approves its own tools without asking. The app cannot override it, so it did not open the conversation. Remove that setting, then try again.").arg(name);
            if (detail === "auto-review")
                return qsTr("%1 asked another model to approve commands in your place. The app stopped it: only you approve here.").arg(name);
            if (detail === "policy")
                return qsTr("%1 says a rule of this computer changes when it asks. The app cannot override it, so it did not open the conversation.").arg(name);
            if (detail === "policies")
                return qsTr("A setting of %1, in this folder or in your own configuration, lets its tools run without asking. The app cannot override it, so it did not open the conversation. Remove that setting, then try again.").arg(name);
            if (detail === "outranked")
                return qsTr("A setting of %1 that the app cannot override is in force on this computer, so the app cannot make it ask. The conversation was not opened.").arg(name);
            return qsTr("The app could not confirm that %1 will ask before it acts, so it did not open the conversation.").arg(name);
        case "ranUnasked": return qsTr("%1 ran a tool (%2) without asking you, so the app stopped it. Nothing more was sent in this conversation.").arg(name).arg(detail);
        default: return qsTr("%1 reported an error.").arg(name);
        }
    }
    // What goes wrong with a model that runs on this computer (ADR 0091), in words that name what the person can do. "" for a kind
    // the program shares with the others.
    function localModelError(kind, detail) {
        switch (kind) {
        case "missing": return qsTr("llama-server is not installed on this computer. Install llama.cpp, then try again.");
        case "version": return qsTr("This version of llama-server (build %1) is too old for the models of the app. Install a newer one, then try again.").arg(detail);
        case "modelFile": return qsTr("The file of the model is missing or incomplete. Download the model again.");
        case "memory": return qsTr("There is not enough memory to open this model. Close other programs or choose a smaller model.");
        case "process": return qsTr("The program of the model stopped before the answer was done. Try again.");
        case "context": return qsTr("This message does not fit the context of the model. Write a shorter one.");
        default: return "";
        }
    }
    // Whether the program's own words under the sentence add anything: not for the kinds whose sentence already says it.
    function showsDetail(kind) {
        if (program() === "local-model" && (kind === "missing" || kind === "modelFile" || kind === "context" || kind === "memory"))
            return false;
        return kind !== "permission" && kind !== "version" && kind !== "outdated" && kind !== "ranUnasked";
    }

    function routeName(route) {
        if (route === "claude")
            return programName();
        if (route === "local")
            return chat.programLabel(program());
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
