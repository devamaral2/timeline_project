import QtQuick

// The models of a Claude Code Session (ticket 275), above the composer: the list the
// session announced, the one in use marked. Choosing one is `chat.chooseClaudeModel`.
ClaudeChoiceMenu {
    id: root

    signal chosen

    objectName: "claudeModelMenu"
    choices: chat.claudeModelInfo.models
    emptyText: qsTr("Loading the models of this session…")
    listName: "claudeModelList"
    loadingName: "claudeModelLoading"
    optionPrefix: "claudeModelOption_"
    onPicked: value => {
        root.chosen();
        chat.chooseClaudeModel(value);
    }
}
