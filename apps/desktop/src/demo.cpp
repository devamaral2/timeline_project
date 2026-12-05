#include "demo.h"

#include <QMap>
#include <QTimer>

namespace Demo {

const char *const kUrl = "http://demo.candeia.invalid";

void seed(FakeApiClient &api, MemorySessionStore &store) {
    const UserInfo user{"01DEMOUSER000000000000000", "demo@candeia.app", "Demo"};
    api.setAccount(user, "demo");
    api.setProjects({
        {"01DEMOPROJECT0000000000001", "diario", true},
        {"01DEMOPROJECT0000000000002", "timeline_project", false},
        {"01DEMOPROJECT0000000000003", "omarchy-notes", false},
        {"01DEMOPROJECT0000000000004", "casa", false},
    });
    store.put({"demo-access", "demo-refresh", user.userId, user.email, user.name, api.baseUrl()});
}


const char *const kReposRoot = "/demo/projects";
const char *const kConversationId = "01DEMOCONVERSATION00000001";
const char *const kConversationProject = "timeline_project";

namespace {

struct DemoCommit {
    const char *hash;
    const char *author;
    qint64 time;
    const char *subject;
    const char *body;
};

struct DemoWorktree {
    QString path;
    QString branch;
    int count;
    QList<DemoCommit> commits;
    bool modules, database, servers;
    QString slug;
};

QList<DemoWorktree> worktreesOf(const QString &repo) {
    const qint64 now = 1795000000;
    return {
        {repo, "main", 6,
         {{"4f1c9d2e8a7b", "Rafa", now - 3600 * 5, "Merge the agenda day summary", "Shows the next block first."},
          {"b82e0a13c9d4", "Rafa", now - 3600 * 26, "Keep the sidebar mode between runs", ""},
          {"91d3f7a0b6c2", "Rafa", now - 3600 * 50, "Fix the Drive upload retry", "The second attempt reused a spent token."},
          {"0c7a45e1f3b8", "Rafa", now - 3600 * 74, "Add the artifact snippet to the list row", ""},
          {"e5b60d8c2a91", "Rafa", now - 3600 * 120, "Group tasks by project colour", "Same hash rule as web and Android."},
          {"3a9f1b7d4e60", "Rafa", now - 3600 * 190, "Bump the Node toolchain", ""}},
         true, true, true, "main"},
        {repo + "/.worktrees/agenda-redesign", "feat/agenda-redesign", 3,
         {{"d4e8a1c6f290", "Rafa", now - 1800, "Draw the current block with a brand rail", "Matches the Harmonia exploration."},
          {"7b0c93e5a1d8", "Rafa", now - 3600 * 3, "Read the day from the agenda endpoint", ""},
          {"a1f6d2c8e473", "Rafa", now - 3600 * 7, "Start the agenda redesign branch", "Empty state first, rows next."}},
         true, true, true, "agenda-redesign"},
        {repo + "/.worktrees/fix-sync", "fix/sync-retry", 1,
         {{"5c2e7f9a0b31", "Rafa", now - 3600 * 30, "Retry the sync once after a refresh", ""}},
         false, false, false, "fix-sync"},
    };
}

QString log() {
    QString text;
    const QStringList lines = {
        "@repo/sqlite:build: cache hit, replaying logs",
        "@repo/contracts:build: cache miss, executing",
        "@repo/theme:build: cache hit, replaying logs",
        "@repo/api:dev: $ tsx watch src/main.ts",
        "@repo/auth:dev: $ tsx watch src/main.ts",
        "@repo/web:dev:   VITE v6.0.3  ready in 812 ms",
        "@repo/web:dev:   Local:   http://localhost:3010/",
        "@repo/api:dev: listening on 127.0.0.1:3011",
        "@repo/auth:dev: listening on 127.0.0.1:3012",
        "@repo/web:dev: [vite] hmr update /src/components/agenda/Block.tsx",
        "@repo/web:dev: [vite] hmr update /src/components/agenda/Day.tsx",
        "@repo/api:dev: GET /api/agenda/day 200 14ms",
        "@repo/api:dev: GET /api/tasks/tracked 200 9ms",
        "@repo/web:dev: [vite] page reload src/styles/globals.css",
        "@repo/api:dev: GET /api/agenda/day 200 11ms",
    };
    for (int round = 0; round < 3; ++round)
        for (const QString &line : lines)
            text += line + "\n";
    return text;
}

const QString record(const DemoCommit &commit) {
    return QString(commit.hash) + QChar(0x1f) + commit.author + QChar(0x1f) + QString::number(commit.time) + QChar(0x1f)
           + commit.subject + QChar(0x1f) + commit.body + QChar(0x1e) + "\n";
}

} // namespace

void seedRunner(FakeLocalRunner &runner) {
    const QString root = kReposRoot;
    for (const char *project : {"timeline_project", "omarchy-notes", "casa"}) {
        const QString repo = root + "/" + project;
        runner.setDir(repo, {});
        runner.setExists(repo + "/.git");
        for (const DemoWorktree &worktree : worktreesOf(repo)) {
            if (worktree.modules)
                runner.setDir(worktree.path + "/node_modules", {});
            if (worktree.database)
                runner.setFile(worktree.path + "/.data/api.sqlite", "");
            if (worktree.servers) {
                runner.setFile(worktree.path + "/.agents/runtime/dev.pid", "4242\n");
                runner.setFile(worktree.path + "/.agents/runtime/dev.log", log());
            }
            runner.setFile(worktree.path + "/.env.local", "WORKTREE_SLUG=" + worktree.slug + "\n");
        }
    }
    runner.setExists("/proc/4242");
    runner.setHandler([](const QString &, const QStringList &args, const QString &) {
        ProcessResult result;
        result.exitCode = 1;
        if (args.size() < 3 || args[0] != "-C")
            return result;
        const QString path = args[1];
        const QString repo = path.contains("/.worktrees/") ? path.left(path.indexOf("/.worktrees/")) : path;
        const QList<DemoWorktree> all = worktreesOf(repo);
        const DemoWorktree *current = nullptr;
        for (const DemoWorktree &worktree : all)
            if (worktree.path == path)
                current = &worktree;
        const QString verb = args[2];
        result.exitCode = 0;
        if (verb == "worktree") {
            for (const DemoWorktree &worktree : all)
                result.out += "worktree " + worktree.path + "\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/"
                              + worktree.branch + "\n\n";
        } else if (verb == "rev-parse") {
            result.exitCode = args.last() == "refs/remotes/origin/main" ? 0 : 1;
        } else if (verb == "rev-list" && current) {
            result.out = QString::number(current->count) + "\n";
        } else if (verb == "log" && current) {
            for (const DemoCommit &commit : current->commits)
                result.out += record(commit);
        } else {
            result.exitCode = 1;
        }
        return result;
    });
}

void probe(const QUrl &url, std::function<void(bool)> done) {
    QTimer::singleShot(0, [done = std::move(done), answers = url.host() == "main.braid.local"] { done(answers); });
}

} // namespace Demo
