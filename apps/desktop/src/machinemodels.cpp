#include "machinemodels.h"

#include "localmodels.h"
#include "modellibrary.h"

MachineModels::MachineModels(ModelLibrary *library, QObject *parent) : QObject(parent), m_library(library) {
    m_last = withoutProgress();
    m_look.setSingleShot(true);
    m_look.setInterval(250);
    connect(&m_look, &QTimer::timeout, this, &MachineModels::look);
    connect(m_library, &ModelLibrary::changed, this, [this] {
        if (!m_look.isActive())
            m_look.start();
    });
}

MachineModelReport MachineModels::reportOf(const QVariantMap &row, bool installing) {
    MachineModelReport model;
    model.id = row.value("id").toString();
    model.name = row.value("name").toString();
    model.company = row.value("company").toString();
    model.companyId = row.value("companyId").toString();
    model.bytes = row.value("bytes").toLongLong();
    model.fit = row.value("fits").toString();
    const QString state = row.value("state").toString();
    const QString notice = row.value("notice").toString();
    const QString error = row.value("error").toString();
    if (state == "ready") {
        model.state = QStringLiteral("ready");
        return model;
    }
    const bool refused = row.value("waitsProgram").toBool() && !installing;
    if (state == "downloading" || state == "verifying" || (state == "queued" && !refused)) {
        model.state = QStringLiteral("downloading");
        model.downloadedBytes = qBound<qint64>(0, row.value("downloadedBytes").toLongLong(), model.bytes);
        return model;
    }
    model.state = QStringLiteral("available"); // a piece on the disk with nothing running too: asking again goes on from it
    if (refused)
        model.failure = QStringLiteral("needs_program");
    else if (notice == "doesNotFit")
        model.failure = QStringLiteral("does_not_fit");
    else if (notice == "noSpace" || error == "space" || error == "diskFull")
        model.failure = QStringLiteral("no_space");
    else if (state == "failed")
        model.failure = QStringLiteral("failed");
    return model;
}

QList<MachineModelReport> MachineModels::report() const {
    const QString program = m_library->program().value("state").toString();
    const bool installing = program == "downloading" || program == "checking" || program == "unpacking";
    QList<MachineModelReport> out;
    for (const QVariant &row : m_library->models()) {
        if (out.size() >= LocalModels::kMaxModels) // what the API takes of one report
            break;
        MachineModelReport model = reportOf(row.toMap(), installing);
        if (model.state != QLatin1String("ready"))
            m_inUse.remove(model.id); // it is gone, or going, so the refusal is no more
        else if (m_inUse.contains(model.id))
            model.failure = QStringLiteral("in_use");
        out << model;
    }
    return out;
}

void MachineModels::fulfil(const MachineModelRequest &request) {
    const QString &id = request.modelId;
    if (request.action == "download") {
        m_inUse.remove(id); // asked for again: the refusal of the delete is old news
        if (LocalModels::inCatalog(id) || !request.model)
            m_library->download(id); // a model that was remembered before needs no spec; an unknown one answers `Unknown`
        else
            m_library->download(id, *request.model);
    } else if (request.action == "stop") {
        m_library->stop(id);
    } else if (request.action == "delete") {
        switch (m_library->remove(id)) {
        case ModelLibrary::Removal::InUse:
            m_inUse.insert(id);
            break;
        case ModelLibrary::Removal::Removed:
            m_inUse.remove(id);
            break;
        case ModelLibrary::Removal::Failed:
        case ModelLibrary::Removal::Unknown:
            break;
        }
    }
    look(); // an `in_use` is no change of the library, and the person waits to see it
}

QList<MachineModelReport> MachineModels::withoutProgress() const {
    QList<MachineModelReport> models = report();
    for (MachineModelReport &model : models)
        model.downloadedBytes = -1;
    return models;
}

void MachineModels::look() {
    const QList<MachineModelReport> now = withoutProgress();
    if (now == m_last)
        return;
    m_last = now;
    emit moved();
}
