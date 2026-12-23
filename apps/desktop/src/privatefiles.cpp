#include "privatefiles.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>

bool keepPrivate(const QString &file) {
    const QString folder = QFileInfo(file).absolutePath();
    if (!QDir().mkpath(folder))
        return false;
    const bool closed = QFile::setPermissions(folder, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    QFile handle(file);
    // Append makes an empty file when there is none and leaves what is there. QSettings keeps the
    // permissions of the file it replaces.
    if (!handle.open(QIODevice::WriteOnly | QIODevice::Append))
        return false;
    return handle.setPermissions(QFile::ReadOwner | QFile::WriteOwner) && closed;
}
