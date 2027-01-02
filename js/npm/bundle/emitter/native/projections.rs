//! A template argument discovered in one record must also be bound by
//! records that reference it, even through mutually recursive definitions.
use std::collections::{HashMap, HashSet, VecDeque};

// Resolve only completed declarations. A recursive reference can appear
// before the checker discovers the projected field that closes its cycle.
pub fn analyze(
    plans: &[crate::Plan],
    records: Vec<String>,
    projections: Vec<String>,
) -> HashMap<String, Vec<String>> {
    if records.is_empty() || projections.is_empty() {
        return HashMap::new();
    }
    let generated: HashSet<_> = projections.into_iter().collect();
    let declarations: HashMap<_, _> = plans
        .iter()
        .filter_map(|(id, _, record, _)| Some((id, record.as_ref()?)))
        .collect();
    let mut parents = HashMap::<String, Vec<String>>::new();
    let mut captures = Vec::new();
    for id in records {
        let Some(&(names, fields, base)) = declarations.get(&id) else {
            continue;
        };
        let mut arguments = Vec::new();
        let mut scan = |text: &str| {
            for (offset, _) in text.match_indices("__ccProjection$") {
                if text[..offset].chars().next_back().is_some_and(identifier) {
                    continue;
                }
                let name = &text[offset..];
                let tail = name.trim_start_matches(identifier);
                let token = &name[..name.len() - tail.len()];
                if !tail.starts_with(':')
                    && generated.contains(token)
                    && !names.iter().any(|n| n == token)
                {
                    arguments.push(token.to_owned());
                }
            }
            for (offset, _) in text.match_indices("!__ccType$") {
                let reference = &text[offset + 1..];
                if let Some(child) = crate::types::generated_id(reference) {
                    if reference[child.len()..].starts_with('<') {
                        let users = parents.entry(child.to_owned()).or_default();
                        if users.last() != Some(&id) {
                            users.push(id.clone());
                        }
                    }
                }
            }
        };
        for parent in base {
            scan(parent);
        }
        for (_, value, method) in fields {
            if let Some((params, inputs, result, receiver)) = method {
                for ty in params.iter().chain(inputs).chain([result]).chain(receiver) {
                    scan(ty);
                }
            } else {
                scan(value);
            }
        }
        if !arguments.is_empty() {
            captures.push((id, arguments));
        }
    }
    // A cycle can enter through any member. Use first discovery across
    // the completed graph to give each common argument a stable position.
    let mut rank = HashMap::new();
    for (_, args) in &captures {
        for name in args {
            let next = rank.len();
            rank.entry(name.clone()).or_insert(next);
        }
    }
    let mut result = propagate(captures, parents);
    for args in result.values_mut() {
        args.sort_unstable_by_key(|name| rank[name]);
    }
    result
}

fn identifier(c: char) -> bool {
    matches!(c, '\u{200c}' | '\u{200d}') || swc_ecma_ast::Ident::is_valid_continue(c)
}

type Edges = Vec<(String, Vec<String>)>;

fn propagate(
    captures: Edges,
    parents: HashMap<String, Vec<String>>,
) -> HashMap<String, Vec<String>> {
    let mut args = HashMap::<String, Vec<String>>::new();
    let mut seen = HashSet::new();
    let mut queue = VecDeque::new();
    // Queue a binding only once. A dense recursive group may reach it
    // through every record in the group before it is first processed.
    for (id, direct) in &captures {
        for arg in direct {
            if seen.insert((id, arg)) {
                queue.push_back((id, arg));
            }
        }
    }
    // The insertion order is significant for positional template arguments.
    while let Some((id, arg)) = queue.pop_front() {
        if let Some(users) = parents.get(id) {
            for user in users {
                if seen.insert((user, arg)) {
                    queue.push_back((user, arg));
                }
            }
        }
        args.entry(id.clone()).or_default().push(arg.clone());
    }
    args
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mutual_references_keep_local_parameters_first() {
        let result = propagate(
            vec![
                ("a".into(), vec!["x".into()]),
                ("b".into(), vec!["y".into()]),
            ],
            HashMap::from([
                ("a".into(), vec!["b".into(), "c".into()]),
                ("b".into(), vec!["a".into(), "c".into()]),
            ]),
        );
        assert_eq!(result["a"], ["x", "y"]);
        assert_eq!(result["b"], ["y", "x"]);
        assert_eq!(result["c"], ["x", "y"]);
    }

    #[test]
    fn discover_across_fields_inheritance_and_method_signatures() {
        let plans: Vec<crate::Plan> = serde_json::from_str(
            r#"[
            ["__ccType$0$0",null,[["T"],[],["!__ccType$0$1<T>"]],null],
            ["__ccType$0$1",null,[["T"],[
                ["loop","!__ccType$0$0<T>",null],
                ["f","", [["U"],["__ccProjection$2"],"__ccProjection$1","__ccProjection$3"]]
            ],[]],null],
            ["__ccType$0$2",null,[["T","__ccProjection$1"],[
                ["x","{__ccProjection$2: number, y: ___ccProjection$3, z: __ccProjection$1}",null]
            ],[]],null]
        ]"#,
        )
        .unwrap();
        let args = analyze(
            &plans,
            plans.iter().map(|p| p.0.clone()).collect(),
            (1..=3).map(|n| format!("__ccProjection${n}")).collect(),
        );
        assert_eq!(
            args["__ccType$0$0"],
            ["__ccProjection$2", "__ccProjection$1", "__ccProjection$3"]
        );
        assert_eq!(args["__ccType$0$1"], args["__ccType$0$0"]);
        assert!(!args.contains_key("__ccType$0$2"));
    }
}
