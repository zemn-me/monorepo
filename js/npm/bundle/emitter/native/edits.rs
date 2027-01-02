//! Source offsets are JavaScript string indices (UTF-16 code units).
use std::{cmp::Reverse, string::FromUtf16Error};

pub type Edit = (usize, usize, String);

/// Apply the emitter's edits, leaving them in undo order for source maps.
/// The stable sort puts replacements before insertions at the same start.
/// Equal ranges are applied in discovery order, then reversed as well.
pub fn apply_edits(source: &str, edits: &mut [Edit]) -> Result<String, FromUtf16Error> {
    if edits.is_empty() {
        return Ok(source.to_owned());
    }
    edits.sort_by_key(|&(start, end, _)| Reverse((start, end)));

    // The current text is prefix followed by the reverse of suffix.
    // Descending starts let us consume the untouched prefix once. An
    // overlapping edit can remove part of the already rewritten suffix.
    let mut prefix: Vec<u16> = source.encode_utf16().collect();
    let mut suffix = Vec::with_capacity(prefix.len());
    for (start, end, replacement) in edits.iter() {
        if *start > prefix.len() {
            // JS slice clamps an oversized start to the current length.
            // A previous append may have made this position reachable.
            prefix.extend(suffix.drain(..).rev());
        }
        if *end < prefix.len() {
            suffix.extend(prefix[*end..].iter().rev().copied());
        } else {
            suffix.truncate(suffix.len().saturating_sub(*end - prefix.len()));
        }
        prefix.truncate(*start);
        let prior = suffix.len();
        suffix.extend(replacement.encode_utf16());
        suffix[prior..].reverse();
    }
    edits.reverse();
    prefix.extend(suffix.into_iter().rev());
    String::from_utf16(&prefix)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn annotations_and_replacements_at_the_same_start() {
        let mut edits = [
            (0, 0, "/** doc */ ".into()),
            (4, 4, ")".into()),
            (0, 4, "x".into()),
            (0, 0, "(".into()),
        ];
        assert_eq!(
            apply_edits("name()", &mut edits).unwrap(),
            "(/** doc */ x)()"
        );
        assert_eq!(edits.map(|e| e.2), ["(", "/** doc */ ", "x", ")"]);
    }

    #[test]
    fn positions_and_partial_overlaps_use_utf16_units() {
        let mut edits = [(2, 5, "🐈".into()), (3, 4, "🦊!".into())];
        assert_eq!(apply_edits("🌲abz", &mut edits).unwrap(), "🌲🐈!z");
    }

    #[test]
    fn deletions_can_shorten_the_rewritten_suffix() {
        let mut edits = [(1, 5, "q".into()), (3, 6, "".into())];
        assert_eq!(apply_edits("abcdef", &mut edits).unwrap(), "aq");
    }

    #[test]
    fn repeated_ranges_are_stable_and_undone_in_reverse() {
        let mut edits = [(1, 2, "xy".into()), (1, 2, "abc".into())];
        assert_eq!(apply_edits("123", &mut edits).unwrap(), "1abcy3");
        assert_eq!(edits.map(|e| e.2), ["abc", "xy"]);
    }

    #[test]
    fn oversized_offsets_are_clamped_like_slice() {
        let mut edits = [(5, 5, "ab".into()), (2, 3, "z".into())];
        assert_eq!(apply_edits("x", &mut edits).unwrap(), "xaz");
    }

    #[test]
    fn invalid_surrogate_boundary_does_not_panic_or_silently_replace() {
        let mut edits = [(1, 1, "x".into())];
        assert!(apply_edits("🌲", &mut edits).is_err());
    }
}
