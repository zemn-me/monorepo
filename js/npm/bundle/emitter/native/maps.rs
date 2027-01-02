//! Undo annotation offsets in TypeScript's source maps. All offsets and
//! columns are UTF-16 code units, even when indexing a UTF-8 Rust string.
use crate::vlq;
use std::collections::HashMap;

pub type Edit = (usize, usize, usize);
pub type Field = (usize, String, String);
pub type Request = (String, String, String, Vec<Edit>, String, Vec<Field>);

fn starts(text: &str) -> Vec<usize> {
    let mut lines = vec![0];
    let mut units = text.encode_utf16().enumerate().peekable();
    while let Some((i, ch)) = units.next() {
        match ch {
            13 if matches!(units.peek(), Some((_, 10))) => continue,
            10 | 13 | 0x2028 | 0x2029 => lines.push(i + 1),
            _ => {}
        }
    }
    lines
}

struct Offsets<'a> {
    edits: &'a [Edit],
    // Transformed start of each replacement, ordered for binary search.
    positions: Vec<usize>,
}

impl<'a> Offsets<'a> {
    fn new(edits: &'a [Edit]) -> Self {
        let mut positions = Vec::with_capacity(edits.len());
        let (mut original, mut generated) = (0, 0);
        for (i, &(start, end, len)) in edits.iter().enumerate() {
            // If a deletion shares an insertion's start, even positions
            // inside the inserted text must pass through the deletion.
            let shared_deletion = len == 0 && start < end && i != 0 && edits[i - 1].0 == start;
            if start < original || shared_deletion {
                // Overlapping edits can consume earlier replacements. In this
                // case undo each operation in its exact inverse order.
                positions.clear();
                break;
            }
            let position = generated + (start - original);
            positions.push(position);
            generated = position + len;
            original = end;
        }
        Self { edits, positions }
    }

    fn original(&self, mut position: usize) -> usize {
        if self.positions.is_empty() {
            for &(start, end, len) in self.edits {
                if position < start {
                    break;
                }
                position = if position - start < len {
                    start
                } else {
                    position - start - len + end
                };
            }
            return position;
        }
        let i = self.positions.partition_point(|&p| p <= position);
        if i == 0 {
            return position;
        }
        let (start, end, len) = self.edits[i - 1];
        let within = position - self.positions[i - 1];
        if within < len {
            start
        } else {
            end + (within - len)
        }
    }
}

pub fn position(offset: usize, edits: &[Edit]) -> usize {
    Offsets::new(edits).original(offset)
}

pub fn remap(
    (mappings, source, transformed, edits, js, properties): Request,
) -> Result<(String, String, String), String> {
    let original = starts(&source);
    let updated = starts(&transformed);
    let offsets = Offsets::new(&edits);
    let fields: HashMap<_, _> = properties
        .into_iter()
        .map(|(at, name, ty)| (at, (name, ty)))
        .collect();
    let mut lines: Vec<_> = if fields.is_empty() {
        Vec::new()
    } else {
        js.split('\n').map(String::from).collect()
    };
    let mut shifts = HashMap::new();
    let mut points = vlq::decode(&mappings)?;
    for (line, col, src_line, src_col) in &mut points {
        let start = *updated.get(*src_line).ok_or("Invalid TypeScript line")?;
        let offset = offsets.original(
            start
                .checked_add(*src_col)
                .ok_or("Invalid TypeScript column")?,
        );
        // A parameter property has two mappings to the same identifier.
        // Only the bare class field needs a tag, never the constructor argument.
        if let Some((name, ty)) = fields.get(&offset) {
            if !shifts.contains_key(line) {
                let text = lines.get_mut(*line).ok_or("Invalid generated line")?;
                if let Some(prefix) = text
                    .strip_suffix('\r')
                    .unwrap_or(text)
                    .trim_end()
                    .strip_suffix(';')
                    .and_then(|s| s.strip_suffix(name))
                {
                    if prefix.trim().is_empty() && prefix.encode_utf16().count() == *col {
                        let tag = format!("/** @type {{{ty}}} */ ");
                        shifts.insert(*line, tag.encode_utf16().count());
                        text.insert_str(prefix.len(), &tag);
                    }
                }
            }
        }
        *col += shifts.get(line).copied().unwrap_or(0);
        *src_line = original.partition_point(|&start| start <= offset) - 1;
        *src_col = offset - original[*src_line];
    }
    points.sort_unstable();
    let code = if fields.is_empty() {
        js
    } else {
        lines.join("\n")
    };
    Ok((code, vlq::encode(&points), source))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_starts_use_ecmascript_utf16() {
        assert_eq!(
            starts("a😀\r\nb\rc\nd\u{2028}e\u{2029}"),
            [0, 5, 7, 9, 11, 13]
        );
    }

    #[test]
    fn undo_insertions_replacements_deletions_and_overlaps() {
        for edits in [
            vec![(1, 1, 3), (1, 1, 1), (1, 4, 2), (4, 6, 0), (6, 8, 4)],
            vec![(0, 2, 0), (2, 4, 0), (4, 4, 2), (4, 7, 3)],
            vec![(1, 4, 2), (2, 3, 1)],
            vec![(0, 0, 3), (0, 2, 0), (2, 4, 4)],
        ] {
            let offsets = Offsets::new(&edits);
            for i in 0..18 {
                let mut expected = i;
                for &(start, end, len) in &edits {
                    if expected < start {
                        break;
                    }
                    expected = if expected < start + len {
                        start
                    } else {
                        expected - len + end - start
                    };
                }
                assert_eq!(offsets.original(i), expected);
            }
        }
    }

    #[test]
    fn only_shift_the_bare_field_and_following_columns() {
        let map = vlq::encode(&[(0, 4, 0, 8), (0, 5, 0, 9), (1, 16, 0, 8)]);
        let (text, remapped, _) = remap((
            map,
            "x".into(),
            "/*tag*/ x".into(),
            vec![(0, 0, 8)],
            "    x;\r\n    constructor(x) {}".into(),
            vec![(0, "x".into(), "T".into())],
        ))
        .unwrap();
        let tag = "/** @type {T} */ ";
        assert_eq!(text, format!("    {tag}x;\r\n    constructor(x) {{}}"));
        assert_eq!(
            vlq::decode(&remapped).unwrap(),
            [
                (0, 4 + tag.len(), 0, 0),
                (0, 5 + tag.len(), 0, 1),
                (1, 16, 0, 0)
            ]
        );
    }
}
