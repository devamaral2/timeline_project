#include "domain.h"

#include <QJsonArray>
#include <cmath>

QJsonObject SessionRecord::toJson() const {
    return {{"accessToken", accessToken}, {"refreshToken", refreshToken}, {"userId", userId},
            {"email", email},             {"name", name},                 {"baseUrl", baseUrl}};
}

SessionRecord SessionRecord::fromJson(const QJsonObject &object) {
    return {object.value("accessToken").toString(), object.value("refreshToken").toString(),
            object.value("userId").toString(),      object.value("email").toString(),
            object.value("name").toString(),        object.value("baseUrl").toString()};
}

bool SessionRecord::operator==(const SessionRecord &other) const {
    return accessToken == other.accessToken && refreshToken == other.refreshToken && userId == other.userId
           && email == other.email && name == other.name && baseUrl == other.baseUrl;
}

UserInfo UserInfo::fromJson(const QJsonObject &object) {
    return {object.value("userId").toString(), object.value("email").toString(), object.value("name").toString()};
}

int projectHueOf(const QJsonObject &project) {
    return project.value("hue").toInt(-1);
}

Project Project::fromJson(const QJsonObject &object) {
    return {object.value("id").toString(), object.value("name").toString(), object.value("personal").toBool(),
            object.value("glyph").toString(), projectHueOf(object)};
}

QVariantMap Project::toVariant() const {
    return {{"id", id}, {"name", name}, {"personal", personal}, {"glyph", glyph}, {"hue", hue}};
}

// ---- Chat: requests, turns and traces (ticket 263) ----

bool isOpenRequestStatus(const QString &status) {
    static const QStringList open = {"preparing", "queued", "starting", "running", "waiting", "awaiting_transcription"};
    return open.contains(status);
}

static QString str(const QJsonObject &object, const char *key) {
    return object.value(QLatin1String(key)).toString();
}

static QList<TraceField> fieldsOf(const QJsonValue &value) {
    QList<TraceField> fields;
    for (const QJsonValue &item : value.toArray())
        fields << TraceField{item.toObject().value("label").toString(), item.toObject().value("value").toString()};
    return fields;
}

static QVariantList fieldsVariant(const QList<TraceField> &fields) {
    QVariantList list;
    for (const TraceField &field : fields)
        list << QVariantMap{{"label", field.label}, {"value", field.value}};
    return list;
}

ModelChoice ModelChoice::fromJson(const QJsonObject &object) {
    return {str(object, "provider"), str(object, "model"), str(object, "effort"), object.value("fast").toBool(),
            object.value("ultracode").toBool()};
}

QJsonObject ModelChoice::toJson() const {
    QJsonObject object{{"provider", provider}, {"model", model}};
    if (!effort.isEmpty())
        object.insert("effort", effort);
    if (fast)
        object.insert("fast", true);
    if (ultracode)
        object.insert("ultracode", true);
    return object;
}

QVariantMap ModelChoice::toVariant() const {
    return {{"provider", provider}, {"model", model}, {"effort", effort}, {"fast", fast}, {"ultracode", ultracode}};
}

FreeUsage FreeUsage::fromJson(const QJsonObject &object) {
    return {str(object, "status"), str(object, "model"), object.value("limit").toInt(), object.value("remaining").toInt()};
}

static ModelConnection connectionFromJson(const QJsonObject &object) {
    ModelConnection connection;
    connection.provider = str(object, "provider");
    connection.name = str(object, "name");
    connection.model = str(object, "model");
    for (const QJsonValue &effort : object.value("efforts").toArray())
        connection.efforts << effort.toString();
    connection.fast = object.value("fast").toBool();
    connection.ultracode = object.value("ultracode").toBool();
    connection.providerDefault = object.value("providerDefault").toBool();
    return connection;
}

ModelOptions ModelOptions::fromJson(const QJsonObject &object) {
    ModelOptions options;
    for (const QJsonValue &value : object.value("companies").toArray()) {
        const QJsonObject company = value.toObject();
        ModelCompany parsed{str(company, "id"), str(company, "name"), {}};
        for (const QJsonValue &entry : company.value("models").toArray()) {
            CompanyModel model{str(entry.toObject(), "id"), str(entry.toObject(), "name"), {}};
            for (const QJsonValue &item : entry.toObject().value("connections").toArray())
                model.connections << connectionFromJson(item.toObject());
            parsed.models << model;
        }
        options.companies << parsed;
    }
    // A default the person saved and cannot use now stays on screen as it is: another provider is never put in its place in silence.
    const QJsonValue unavailable = object.value("unavailableDefault");
    options.defaults = ModelChoice::fromJson((unavailable.isObject() ? unavailable : object.value("default")).toObject());
    options.free = FreeUsage::fromJson(object.value("free").toObject());
    return options;
}

MachineModelInfo MachineModelInfo::fromJson(const QJsonObject &object) {
    MachineModelInfo model{str(object, "id"), str(object, "name"), str(object, "companyId"),
                           object.value("bytes").toInteger(), str(object, "fit"), str(object, "state")};
    if (object.value("downloadedBytes").isDouble())
        model.downloadedBytes = object.value("downloadedBytes").toInteger();
    return model;
}

MachineList MachineList::fromJson(const QJsonObject &object) {
    MachineList list;
    for (const QJsonValue &value : object.value("machines").toArray()) {
        const QJsonObject machine = value.toObject();
        MachineInfo parsed{str(machine, "id"), str(machine, "name"), machine.value("online").toBool(), {}};
        for (const QJsonValue &model : machine.value("models").toArray())
            parsed.models << MachineModelInfo::fromJson(model.toObject());
        list.machines << parsed;
    }
    for (const QJsonValue &value : object.value("catalog").toArray())
        list.catalog << MachineModelInfo::fromJson(value.toObject());
    return list;
}

QJsonObject MachineTurn::toJson() const {
    QJsonObject object{{"id", id}, {"modelId", modelId}, {"message", message}};
    if (!sessionId.isEmpty())
        object.insert("sessionId", sessionId);
    else if (!projectId.isEmpty())
        object.insert("projectId", projectId);
    if (allowSensitive)
        object.insert("allowSensitive", true);
    return object;
}

PersonAgents PersonAgents::fromJson(const QJsonObject &object) {
    PersonAgents parsed;
    const QJsonObject router = object.value("router").toObject();
    parsed.router = ModelChoice::fromJson(router.value("model").toObject());
    if (parsed.router.isValid())
        parsed.router.effort = "medium"; // the router has no level
    for (const QJsonValue &provider : router.value("providers").toArray())
        parsed.privateProviders << provider.toString();
    for (const QJsonValue &value : object.value("agents").toArray()) {
        const QJsonObject agent = value.toObject();
        parsed.agents << PersonAgent{str(agent, "id"), str(agent, "kind"), str(agent, "origin"), str(agent, "name"),
                                     str(agent, "icon"), str(agent, "when"),
                                     ModelChoice::fromJson(agent.value("model").toObject())};
    }
    return parsed;
}

TraceEntry TraceEntry::fromJson(const QJsonObject &object) {
    TraceEntry entry;
    entry.id = str(object, "id");
    entry.kind = str(object, "kind");
    entry.label = str(object, "label");
    entry.source = str(object, "source");
    entry.summary = str(object, "summary");
    entry.status = str(object, "status");
    entry.durationMs = object.contains("durationMs") ? qint64(object.value("durationMs").toDouble()) : -1;
    entry.fields = fieldsOf(object.value("fields"));
    for (const QJsonValue &value : object.value("sections").toArray()) {
        const QJsonObject section = value.toObject();
        entry.sections << TraceSection{str(section, "title"), str(section, "text"), section.value("code").toBool()};
    }
    return entry;
}

QVariantMap TraceEntry::toVariant() const {
    QVariantList sectionList;
    for (const TraceSection &section : sections)
        sectionList << QVariantMap{{"title", section.title}, {"text", section.text}, {"code", section.code}, {"diff", section.diff}};
    return {{"id", id},         {"kind", kind},
            {"label", label},   {"source", source},
            {"summary", summary}, {"status", status},
            {"durationMs", durationMs}, {"fields", fieldsVariant(fields)},
            {"sections", sectionList}};
}

TurnStep TurnStep::fromJson(const QJsonObject &object) {
    return {str(object, "id"), str(object, "agent"), str(object, "label"), str(object, "status")};
}

QVariantMap TurnStep::toVariant() const {
    return {{"id", id}, {"agent", agent}, {"label", label}, {"status", status}};
}

TurnEntity TurnEntity::fromJson(const QJsonObject &object) {
    return {str(object, "kind"), str(object, "id"), str(object, "name"), str(object, "artifactType"),
            str(object, "operation")};
}

QVariantMap TurnEntity::toVariant() const {
    return {{"kind", kind}, {"id", id}, {"name", name}, {"artifactType", artifactType}, {"operation", operation}};
}

AnsweredBy AnsweredBy::fromJson(const QJsonObject &object) {
    return {str(object, "provider"), str(object, "model")};
}

QVariantMap AnsweredBy::toVariant() const {
    return {{"provider", provider}, {"model", model}};
}

Turn Turn::fromJson(const QJsonObject &object) {
    Turn turn;
    turn.id = str(object, "id");
    turn.route = str(object, "route");
    turn.status = str(object, "status");
    turn.text = str(object, "text");
    turn.createdAt = str(object, "createdAt");
    turn.finishedAt = str(object, "finishedAt");
    turn.message = str(object, "message");
    turn.errorCode = str(object, "errorCode");
    turn.progress = str(object, "progress");
    for (const QJsonValue &value : object.value("steps").toArray())
        turn.steps << TurnStep::fromJson(value.toObject());
    for (const QJsonValue &value : object.value("entities").toArray())
        turn.entities << TurnEntity::fromJson(value.toObject());
    const QJsonObject trace = object.value("trace").toObject();
    turn.traceStatus = str(trace, "status");
    turn.traceDurationMs = trace.contains("durationMs") ? qint64(trace.value("durationMs").toDouble()) : -1;
    turn.traceFields = fieldsOf(trace.value("fields"));
    for (const QJsonValue &value : trace.value("entries").toArray())
        turn.traceEntries << TraceEntry::fromJson(value.toObject());
    turn.answeredBy = AnsweredBy::fromJson(object.value("answeredBy").toObject());
    turn.agentName = str(object.value("agent").toObject(), "name");
    return turn;
}

QVariantMap Turn::toVariant() const {
    QVariantList stepList;
    for (const TurnStep &step : steps)
        stepList << step.toVariant();
    QVariantList entityList;
    for (const TurnEntity &entity : entities)
        entityList << entity.toVariant();
    QVariantList entryList;
    for (const TraceEntry &entry : traceEntries)
        entryList << entry.toVariant();
    const QVariantMap trace{{"status", traceStatus},
                            {"durationMs", traceDurationMs},
                            {"fields", fieldsVariant(traceFields)},
                            {"entries", entryList}};
    // "Rastro · N passos": the trace's own entries, else the route's steps.
    const int count = traceEntries.isEmpty() ? int(steps.size()) : int(traceEntries.size());
    // Who is shown as the author: the model that answered.
    const QString author = answeredBy.model;
    return {{"id", id},
            {"route", route},
            {"status", status},
            {"text", text},
            {"message", message},
            {"errorCode", errorCode},
            {"progress", progress},
            {"open", isOpen()},
            {"steps", stepList},
            {"entities", entityList},
            {"trace", trace},
            {"traceCount", count},
            {"durationMs", traceDurationMs},
            {"answeredBy", answeredBy.toVariant()},
            {"author", author},
            {"agentName", agentName}};
}

RequestDto RequestDto::fromJson(const QJsonObject &object) {
    RequestDto request;
    // The Assistente route answers a send with just {"requestId"}.
    request.id = object.contains("id") ? str(object, "id") : str(object, "requestId");
    request.kind = str(object, "kind");
    request.route = str(object, "route");
    request.status = str(object, "status");
    request.title = str(object, "title");
    request.project = Project::fromJson(object.value("project").toObject());
    request.text = str(object, "text");
    request.message = str(object, "message");
    request.progress = str(object, "progress");
    request.model = ModelChoice::fromJson(object.value("model").toObject());
    request.turnId = str(object, "turnId");
    request.localSessionId = str(object, "localSessionId");
    request.localProgram = str(object.value("local").toObject(), "program");
    request.localModel = str(object.value("local").toObject(), "model");
    request.machineId = str(object.value("localMachine").toObject(), "id");
    request.machineOnline = object.value("localMachine").toObject().value("online").toBool();
    request.createdAt = str(object, "createdAt");
    request.updatedAt = str(object, "updatedAt");
    for (const QJsonValue &value : object.value("turns").toArray())
        request.turns << Turn::fromJson(value.toObject());
    return request;
}

QVariantMap RequestDto::toVariant() const {
    QVariantList turnList;
    for (const Turn &turn : turns)
        turnList << turn.toVariant();
    return {{"id", id},
            {"kind", kind},
            {"route", route},
            {"status", status},
            {"title", title},
            {"project", project.toVariant()},
            {"text", text},
            {"message", message},
            {"progress", progress},
            {"model", model.toVariant()},
            {"turnId", turnId},
            {"localSessionId", localSessionId},
            {"createdAt", createdAt},
            {"updatedAt", updatedAt},
            {"open", isOpen()},
            {"turns", turnList}};
}

ArtifactChoice ArtifactChoice::fromJson(const QJsonObject &object) {
    return {str(object, "id"), str(object, "name"), str(object, "type")};
}

QVariantMap ArtifactChoice::toVariant() const {
    return {{"id", id}, {"name", name}, {"type", type}};
}

// ---- Tasks (ticket 261) ----

TaskRecurrence TaskRecurrence::fromJson(const QJsonObject &object) {
    const QJsonObject rule = object.value("rule").toObject();
    TaskRecurrence recurrence;
    recurrence.id = str(object, "id");
    recurrence.occurrenceOn = str(object, "occurrenceOn");
    recurrence.detached = object.value("detached").toBool();
    recurrence.frequency = str(rule, "frequency");
    recurrence.interval = rule.value("interval").toInt(1);
    recurrence.byWeekday = rule.value("byWeekday").toInt();
    recurrence.byMonthDay = rule.value("byMonthDay").toInt();
    recurrence.byMonth = rule.value("byMonth").toInt();
    recurrence.timeOfDay = str(rule, "timeOfDay");
    return recurrence;
}

TaskItem TaskItem::fromJson(const QJsonObject &object) {
    const QJsonObject project = object.value("project").toObject();
    TaskItem task;
    task.id = str(object, "id");
    task.kind = str(object, "kind");
    task.status = str(object, "status");
    task.name = str(object, "name");
    task.projectId = str(project, "id");
    task.projectName = str(project, "name");
    task.personal = project.value("personal").toBool();
    task.projectGlyph = str(project, "glyph");
    task.projectHue = projectHueOf(project);
    task.startedAt = str(object, "startedAt");
    task.estimatedFinishAt = str(object, "estimatedFinishAt");
    task.priority = str(object, "priority");
    for (const QJsonValue &tag : object.value("tags").toArray())
        task.tags << tag.toString();
    task.longRunning = object.value("longRunning").toBool();
    task.parentTaskId = str(object, "parentTaskId");
    task.recurrence = TaskRecurrence::fromJson(object.value("recurrence").toObject());
    task.updatedAt = str(object, "updatedAt");
    return task;
}

// ---- Threads (ADR 0045) ----

QString threadStatusOf(const QString &status, const QString &phase) {
    // The same table the server uses for a request (apps/api, status-map.ts), kept finer where the app has a word for it.
    if (status == "awaiting_user")
        return "waiting";
    if (status == "running") {
        static const QStringList finer = {"preparing", "waiting", "awaiting_transcription", "completed", "failed", "cancelled", "interrupted"};
        return finer.contains(phase) ? phase : status;
    }
    if (status == "succeeded")
        return phase == "waiting" ? "waiting" : "completed";
    if (status == "failed")
        return phase == "interrupted" ? phase : status;
    if (status == "queued" && phase == "awaiting_transcription")
        return phase; // it waits for a service outside, with a drawing of its own
    return status; // queued, cancelled, or none
}

ThreadItem ThreadItem::fromJson(const QJsonObject &object) {
    const QJsonObject schedule = object.value("schedule").toObject();
    const QJsonObject lastRun = object.value("lastRun").toObject();
    ThreadItem thread;
    thread.id = str(object, "id");
    thread.kind = str(object, "kind");
    thread.title = str(object, "title");
    thread.situation = str(object, "situation");
    thread.status = threadStatusOf(str(object, "status"), str(object, "phase"));
    thread.projectId = str(object, "projectId");
    thread.localProgram = str(object.value("local").toObject(), "program");
    thread.scheduled = !schedule.isEmpty();
    thread.awaitingActivation = schedule.value("awaitingActivation").toBool();
    thread.startedAt = str(lastRun.isEmpty() ? object : lastRun, "createdAt");
    thread.updatedAt = str(object, "updatedAt");
    return thread;
}

// ---- Local chat (ticket 288, ADR 0032) ----

bool isFinalLocalStatus(const QString &status) {
    return status == "completed" || status == "failed" || status == "cancelled" || status == "interrupted";
}

bool LocalTurnReport::isFinal() const {
    return isFinalLocalStatus(status);
}

QJsonObject LocalTurnReport::toJson() const {
    QJsonObject object{{"id", id}, {"message", message}, {"status", status}};
    if (!answer.isEmpty())
        object.insert("answer", answer);
    if (!trace.isEmpty()) {
        QJsonArray items;
        for (const LocalTraceItem &item : trace) {
            QJsonObject entry{{"tool", item.tool}};
            if (!item.summary.isEmpty())
                entry.insert("summary", item.summary);
            items << entry;
        }
        object.insert("trace", items);
    }
    if (!model.isEmpty())
        object.insert("model", model);
    if (!effort.isEmpty())
        object.insert("effort", effort);
    QJsonObject usage;
    if (inputTokens >= 0)
        usage.insert("inputTokens", double(inputTokens));
    if (outputTokens >= 0)
        usage.insert("outputTokens", double(outputTokens));
    if (costUsd >= 0)
        usage.insert("costUsd", costUsd);
    if (!usage.isEmpty())
        object.insert("usage", usage);
    if (!startedAt.isEmpty())
        object.insert("startedAt", startedAt);
    if (!finishedAt.isEmpty())
        object.insert("finishedAt", finishedAt);
    return object;
}

LocalTurnReport LocalTurnReport::fromJson(const QJsonObject &object) {
    LocalTurnReport turn;
    turn.id = str(object, "id");
    turn.message = str(object, "message");
    turn.status = str(object, "status");
    turn.answer = str(object, "answer");
    for (const QJsonValue &value : object.value("trace").toArray())
        turn.trace << LocalTraceItem{str(value.toObject(), "tool"), str(value.toObject(), "summary")};
    turn.model = str(object, "model");
    turn.effort = str(object, "effort");
    const QJsonObject usage = object.value("usage").toObject();
    turn.inputTokens = usage.contains("inputTokens") ? qint64(usage.value("inputTokens").toDouble()) : -1;
    turn.outputTokens = usage.contains("outputTokens") ? qint64(usage.value("outputTokens").toDouble()) : -1;
    turn.costUsd = usage.contains("costUsd") ? usage.value("costUsd").toDouble() : -1;
    turn.startedAt = str(object, "startedAt");
    turn.finishedAt = str(object, "finishedAt");
    return turn;
}

QJsonObject LocalChatReport::toJson() const {
    QJsonObject object{{"program", program}};
    if (!projectId.isEmpty())
        object.insert("projectId", projectId);
    if (!title.isEmpty())
        object.insert("title", title);
    if (!machineId.isEmpty())
        object.insert("machineId", machineId);
    QJsonArray list;
    for (const LocalTurnReport &turn : turns)
        list << turn.toJson();
    object.insert("turns", list);
    return object;
}

LocalChatResult LocalChatResult::fromJson(const QJsonObject &object) {
    LocalChatResult result;
    result.taskId = str(object, "taskId");
    result.created = object.value("created").toBool();
    for (const QJsonValue &value : object.value("turns").toArray())
        result.turns << Turn{str(value.toObject(), "id"), str(value.toObject(), "status")};
    return result;
}

QJsonObject MachineProgramReport::toJson() const {
    return QJsonObject{{"program", program},
                       {"state", state},
                       {"version", version.isEmpty() ? QJsonValue(QJsonValue::Null) : QJsonValue(version)}};
}

QJsonObject MachineModelReport::toJson() const {
    return QJsonObject{{"id", id},
                       {"name", name},
                       {"company", company},
                       {"companyId", companyId},
                       {"bytes", bytes},
                       {"fit", fit},
                       {"state", state},
                       {"downloadedBytes", downloadedBytes < 0 ? QJsonValue(QJsonValue::Null) : QJsonValue(downloadedBytes)},
                       {"failure", failure.isEmpty() ? QJsonValue(QJsonValue::Null) : QJsonValue(failure)}};
}

QJsonObject MachineReport::toJson() const {
    QJsonArray list;
    for (const MachineProgramReport &program : programs)
        list << program.toJson();
    QJsonArray modelList;
    for (const MachineModelReport &model : models)
        modelList << model.toJson();
    QJsonObject body{{"name", name},          {"os", os},
                     {"appVersion", appVersion}, {"programs", list},
                     {"models", modelList},   {"handledRequestId", handledRequestId}};
    if (linkedProjectIds)
        body.insert("linkedProjectIds", QJsonArray::fromStringList(*linkedProjectIds));
    return body;
}

QJsonObject MachineModelSpec::toJson() const {
    QJsonObject source{{"kind", kind}};
    if (kind == QLatin1String("ollama")) {
        source.insert("name", ollamaName);
        source.insert("tag", ollamaTag);
    } else {
        source.insert("repository", repository);
        source.insert("revision", revision);
        source.insert("file", file);
    }
    return QJsonObject{{"id", id},   {"name", name},     {"company", company}, {"companyId", companyId},
                       {"bytes", bytes}, {"sha256", sha256}, {"source", source}};
}

MachineModelSpec MachineModelSpec::fromJson(const QJsonObject &object) {
    // A part that is not a string is an empty one, never its text form.
    auto text = [](const QJsonObject &from, const char *key) {
        const QJsonValue value = from.value(QLatin1String(key));
        return value.isString() ? value.toString() : QString();
    };
    MachineModelSpec spec;
    spec.id = text(object, "id");
    spec.name = text(object, "name");
    spec.company = text(object, "company");
    spec.companyId = text(object, "companyId");
    spec.sha256 = text(object, "sha256");
    // Only a whole number is a size.
    const QJsonValue bytes = object.value("bytes");
    if (bytes.isDouble() && bytes.toDouble() == std::floor(bytes.toDouble()) && std::abs(bytes.toDouble()) < 9e15)
        spec.bytes = qint64(bytes.toDouble());
    const QJsonObject source = object.value("source").toObject();
    spec.kind = text(source, "kind");
    spec.repository = text(source, "repository");
    spec.revision = text(source, "revision");
    spec.file = text(source, "file");
    spec.ollamaName = text(source, "name");
    spec.ollamaTag = text(source, "tag");
    return spec;
}

MachineReportResult MachineReportResult::fromJson(const QJsonObject &object) {
    const QJsonObject machine = object.value("machine").toObject();
    MachineReportResult result{str(machine, "id"), machine.value("online").toBool(), {}};
    for (const QJsonValue &value : object.value("requests").toArray()) {
        const QJsonObject request = value.toObject();
        MachineModelRequest asked{request.value("id").toInteger(), str(request, "modelId"), str(request, "action")};
        if (request.value("model").isObject())
            asked.model = MachineModelSpec::fromJson(request.value("model").toObject());
        result.requests << asked;
    }
    return result;
}

MachineOrder MachineOrder::fromJson(const QJsonObject &object) {
    MachineOrder order;
    if (object.value("id").isString())
        order.requestId = str(object, "id");
    else
        order.id = object.value("id").toInteger();
    order.kind = str(object, "kind");
    order.path = str(object, "path");
    order.replace = object.value("replace").toBool();
    order.turnId = str(object, "turnId");
    order.sessionId = str(object, "sessionId");
    order.modelId = str(object, "modelId");
    order.message = str(object, "message");
    order.projectId = str(object, "projectId");
    order.resume = object.value("resume").toBool();
    return order;
}

static QJsonValue idOrNull(const QString &id) {
    return id.isEmpty() ? QJsonValue(QJsonValue::Null) : QJsonValue(id);
}

QJsonObject MachineFolderAnswer::Folder::toJson() const {
    return {{"name", name}, {"repository", repository}, {"projectId", idOrNull(projectId)}};
}

QJsonObject MachineFolderAnswer::toJson() const {
    if (result == QLatin1String("refused"))
        return {{"result", result}, {"reason", reason}};
    if (result != QLatin1String("folders"))
        return {{"result", result}};
    QJsonArray list;
    for (const Folder &folder : folders)
        list << folder.toJson();
    return {{"result", result}, {"repository", repository}, {"projectId", idOrNull(projectId)}, {"folders", list}, {"truncated", truncated}};
}

MachineOrderAcceptance MachineOrderAcceptance::fromJson(const QJsonObject &object) {
    return {object.value("accepted").toBool(), str(object, "reason")};
}

TaskRequestRef TaskRequestRef::fromJson(const QJsonObject &object) {
    return {object.value("id").toString(), object.value("name").toString(), object.value("kind").toString()};
}

Artifact Artifact::fromJson(const QJsonObject &object) {
    const QJsonObject project = object.value("project").toObject();
    Artifact artifact;
    artifact.id = object.value("id").toString();
    artifact.name = object.value("name").toString();
    artifact.type = object.value("type").toString();
    artifact.body = object.value("data").toObject().value("body").toString();
    artifact.projectName = project.value("name").toString();
    artifact.personal = project.value("personal").toBool();
    artifact.projectGlyph = project.value("glyph").toString();
    artifact.projectHue = projectHueOf(project);
    const QJsonObject view = object.value("view").toObject();
    artifact.viewBlocks = view.value("blocks").toArray().toVariantList();
    artifact.viewHue = view.value("hue").toDouble(-1);
    return artifact;
}

// ---- Right bar (ticket 264) ----

ProjectMove ProjectMove::fromJson(const QJsonObject &object) {
    ProjectMove move;
    move.moved = object.value("moved").toBool();
    move.project = Project::fromJson(object.value("project").toObject());
    for (const QJsonValue &value : object.value("projects").toArray())
        move.projects << Project::fromJson(value.toObject());
    move.message = object.value("message").toString();
    return move;
}

ProjectDetails ProjectDetails::fromJson(const QJsonObject &object) {
    ProjectDetails details;
    details.project = Project::fromJson(object);
    details.description = object.value("description").toString();
    const QJsonObject tasks = object.value("tasks").toObject();
    for (const QJsonValue &value : tasks.value("items").toArray())
        details.tasks << TaskItem::fromJson(value.toObject());
    details.tasksTotal = tasks.contains("total") ? tasks.value("total").toInt() : int(details.tasks.size());
    const QJsonObject artifacts = object.value("artifacts").toObject();
    for (const QJsonValue &value : artifacts.value("items").toArray())
        details.artifacts << Artifact::fromJson(value.toObject());
    details.artifactsTotal = artifacts.contains("total") ? artifacts.value("total").toInt() : int(details.artifacts.size());
    return details;
}

QVariantMap ProjectDetails::toVariant() const {
    QVariantList taskList;
    for (const TaskItem &task : tasks)
        taskList << QVariantMap{{"id", task.id}, {"name", task.name}, {"kind", task.kind},
                                {"status", task.status}};
    QVariantList artifactList;
    for (const Artifact &artifact : artifacts)
        artifactList << QVariantMap{{"id", artifact.id}, {"name", artifact.name}, {"type", artifact.type}};
    return {{"id", project.id},
            {"name", project.name},
            {"personal", project.personal},
            {"description", description},
            {"tasks", taskList},
            {"tasksTotal", tasksTotal},
            {"artifacts", artifactList},
            {"artifactsTotal", artifactsTotal}};
}
