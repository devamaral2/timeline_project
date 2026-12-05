#include "fakeapiclient.h"

FakeApiClient::FakeApiClient(const QString &baseUrl, QObject *parent)
    : ApiClient(parent), m_baseUrl(normaliseBaseUrl(baseUrl)) {
    m_user = {"01FAKEUSER00000000000000", "admin@admin.com", "Admin"};
    m_password = "fake-password";
}

void FakeApiClient::setAccount(const UserInfo &user, const QString &password) {
    m_user = user;
    m_password = password;
}

void FakeApiClient::holdReplies(bool hold) {
    m_hold = hold;
    if (hold)
        return;
    const auto held = std::move(m_held);
    m_held.clear();
    for (const auto &reply : held)
        QTimer::singleShot(0, this, reply);
}

void FakeApiClient::failNext(const QString &method, const ApiError &error, int times) {
    m_failures.insert(method, {error, times});
}

int FakeApiClient::callCount(const QString &method) const {
    int count = 0;
    for (const Call &call : m_calls)
        count += call.method == method;
    return count;
}

std::optional<ApiError> FakeApiClient::takeFailure(const QString &method) {
    auto it = m_failures.find(method);
    if (it == m_failures.end())
        return std::nullopt;
    const ApiError error = it->first;
    if (it->second > 0 && --it->second == 0)
        m_failures.erase(it);
    return error;
}

void FakeApiClient::deliver(std::function<void()> reply) {
    if (m_hold)
        m_held << std::move(reply);
    else
        QTimer::singleShot(0, this, std::move(reply));
}

void FakeApiClient::simulateRenewal(const QString &access, const QString &refresh) {
    m_session.accessToken = access;
    m_session.refreshToken = refresh;
    if (m_renewalSink)
        m_renewalSink(m_session, [] {});
}

void FakeApiClient::simulateExpiry() {
    m_session = SessionRecord();
    emit sessionExpired();
}

void FakeApiClient::login(const QString &email, const QString &password, ApiCallback<SessionRecord> done) {
    // The password is never recorded.
    respond<SessionRecord>("login", {{"email", email}}, std::move(done), [this, email, password] {
        ApiReply<SessionRecord> reply;
        if (email != m_user.email || password != m_password) {
            reply.error = {ApiError::Unauthorized, 401, 0, {}};
            return reply;
        }
        ++m_tokens;
        reply.value = {"fake-access-" + QString::number(m_tokens), "fake-refresh-" + QString::number(m_tokens),
                       m_user.userId, m_user.email, m_user.name, m_baseUrl};
        m_session = reply.value;
        return reply;
    });
}

void FakeApiClient::me(ApiCallback<UserInfo> done) {
    answer<UserInfo>("me", {}, std::move(done), [this] { return m_user; });
}

void FakeApiClient::logout(ApiCallback<Unit> done) {
    m_session = SessionRecord();
    answer<Unit>("logout", {}, std::move(done), [] { return Unit(); });
}

void FakeApiClient::listProjects(ApiCallback<QList<Project>> done) {
    answer<QList<Project>>("listProjects", {}, std::move(done), [this] { return m_projects; });
}

void FakeApiClient::tasksTracked(const QString &actor, ApiCallback<QList<TaskItem>> done) {
    answer<QList<TaskItem>>("tasksTracked", {{"actor", actor}}, std::move(done), [this, actor] {
        QList<TaskItem> tasks;
        for (const TaskItem &task : m_tasks)
            if (actor.isEmpty() || task.actor == actor)
                tasks << task;
        return tasks;
    });
}
