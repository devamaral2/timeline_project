#include "gitignore.h"

GitIgnore::GitIgnore(const QString &text) {
    const QStringList lines = text.split('\n');
    for (QString line : lines) {
        if (line.endsWith('\r'))
            line.chop(1);
        // Trailing spaces do not count unless escaped.
        while (line.endsWith(' ') && !line.endsWith("\\ "))
            line.chop(1);
        if (line.isEmpty() || line.startsWith('#'))
            continue;
        Rule rule;
        if (line.startsWith('!')) {
            rule.negated = true;
            line.remove(0, 1);
        } else if (line.startsWith("\\!") || line.startsWith("\\#")) {
            line.remove(0, 1);
        }
        if (line.endsWith('/')) {
            rule.dirOnly = true;
            line.chop(1);
        }
        if (line.isEmpty())
            continue;
        // A slash at the start or inside ties the pattern to the folder; otherwise it matches
        // a name at any depth.
        const bool anchored = line.contains('/');
        if (line.startsWith('/'))
            line.remove(0, 1);
        const QString body = toRegex(line);
        rule.pattern = QRegularExpression(anchored ? "^" + body + "$" : "^(?:.*/)?" + body + "$");
        if (rule.pattern.isValid())
            m_rules << rule;
    }
}

QString GitIgnore::toRegex(const QString &glob) {
    QString out;
    const int size = int(glob.size());
    for (int i = 0; i < size; ++i) {
        const QChar ch = glob.at(i);
        if (ch == '*') {
            if (i + 1 < size && glob.at(i + 1) == '*') {
                const bool atStart = i == 0 || glob.at(i - 1) == '/';
                int next = i + 2;
                if (atStart && next < size && glob.at(next) == '/') {
                    out += "(?:.*/)?"; // `**/`: any folders, or none
                    i = next;
                } else {
                    out += ".*"; // a trailing `/**`, or `**` inside a name
                    i = next - 1;
                }
            } else {
                out += "[^/]*";
            }
        } else if (ch == '?') {
            out += "[^/]";
        } else if (ch == '[') {
            const int close = int(glob.indexOf(']', i + 2));
            if (close < 0) {
                out += "\\[";
                continue;
            }
            QString set = glob.mid(i + 1, close - i - 1);
            if (set.startsWith('!'))
                set[0] = '^';
            out += '[' + set.replace("\\", "\\\\") + ']';
            i = close;
        } else if (ch == '\\' && i + 1 < size) {
            out += QRegularExpression::escape(glob.at(++i));
        } else {
            out += QRegularExpression::escape(ch);
        }
    }
    return out;
}

bool GitIgnore::ignores(const QString &relativePath, bool isDir) const {
    bool ignored = false;
    for (const Rule &rule : m_rules) {
        if (rule.dirOnly && !isDir)
            continue;
        if (rule.pattern.match(relativePath).hasMatch())
            ignored = !rule.negated;
    }
    return ignored;
}
