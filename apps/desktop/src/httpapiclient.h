#pragma once

#include <QJsonDocument>
#include <QNetworkAccessManager>
#include <memory>

#include "apiclient.h"

// The real client: bearer tokens straight from the auth gateway, which also
// proxies /api/*. A 401 renews the pair once for everybody waiting (a refresh
// token dies the moment it is used, so two refreshes in a row sign the user
// out) and retries the call once.
class HttpApiClient : public ApiClient {
    Q_OBJECT

public:
    explicit HttpApiClient(const QString &baseUrl, QObject *parent = nullptr);

    QString baseUrl() const override { return m_baseUrl; }
    void setBaseUrl(const QString &url) override { m_baseUrl = normaliseBaseUrl(url); }
    SessionRecord session() const override { return m_session; }
    void setSession(const SessionRecord &record) override { m_session = record; }

    void login(const QString &email, const QString &password, ApiCallback<SessionRecord> done) override;
    void me(ApiCallback<UserInfo> done) override;
    void logout(ApiCallback<Unit> done) override;
    void listProjects(ApiCallback<QList<Project>> done) override;
    void listThreads(ApiCallback<QList<ThreadItem>> done) override;
    void setThreadSituation(const QString &id, const QString &situation, ApiCallback<Unit> done) override;
    void trackedTasks(ApiCallback<QList<TaskItem>> done) override;
    void agendaBlocks(const QString &from, const QString &to, ApiCallback<QList<TaskItem>> done) override;
    void taskRequests(const QString &taskId, ApiCallback<QList<TaskRequestRef>> done) override;
    void artifacts(int limit, ApiCallback<QList<Artifact>> done) override;

    void sendRequest(const SendRequest &request, ApiCallback<RequestDto> done) override;
    void getRequest(const QString &id, ApiCallback<RequestDto> done) override;
    void cancelRequest(const QString &id, ApiCallback<RequestDto> done) override;
    void modelOptions(ApiCallback<ModelOptions> done) override;
    void listArtifactChoices(ApiCallback<QList<ArtifactChoice>> done) override;
    void freeUsage(ApiCallback<FreeUsage> done) override;
    void requestTranscription(const QString &url, ApiCallback<TranscriptionRequest> done) override;
    void personAgents(ApiCallback<PersonAgents> done) override;
    void setAgentModel(const QString &agentId, const ModelChoice &model, ApiCallback<Unit> done) override;
    void setRouterModel(const ModelChoice &model, ApiCallback<Unit> done) override;

    void projectDetails(const QString &id, int taskLimit, int artifactLimit, ApiCallback<ProjectDetails> done) override;
    void moveConversationProject(const QString &requestId, const QString &project, ApiCallback<ProjectMove> done) override;
    void artifact(const QString &id, ApiCallback<Artifact> done) override;
    void createProject(const QString &name, ApiCallback<Project> done) override;
    void reportLocalChat(const QString &sessionId, const LocalChatReport &report,
                         ApiCallback<LocalChatResult> done) override;
    void reportMachine(const QString &machineId, const MachineReport &report,
                       ApiCallback<MachineReportResult> done) override;
    void pollMachineOrders(const QString &machineId, ApiCallback<QList<MachineOrder>> done) override;
    void claimGeneration(const QString &machineId, const QString &id, ApiCallback<MachineGenerationJob> done) override;
    void sendGenerationOutput(const QString &machineId, const QString &id, const MachineGenerationOutput &output,
                              ApiCallback<MachineGenerationReceipt> done) override;
    void answerMachineFolder(const QString &machineId, const QString &requestId, const MachineFolderAnswer &answer,
                             ApiCallback<Unit> done) override;
    void markCatalog(const QString &version, ApiCallback<MarkCatalogAnswer> done) override;

protected:
    // What an authenticated call hands back before a method parses it. Methods
    // added by later tickets are one `call(...)` plus a few lines of parsing.
    struct Result {
        ApiError error;
        QJsonDocument json;
        QByteArray body; // the reply as it came, for the one that is not JSON (the orders' event stream)
    };
    // `body` is sent as JSON when it is not null (an empty object counts);
    // `ifNoneMatch`, when given, makes the read conditional; `timeoutMs` is how long the call may take
    // (the long poll of the orders waits longer than any other).
    void call(const QByteArray &method, const QString &path, const QJsonValue &body,
              std::function<void(const Result &)> done, const QByteArray &ifNoneMatch = {}, int timeoutMs = kCallTimeoutMs);
    static constexpr int kCallTimeoutMs = 15000;
    // The orders' poll waits about 25 s on the server; its own ceiling leaves room for the answer to come.
    static constexpr int kOrdersTimeoutMs = 40000;

private:
    void threadPages(const QStringList &situations, const QList<ThreadItem> &collected,
                     ApiCallback<QList<ThreadItem>> done);
    void agendaPage(const QString &from, const QString &to, const QString &cursor, int page,
                    std::shared_ptr<QList<TaskItem>> collected, ApiCallback<QList<TaskItem>> done);
    struct Raw {
        int status = 0;
        QByteArray body;
        QByteArray retryAfter;
        bool network = false;
        QString message;
    };
    void send(const QByteArray &method, const QString &path, const QJsonValue &body, const QString &token,
              std::function<void(const Raw &)> done, const QByteArray &ifNoneMatch = {}, int timeoutMs = kCallTimeoutMs);
    void authed(const QByteArray &method, const QString &path, const QJsonValue &body, int attempt,
                std::function<void(const Result &)> done, const QByteArray &ifNoneMatch, int timeoutMs);
    void renew(const QString &rejectedToken, std::function<void(const ApiError &)> done);
    void finishRefresh(const ApiError &error);
    static ApiError errorFor(const Raw &raw);
    static Result resultFor(const Raw &raw);

    QNetworkAccessManager m_net;
    QString m_baseUrl;
    SessionRecord m_session;
    bool m_refreshing = false;
    QList<std::function<void(const ApiError &)>> m_waiting;
};
