//! Darner's settings files: `key = value` lines, some under `[section]` headers. A change replaces its one line; comments and every other line stay.
use std::fs;
use std::io::{self, Write};
use std::path::Path;

/// A line's key and value without its comment, if it is a `key = value` line.
fn entry(line: &str) -> Option<(&str, &str)> {
    let t = line.trim();
    if t.is_empty() || t.starts_with([';', '#', '[']) {
        return None;
    }
    let (key, value) = t.split_once('=')?;
    Some((key.trim(), value.split([';', '#']).next().unwrap_or("").trim()))
}

/// The file's keys and values; of a key that is there twice the last one counts.
pub fn entries(text: &str) -> Vec<(String, String)> {
    let mut all: Vec<(String, String)> = Vec::new();
    for (k, v) in text.trim_start_matches('\u{feff}').lines().filter_map(entry) {
        all.retain(|(old, _)| old != k);
        all.push((k.into(), v.into()));
    }
    all
}

/// `text` with `key = value`; without a value the key's lines go. A new key goes to the end of its section.
pub fn set(text: &str, section: Option<&str>, key: &str, value: Option<&str>) -> String {
    let (bom, body) = text.strip_prefix('\u{feff}').map_or(("", text), |b| ("\u{feff}", b));
    let eol = if body.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = body.lines().map(str::to_owned).collect();
    let is = |l: &String| entry(l).is_some_and(|(k, _)| k.eq_ignore_ascii_case(key));
    match (value, lines.iter().rposition(is)) {
        (None, _) => lines.retain(|l| !is(l)),
        (Some(v), Some(i)) => {
            let comment = lines[i].split_once('=').and_then(|(_, r)| r.find([';', '#']).map(|at| format!(" {}", r[at..].trim_end())));
            lines[i] = format!("{key} = {v}{}", comment.unwrap_or_default());
        }
        (Some(v), None) => {
            let line = format!("{key} = {v}");
            let header = section.map(|s| format!("[{s}]"));
            match header.as_ref().map(|h| lines.iter().position(|l| l.trim() == h)) {
                None => lines.push(line),
                Some(Some(start)) => {
                    let end = lines[start + 1..].iter().position(|l| l.trim().starts_with('[')).map_or(lines.len(), |n| start + 1 + n);
                    let after = (start + 1..end).rev().find(|&i| entry(&lines[i]).is_some()).unwrap_or(start);
                    lines.insert(after + 1, line);
                }
                Some(None) => lines.extend([String::new(), header.unwrap_or_default(), line]),
            }
        }
    }
    let mut out = format!("{bom}{}", lines.join(eol));
    if !lines.is_empty() {
        out.push_str(eol);
    }
    out
}

/// The file's text; empty if there is none. A file that is not UTF-8 is an error, so that it is never written over.
pub fn read(path: &Path) -> io::Result<String> {
    match fs::read(path) {
        Ok(b) => String::from_utf8(b).ok().filter(|t| !t.contains('\0')).ok_or_else(|| io::Error::other(format!("{} is not a UTF-8 file and is left as it is", path.display()))),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e),
    }
}

/// Puts `text` in the place of the file: either all of it is there afterwards or nothing has changed.
pub fn write(path: &Path, text: &str) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let new = path.with_extension("launcher.new");
    let done = fs::File::create(&new).and_then(|mut f| f.write_all(text.as_bytes()).and_then(|()| f.sync_all())).and_then(|()| fs::rename(&new, path));
    if done.is_err() {
        let _ = fs::remove_file(&new);
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = "; About\r\n[picture]\r\n; Values: default, on\r\nhdr = default ; mine\r\ntaa = 1\r\n\r\n[untested]\r\nfur = low\r\n";

    #[test]
    fn a_change_leaves_every_other_line() {
        assert_eq!(set(FILE, Some("picture"), "hdr", Some("on")), FILE.replace("hdr = default ; mine", "hdr = on ; mine"));
        assert_eq!(set(FILE, Some("picture"), "new", Some("2")), FILE.replace("taa = 1\r\n", "taa = 1\r\nnew = 2\r\n"));
        assert_eq!(set(FILE, Some("layer"), "x", Some("1")), format!("{FILE}\r\n[layer]\r\nx = 1\r\n"));
        assert_eq!(set(FILE, None, "taa", None), FILE.replace("taa = 1\r\n", ""));
        assert_eq!(set("", None, "fps_line", Some("0")), "fps_line = 0\n");
        assert_eq!(set("a = 1\n", None, "a", None), "");
        assert_eq!(set("\u{feff}a = 1\n", None, "a", Some("2")), "\u{feff}a = 2\n");
    }

    #[test]
    fn the_last_line_of_a_key_counts() {
        assert_eq!(entries("a = 1\n# a = 5\nb = x # y\na = 2\n"), [("b".into(), "x".into()), ("a".into(), "2".into())]);
        assert_eq!(set("a = 1\na = 2\n", None, "a", Some("3")), "a = 1\na = 3\n");
    }

    #[test]
    fn a_file_that_is_no_text_is_not_read() {
        let p = std::env::temp_dir().join(format!("dragonfly-{}.ini", std::process::id()));
        fs::write(&p, b"a\0 \0=\0").unwrap();
        assert!(read(&p).is_err());
        write(&p, "a = 1\n").unwrap();
        assert_eq!(read(&p).unwrap(), "a = 1\n");
        fs::remove_file(&p).unwrap();
        assert_eq!(read(&p).unwrap(), "");
    }
}
