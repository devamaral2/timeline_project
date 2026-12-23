#pragma once

#include <QString>

// Makes `file`, one the app keeps (settings, cached catalog), readable by the user alone: its folder
// 0700 and the file 0600, creating either when it is not there and closing those that already were.
// Only for a folder of the app's own: the whole folder is closed. False when it could not.
//
// Not a umask: the programs the app starts (`claude`, git, the terminal) would inherit it and write
// 0600 files into the user's repositories.
bool keepPrivate(const QString &file);
