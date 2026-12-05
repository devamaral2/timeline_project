#include "demo.h"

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

} // namespace Demo
