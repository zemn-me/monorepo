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

    pub fn definitions(
        &self,
        declarations: Vec<(String, String)>,
    ) -> Result<Vec<(String, String)>, String> {
        // Object assignment updates a declaration without changing insertion order.
        let mut ids = HashMap::new();
        let mut rows = Vec::with_capacity(declarations.len());
        for (id, text) in declarations {
            let index = *ids.entry(id.clone()).or_insert(rows.len());
            if index == rows.len() {
                rows.push((id, text));
            } else {
                rows[index].1 = text;
            }
        }
        let mut ordered = Vec::with_capacity(rows.len());
        let mut active = vec![false; rows.len()];
        let mut done = vec![false; rows.len()];
        // Iterative postorder preserves the emitter's depth-first tie breaking
        // without using the native call stack for deep inheritance chains.
        let mut stack = Vec::new();
        for root in 0..rows.len() {
            stack.push((root, false));
            while let Some((i, exit)) = stack.pop() {
                if done[i] {
                    continue;
                }
                let (id, text) = &rows[i];
                if exit {
                    ordered.push((id.clone(), self.resolve(text)));
                    active[i] = false;
                    done[i] = true;
                    continue;
                }
                if active[i] {
                    return Err(format!("Cyclic @extends for {id}"));
                }
                active[i] = true;
                stack.push((i, true));
                let header = text
                    .split_once("*/")
                    .map_or(text.as_str(), |(header, _)| header);
                for (pos, prefix) in header.rmatch_indices("@extends {") {
                    if let Some(parent) =
                        generated_id(&header[pos + prefix.len()..]).and_then(|name| ids.get(name))
                    {
                        stack.push((*parent, false));
                    }
                }
            }
        }
        Ok(ordered)
    }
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

    fn row(n: usize, text: &str) -> (String, String) {
        (format!("__ccType$12${n}"), text.into())
    }

    #[test]
    fn inheritance_orders_diamonds_and_resolves_recursive_fields() {
        let child = row(
            0,
            "/** @extends {__ccType$12$2<X>} @extends {__ccType$12$1} */",
        );
        let first = row(2, "/** @extends {__ccType$12$3} */");
        let second = row(1, "/** @extends {__ccType$12$3} */");
        let root = row(3, "/** @extends {__ccType$99$0} */ /** @extends {__ccType$12$0} @type {!__ccType$12$3<X>} */");
        let other = row(4, "/** @record */");
        let output = resolver()
            .definitions(vec![
                child.clone(),
                other.clone(),
                second.clone(),
                first.clone(),
                root,
            ])
            .unwrap();
        assert_eq!(output, vec![
            row(3, "/** @extends {__ccType$99$0} */ /** @extends {__ccType$12$0} @type {!__ccType$12$3<T, Extra>} */"),
            first, second, child, other,
        ]);
    }

    #[test]
    fn cycles_are_errors_only_for_inheritance() {
        let a = row(1, "/** @extends {__ccType$12$2} */");
        let b = row(2, "/** @extends {__ccType$12$1} */");
        assert!(resolver().definitions(vec![a.clone(), b.clone()]).is_err());
        let updated = row(1, "/** @typedef {!Array<__ccType$12$2>} */");
        assert_eq!(
            resolver()
                .definitions(vec![a, b.clone(), updated.clone()])
                .unwrap(),
            vec![updated, b]
        );
    }

    #[test]
    fn deep_inheritance_uses_an_explicit_stack() {
        let input = (0..20000)
            .map(|n| row(n, &format!("/** @extends {{__ccType$12${}}} */", n + 1)))
            .collect();
        let out = Resolver::new(vec![]).definitions(input).unwrap();
        assert_eq!(out.len(), 20000);
        assert_eq!(out[0].0, "__ccType$12$19999");
        assert_eq!(out[19999].0, "__ccType$12$0");
    }
}
