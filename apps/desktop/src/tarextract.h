#pragma once

#include <QString>

// Opens the llama.cpp package safely (spec #524, ticket #531, ADR 0091). The package is a `.tar.gz` from GitHub that was already
// checked against a sha256 pinned in the code, so this is a second line: it never trusts a name, a link or a size in the archive.
//
// Nothing here runs a program (no `tar`, no `gzip`): the deflate stream is read by `gunzipToFile` and the tar by `extract`. Both write
// only inside a folder this code makes itself, 0700, that did not exist before.
//
// What `extract` refuses (the whole package: the caller deletes the folder):
//  - a name that is empty, absolute, has a `..` or an empty part, or is not under the one folder the package must be in;
//  - anything but a plain file, a folder and a symbolic link (hard links, devices, pipes, GNU long names);
//  - a link that is absolute, or whose target, taken from the folder the link is in, leaves the extraction folder;
//  - a path that goes through a link (it is checked on disk at every entry, not guessed), a name that is there already;
//  - more entries or bytes than the limits, a size that is not a number, an archive that ends early or whose checksums are wrong.
// Files are made with `O_EXCL | O_NOFOLLOW`, 0700 when the archive says executable, else 0600; set-user-id and the like are dropped.
struct TarLimits {
    int maxEntries = 2000;
    qint64 maxEntryBytes = 1024LL * 1024 * 1024;
    qint64 maxTotalBytes = 2048LL * 1024 * 1024;
};

struct TarResult {
    bool ok = false;
    // What was wrong, in words for a log (never shown to the person, never a path of theirs).
    QString error;
    int entries = 0;
    qint64 bytes = 0;
};

namespace TarExtract {

// `archive` (a tar, or a tar in gzip: told by its first bytes) into `root`, which must not exist yet and is made 0700. Every entry must
// be under `top` (the package's one folder, "llama-b13368"). On any failure what was written stays: the caller removes `root`.
TarResult extract(const QString &archive, const QString &root, const QString &top, const TarLimits &limits = {});
// The gzip file `gz` (one member, nothing after it) into `out`, never more than `maxBytes`. `error` says why when false.
bool gunzipToFile(const QString &gz, const QString &out, qint64 maxBytes, QString *error);

} // namespace TarExtract
