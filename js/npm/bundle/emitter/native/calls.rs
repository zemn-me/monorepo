//! A vertex is the checker identity of a generic declaration parameter.
//! (from, to, wrapped) says a call signature passes from into the next
//! callable's parameter to, possibly inside an array, tuple or record.
use std::collections::HashMap;
type Edge = (usize, usize, bool);

// Each application contains the owning declaration's parameter identities
// and (formal, actual) pairs at one return, argument or nested field,
// followed by the signature-local template identities.
type Application = (Vec<usize>, Vec<(usize, usize)>, Vec<usize>);
pub type Graph = (Vec<Application>, Vec<(usize, Vec<usize>)>);

/// Build dependencies from the reachable leaves of each actual argument.
/// Shared rows form a DAG. Visit a wrapper once per argument even if the
/// checker reaches it by many paths. A fixed sibling alone cannot grow.
pub fn analyze((sites, wrappers): Graph) -> Vec<(usize, bool)> {
    let wrappers: HashMap<_, _> = wrappers.into_iter().collect();
    let mut edges = Vec::new();
    let mut owners = Vec::new();
    let mut pending = Vec::new();
    let mut visited = std::collections::HashSet::new();
    for (site, (parameters, arguments, local)) in sites.iter().enumerate() {
        for &(formal, actual) in arguments {
            visited.clear();
            pending.push(actual);
            while let Some(node) = pending.pop() {
                if !visited.insert(node) {
                    continue;
                }
                if parameters.contains(&node) {
                    edges.push((node, formal, node != actual));
                    owners.push(site);
                } else if local.contains(&node) {
                    // Instantiating any owner slot allocates fresh local templates.
                    // In E<T> with <U>(p:{next:E<U>}), the next U has a new
                    // identity even though no array or record wraps the argument.
                    for &parameter in parameters {
                        edges.push((parameter, formal, true));
                        owners.push(site);
                    }
                } else if let Some(children) = wrappers.get(&node) {
                    pending.extend(children);
                }
            }
        }
    }
    // Keep unwrapped members of growing components visible for receiver
    // specialization, but cut only a site that actually adds a wrapper.
    let mut decisions = vec![None; sites.len()];
    for i in growing(&edges) {
        let cut = decisions[owners[i]].get_or_insert(false);
        *cut |= edges[i].2;
    }
    decisions
        .into_iter()
        .enumerate()
        .filter_map(|(site, cut)| cut.map(|wrap| (site, wrap)))
        .collect()
}

/// Return all internal edges of components with a wrapping cycle.
/// An unwrapped permutation can repeat forever with only finitely many types.
/// A wrapper outside a cycle is a finite prefix and must still be printed.
fn growing(edges: &[Edge]) -> Vec<usize> {
    let mut slots = HashMap::new();
    for &(src, dst, _) in edges {
        for id in [src, dst] {
            let next = slots.len();
            slots.entry(id).or_insert(next);
        }
    }
    let n = slots.len();
    let mut out = vec![Vec::new(); n];
    let mut incoming = vec![Vec::new(); n];
    for &(src, dst, _) in edges {
        out[slots[&src]].push(slots[&dst]);
        incoming[slots[&dst]].push(slots[&src]);
    }
    // Iterative Kosaraju traversal avoids a call stack proportional to the
    // number of mutually referring declarations.
    let mut visited = vec![false; n];
    let mut finish = Vec::with_capacity(n);
    let mut stack = Vec::new();
    for root in 0..n {
        stack.push((root, false));
        while let Some((v, leave)) = stack.pop() {
            if leave {
                finish.push(v);
            } else if !visited[v] {
                visited[v] = true;
                stack.push((v, true));
                stack.extend(out[v].iter().map(|&w| (w, false)));
            }
        }
    }
    let mut component = vec![n; n];
    for root in finish.into_iter().rev() {
        let mut pending = vec![root];
        while let Some(v) = pending.pop() {
            if component[v] != n {
                continue;
            }
            component[v] = root;
            pending.extend(&incoming[v]);
        }
    }
    // Mark the entire component so a method can be read on an
    // intermediate declaration even when only one link wraps its input.
    let mut wraps = vec![false; n];
    for &(src, dst, wrapped) in edges {
        let c = component[slots[&src]];
        if wrapped && c == component[slots[&dst]] {
            wraps[c] = true;
        }
    }
    edges
        .iter()
        .enumerate()
        .filter_map(|(i, &(src, dst, _))| {
            let c = component[slots[&src]];
            (c == component[slots[&dst]] && wraps[c]).then_some(i)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn follows_multiple_inputs_and_permutations() {
        // Group<T,U> -> Group<[T,U],U> grows only through T.
        let group = [(20, 20, true), (35, 20, true), (35, 35, false)];
        assert_eq!(growing(&group), [0]);
        let flip = [(20, 35, true), (35, 20, false)];
        assert_eq!(growing(&flip), [0, 1]);
        assert!(growing(&[(1, 2, false), (2, 1, false), (2, 3, true)]).is_empty());
    }

    #[test]
    fn marks_only_the_growing_component() {
        let edges = [
            (1, 2, true),
            (2, 3, false),
            (3, 4, true),
            (4, 2, false),
            (4, 5, true),
            (5, 5, false),
        ];
        assert_eq!(growing(&edges), [1, 2, 3]);
    }

    #[test]
    fn deep_mutual_recursion() {
        let mut edges: Vec<_> = (0..100_000).map(|i| (i, i + 1, false)).collect();
        edges.push((100_000, 0, true));
        assert_eq!(growing(&edges).len(), 100_001);
    }

    #[test]
    fn nested_sites_grow_only_when_a_parameter_returns_to_its_slot() {
        let wrappers = vec![(8, vec![9, 9]), (9, vec![1, 2]), (10, vec![2, 11])];
        let sites = vec![
            (vec![1, 2], vec![(3, 8), (2, 2)], vec![]),
            (vec![3], vec![(1, 3)], vec![]),
            (vec![1, 2], vec![(1, 10), (2, 2)], vec![]),
        ];
        assert_eq!(analyze((sites, wrappers)), [(0, true), (1, false)]);
    }
    #[test]
    fn a_fresh_signature_parameter_can_close_a_cycle() {
        let sites = vec![
            (vec![1], vec![(1, 2)], vec![2]),
            (vec![3], vec![(4, 8)], vec![5]),
            (vec![4], vec![(3, 4)], vec![]),
            (vec![6], vec![(7, 8)], vec![5]),
        ];
        assert_eq!(
            analyze((sites, vec![(8, vec![5])])),
            [(0, true), (1, true), (2, false)]
        );
    }
    #[test]
    fn shared_and_recursive_wrapper_nodes_terminate() {
        let mut wrappers: Vec<_> = (2..=50000).map(|i| (i, vec![i - 1, i - 1])).collect();
        wrappers[0].1.push(50000);
        assert_eq!(
            analyze((vec![(vec![1], vec![(1, 50000)], vec![])], wrappers)),
            [(0, true)]
        );
    }
}
