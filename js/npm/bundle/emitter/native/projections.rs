//! A template argument discovered in one record must also be bound by
//! records that reference it, even through mutually recursive definitions.
use std::collections::{HashMap, HashSet, VecDeque};

pub type Edges = Vec<(String, Vec<String>)>;

pub fn propagate(captures: Edges, consumers: Edges) -> HashMap<String, Vec<String>> {
    let parents: HashMap<_, _> = consumers.into_iter().collect();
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
            vec![
                ("a".into(), vec!["b".into(), "c".into()]),
                ("b".into(), vec!["a".into(), "c".into()]),
            ],
        );
        assert_eq!(result["a"], ["x", "y"]);
        assert_eq!(result["b"], ["y", "x"]);
        assert_eq!(result["c"], ["x", "y"]);
    }
}
