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

    // ---- The cards of the left bar ----

    // The title of a thread; one that nothing named yet says what it is.
    function threadTitle(row) {
        if (!row)
            return "";
        if (row.title !== "")
            return row.title;
        return row.kind === "routine" ? qsTr("Untitled routine") : row.kind === "run" ? qsTr("Run with no request") : qsTr("Untitled conversation");
    }

    // The situations of a thread that a person chooses (ADR 0045).
    function situationName(situation) {
        switch (situation) {
        case "reserved":
            return qsTr("Reserved");
        case "finished":
            return qsTr("Finished");
        default:
            return qsTr("Awaiting review");
        }
    }

    function kindName(kind) {
        switch (kind) {
        case "meal":
            return qsTr("Meal");
        case "sleep":
            return qsTr("Sleep");
        case "training":
            return qsTr("Training");
        default:
            return qsTr("Standard");
        }
    }

    function priorityName(priority) {
        switch (priority) {
        case "urgent":
            return qsTr("Urgent priority");
        case "high":
            return qsTr("High priority");
        case "low":
            return qsTr("Low priority");
        default:
            return qsTr("Medium priority");
        }
    }

    // A civil day "2026-12-25" in the format asked, in the language of the app.
    function day(date, format) {
        const parts = date.split("-");
        return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString(Qt.locale(), format);
    }

    // When a thread last moved: "today, 14:32", "yesterday, 09:10", "8 Dec, 17:00". `when` is Agenda::momentOf.
    function moment(when) {
        if (!when || when.date === undefined)
            return "";
        const name = when.distance === 0 ? qsTr("today") : when.distance === -1 ? qsTr("yesterday")
                     : when.distance === 1 ? qsTr("tomorrow") : day(when.date, when.thisYear ? "d MMM" : "d MMM yyyy");
        return when.time !== "" ? qsTr("%1, %2").arg(name).arg(when.time) : name;
    }

    // The day of a task as it stands from today: "today", "in 2 days", "1 day late", "due in 3 days"; empty for a past
    // day that is not late. `item` is a row, or a subtask, of the Tasks list.
    function taskDistance(item) {
        const when = item.when;
        if (when.date === undefined)
            return "";
        if (when.distance === 0)
            return item.deadline ? qsTr("due today") : qsTr("today");
        if (when.distance > 0)
            return item.deadline ? qsTr("due in %n days", "", when.distance) : qsTr("in %n days", "", when.distance);
        return item.late ? qsTr("%n days late", "", -when.distance) : "";
    }

    // The date of a task beside its distance: "12/25, 18:00", only the hour when it is today.
    function taskDate(item) {
        const when = item.when;
        if (when.date === undefined)
            return "";
        if (when.distance === 0)
            return when.time;
        const date = day(when.date, qsTr("MM/dd"));
        return when.time !== "" ? qsTr("%1, %2").arg(date).arg(when.time) : date;
    }

    // The rule of a series: "Every day, 18:00", "Mon, Wed and Fri, 18:30".
    function rule(rule) {
        const days = ruleDays(rule);
        return qsTr("%1, %2").arg(days.charAt(0).toUpperCase() + days.slice(1)).arg(rule.time);
    }
    function ruleDays(rule) {
        const every = rule.interval;
        switch (rule.frequency) {
        case "daily":
            return every === 1 ? qsTr("every day") : qsTr("every %n days", "", every);
        case "weekly":
            return every === 1 ? weekdays(rule.byWeekday) : qsTr("every %n weeks, %1", "", every).arg(weekdays(rule.byWeekday));
        case "monthly":
            return every === 1 ? qsTr("every month on day %1").arg(rule.byMonthDay) : qsTr("every %n months, day %1", "", every).arg(rule.byMonthDay);
        default:
            return qsTr("every year on %1").arg(day("2000-" + rule.byMonth + "-" + rule.byMonthDay, qsTr("MM/dd")));
        }
    }
    // The days of a bitmask (bit 0 is Sunday): "Mon, Wed and Fri".
    function weekdays(mask) {
        const names = [];
        for (let i = 0; i < 7; ++i)
            if (mask & (1 << i))
                names.push(Qt.locale().standaloneDayName(i, Locale.ShortFormat).replace(".", ""));
        return names.length < 2 ? names.join("") : qsTr("%1 and %2").arg(names.slice(0, -1).join(", ")).arg(names[names.length - 1]);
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
