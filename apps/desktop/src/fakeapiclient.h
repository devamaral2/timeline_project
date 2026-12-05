#pragma once

#include <QHash>
#include <QTimer>
#include <QVariantMap>
#include <optional>

#include "apiclient.h"

// An in-memory server for the offscreen tests and `--demo`. Seed it with data,
// then drive it: hold replies to see a "loading" state, make the next call of a
// method fail, or expire the session. Every reply is delivered later from the
// event loop, like the real client's.
//
// A ticket adds its methods like this:
//
//   void FakeApiClient::tasksTracked(..., ApiCallback<QList<TaskItem>> done) {
//       answer<QList<TaskItem>>("tasksTracked", {{"actor", actor}}, std::move(done),
//                               [this] { return m_tasks; });
//   }
//
// with a `setTasks(...)` seeding method beside it. `calls()` records every call.
class FakeApiClient : public ApiClient {
    Q_OBJECT

public:
    explicit FakeApiClient(const QString &baseUrl = "http://fake.invalid", QObject *parent = nullptr);

    // ---- Seeding ----

    // The one account that can sign in.
    void setAccount(const UserInfo &user, const QString &password);
    void setProjects(const QList<Project> &projects) { m_projects = projects; }
    // Ticket 261: what GET /api/tasks/tracked answers (filtered by `actor`).
    void setTasks(const QList<TaskItem> &tasks) { m_tasks = tasks; }
    // Ticket 262: the blocks GET /api/tasks?from&to chooses from (those touching
    // the window, newest start first), the requests behind a task, the artifacts.
    void setAgendaBlocks(const QList<TaskItem> &blocks) { m_agenda = blocks; }
    void setTaskRequests(const QString &taskId, const QList<TaskRequestRef> &refs) { m_requests.insert(taskId, refs); }
    void setArtifacts(const QList<Artifact> &artifacts) { m_artifacts = artifacts; }

    // ---- Control ----

    // While held, replies queue up instead of arriving.
    void holdReplies(bool hold);
    int heldCount() const { return int(m_held.size()); }
    // The next `times` calls of `method` fail with `error` (-1: every call).
    void failNext(const QString &method, const ApiError &error, int times = 1);
    // What a refresh does: new tokens, handed to the renewal sink first.
    void simulateRenewal(const QString &access, const QString &refresh);
    // What a refused refresh does: the session is gone.
    void simulateExpiry();

    struct Call {
        QString method;
        QVariantMap args;
    };
    const QList<Call> &calls() const { return m_calls; }
    int callCount(const QString &method) const;

    // ---- ApiClient ----

    QString baseUrl() const override { return m_baseUrl; }
    void setBaseUrl(const QString &url) override { m_baseUrl = normaliseBaseUrl(url); }
    SessionRecord session() const override { return m_session; }
    void setSession(const SessionRecord &record) override { m_session = record; }

    void login(const QString &email, const QString &password, ApiCallback<SessionRecord> done) override;
    void me(ApiCallback<UserInfo> done) override;
    void logout(ApiCallback<Unit> done) override;
    void listProjects(ApiCallback<QList<Project>> done) override;
    void tasksTracked(const QString &actor, ApiCallback<QList<TaskItem>> done) override;
    void agendaBlocks(const QString &from, const QString &to, ApiCallback<QList<TaskItem>> done) override;
    void taskRequests(const QString &taskId, ApiCallback<QList<TaskRequestRef>> done) override;
    void artifacts(int limit, ApiCallback<QList<Artifact>> done) override;

protected:
    // Records the call, then answers with `make()` or with a failure set by
    // failNext(), honouring holdReplies().
    template <typename T>
    void answer(const QString &method, const QVariantMap &args, ApiCallback<T> done, std::function<T()> make) {
        respond<T>(method, args, std::move(done), [make = std::move(make)] { return ApiReply<T>{{}, make()}; });
    }
    // Like answer(), for a call that can fail by its own rules (bad password).
    template <typename T>
    void respond(const QString &method, const QVariantMap &args, ApiCallback<T> done,
                 std::function<ApiReply<T>()> make) {
        m_calls << Call{method, args};
        ApiReply<T> reply;
        if (const auto error = takeFailure(method))
            reply.error = *error;
        else
            reply = make();
        deliver([done = std::move(done), reply] { done(reply); });
    }

private:
    std::optional<ApiError> takeFailure(const QString &method);
    void deliver(std::function<void()> reply);

    QString m_baseUrl;
    SessionRecord m_session;
    UserInfo m_user;
    QString m_password;
    QList<Project> m_projects;
    QList<TaskItem> m_tasks;
    QList<TaskItem> m_agenda;
    QHash<QString, QList<TaskRequestRef>> m_requests;
    QList<Artifact> m_artifacts;
    QList<Call> m_calls;
    QHash<QString, QPair<ApiError, int>> m_failures;
    bool m_hold = false;
    QList<std::function<void()>> m_held;
    int m_tokens = 0;
};
