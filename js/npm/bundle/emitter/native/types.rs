//! Resolve projected type arguments after the checker has collected captures.
//! Only inheritance imposes an ordering. Ordinary references may be recursive.
use std::collections::HashMap;
use swc_ecma_ast::Ident;

pub struct Resolver {
    replacements: HashMap<String, String>,
}

// Generated identifiers have two decimal components, never arbitrary JS names.
pub fn generated_id(text: &str) -> Option<&str> {
    fn digits(s: &str) -> Option<&str> {
        let rest = s.trim_start_matches(|c: char| c.is_ascii_digit());
        (rest.len() < s.len()).then_some(rest)
    }
    let module = digits(text.strip_prefix("__ccType$")?)?;
    let rest = digits(module.strip_prefix('$')?)?;
    Some(&text[..text.len() - rest.len()])
}

impl Resolver {
    pub fn new(replacements: Vec<(String, String)>) -> Self {
        Self {
            replacements: replacements.into_iter().collect(),
        }
    }

    pub fn resolve(&self, text: &str) -> String {
        if self.replacements.is_empty() {
            return text.to_owned();
        }
        let mut out = String::with_capacity(text.len());
        let mut copied = 0;
        for (start, _) in text.match_indices("!__ccType$") {
            let reference = &text[start + 1..];
            let Some(id) = generated_id(reference) else {
                continue;
            };
            let Some(replacement) = self.replacements.get(id) else {
                continue;
            };
            let Some(args) = reference[id.len()..].strip_prefix('<') else {
                continue;
            };
            // Only a flat list of template identifiers denotes captured bindings.
            // A concrete specialization like <T, !Array<U>> keeps its arguments.
            let tail = args.trim_start_matches(|c: char| {
                matches!(c, ',' | ' ' | '\u{200c}' | '\u{200d}') || Ident::is_valid_continue(c)
            });
            if tail.len() == args.len() || !tail.starts_with('>') {
                continue;
            }
            out.push_str(&text[copied..start]);
            out.push_str(replacement);
            copied = text.len() - tail.len() + 1;
        }
        out.push_str(&text[copied..]);
        out
    }
}

// Order checker plans before formatting. A reference in a field or in a
// generic argument is not an inheritance edge and can point back to us.
pub fn order(plans: Vec<crate::Plan>) -> Result<Vec<crate::Plan>, String> {
    let mut ids = HashMap::new();
    let mut rows = Vec::with_capacity(plans.len());
    for plan in plans {
        let index = *ids.entry(plan.0.clone()).or_insert(rows.len());
        if index == rows.len() {
            rows.push(Some(plan));
        } else {
            rows[index] = Some(plan);
        }
    }
    let mut active = vec![false; rows.len()];
    let mut ordered = Vec::with_capacity(rows.len());
    let mut stack = Vec::new();
    for root in 0..rows.len() {
        stack.push((root, false));
        while let Some((i, exit)) = stack.pop() {
            if exit {
                ordered.push(rows[i].take().expect("active plan"));
                active[i] = false;
                continue;
            }
            let Some((id, _, record, _)) = &rows[i] else {
                continue;
            };
            if active[i] {
                return Err(format!("Cyclic @extends for {id}"));
            }
            active[i] = true;
            stack.push((i, true));
            if let Some((_, _, parents)) = record {
                for parent in parents.iter().rev() {
                    let base = parent.strip_prefix('!').unwrap_or(parent);
                    let name = base.split_once('<').map_or(base, |(name, _)| name);
                    if let Some(index) = ids.get(name) {
                        stack.push((*index, false));
                    }
                }
            }
        }
    }
    Ok(ordered)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn resolver() -> Resolver {
        Resolver::new(vec![
            ("__ccType$12$3".into(), "!__ccType$12$3<T, Extra>".into()),
            ("__ccType$12$30".into(), "!__ccType$12$3<T>".into()),
        ])
    }

    #[test]
    fn only_flat_references_are_replaced_once() {
        let text = "(!__ccType$12$3<Δ$9, a\u{200c}b\u{200d}c, e\u{301}>|!__ccType$12$30<T>)";
        assert_eq!(
            resolver().resolve(text),
            "(!__ccType$12$3<T, Extra>|!__ccType$12$3<T>)"
        );
        let other = "__ccType$12$3<X> !__ccType$12$3<> !__ccType$12$3<T[]> !__ccType$12$3<X-Y> !__ccType$12$3<🌳> !__ccType$12$3<T,\nU> !__ccType$12$300<T> !__ccType$12$3<X";
        assert_eq!(resolver().resolve(other), other);
        assert_eq!(
            resolver().resolve("!__ccType$12$3<!__ccType$12$3<U>>"),
            "!__ccType$12$3<!__ccType$12$3<T, Extra>>"
        );
    }

    fn row(n: usize, parents: &[&str]) -> crate::Plan {
        (
            format!("__ccType$12${n}"),
            None,
            Some((
                vec![],
                vec![],
                parents.iter().map(|p| p.to_string()).collect(),
            )),
            None,
        )
    }

    #[test]
    fn inheritance_orders_diamonds_and_ignores_recursive_arguments() {
        let child = row(0, &["!__ccType$12$2<X>", "!__ccType$12$1"]);
        let first = row(2, &["!__ccType$12$3"]);
        let second = row(1, &["!__ccType$12$3"]);
        let root = row(
            3,
            &[
                "Iterable<!__ccType$12$0>",
                "!__ccType$99$0",
                "!__ccType$12$0suffix",
            ],
        );
        let other = row(4, &[]);
        let input = vec![
            child.clone(),
            other.clone(),
            second.clone(),
            first.clone(),
            root.clone(),
        ];
        assert_eq!(
            order(input).unwrap(),
            vec![root, first, second, child, other]
        );
    }

    #[test]
    fn updates_replace_all_prior_edges() {
        let a = row(1, &["!__ccType$12$2"]);
        let b = row(2, &["!__ccType$12$1"]);
        assert!(order(vec![a.clone(), b.clone()]).is_err());
        let updated = (
            a.0.clone(),
            Some("!Array<__ccType$12$2>".into()),
            None,
            None,
        );
        assert_eq!(
            order(vec![a, b.clone(), updated.clone()]).unwrap(),
            vec![updated, b]
        );
    }

    #[test]
    fn deep_inheritance_uses_an_explicit_stack() {
        let input = (0..20000)
            .map(|n| row(n, &[&format!("!__ccType$12${}", n + 1)]))
            .collect();
        let out = order(input).unwrap();
        assert_eq!(out.len(), 20000);
        assert_eq!(out[0].0, "__ccType$12$19999");
        assert_eq!(out[19999].0, "__ccType$12$0");
    }
}
