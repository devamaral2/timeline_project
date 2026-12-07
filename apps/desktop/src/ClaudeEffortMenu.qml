import QtQuick

// The effort levels the model of a Claude Code Session supports, above the composer, the one
// in use marked. Choosing one is `chat.chooseClaudeEffort`.
ClaudeChoiceMenu {
    id: root

    readonly property var info: chat.claudeModelInfo

    signal chosen

    objectName: "claudeEffortMenu"
    choices: info.efforts.map(level => ({"value": level, "name": level, "description": "", "current": level === info.effort}))
    emptyText: qsTr("This model has no effort levels")
    listName: "claudeEffortList"
    loadingName: "claudeEffortEmpty"
    optionPrefix: "claudeEffortOption_"
    onPicked: value => {
        root.chosen();
        chat.chooseClaudeEffort(value);
    }
}
