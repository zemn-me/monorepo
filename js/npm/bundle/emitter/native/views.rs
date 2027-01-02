//! Materialize field annotations and casts only after the checker has
//! finished choosing among competing views of the same expression.
use crate::edits::Edit;
pub type View = (usize, String, String);

pub fn render(edits: &mut [Edit], views: Vec<View>) -> Result<(), String> {
    for (i, kind, ty) in views {
        let (open, close) = match kind.as_str() {
            "field" => (format!("/** @type {{{ty}}} */ "), None),
            "cast" => (format!("/** @type {{{ty}}} */ ("), Some(")")),
            "group" => (format!("(/** @type {{{ty}}} */ ("), Some("))")),
            // Closure strips nullish alternatives when checking cast validity.
            "nullish" => (
                format!("(/** @type {{{ty}}} */ (/** @type {{*}} */ ("),
                Some(")))"),
            ),
            _ => return Err(format!("Unexpected view {kind}")),
        };
        let mut insert = |index: usize, text: String| -> Result<(), String> {
            let (a, b, replacement) = edits.get_mut(index).ok_or("Missing cast boundary")?;
            if a != b || !replacement.is_empty() {
                return Err("Overlapping cast instructions".into());
            }
            *replacement = text;
            Ok(())
        };
        insert(i, open)?;
        if let Some(end) = close {
            insert(i + 1, end.into())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::edits::apply_edits;
    #[test]
    fn wraps_the_receiver_only() {
        let mut edits = vec![(0, 0, String::new()), (1, 1, String::new())];
        render(
            &mut edits,
            vec![(0, "group".into(), "!IObject<string, T>".into())],
        )
        .unwrap();
        assert_eq!(
            apply_edits("q?.['a-b']()", &mut edits).unwrap(),
            "(/** @type {!IObject<string, T>} */ (q))?.['a-b']()"
        );
    }
    #[test]
    fn an_incomplete_pair_is_an_error() {
        let mut edits = vec![(0, 0, String::new())];
        assert!(render(&mut edits, vec![(0, "cast".into(), "T".into())]).is_err());
    }
}
