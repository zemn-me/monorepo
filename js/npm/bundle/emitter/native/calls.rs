//! A vertex is the checker identity of a generic declaration parameter.
//! (from, to, wrapped) says a call signature passes from into the next
//! callable's parameter to, possibly inside an array, tuple or record.
use std::collections::HashMap;
pub type Edge = (usize, usize, bool);

/// Return all internal edges of components with a wrapping cycle.
/// An unwrapped permutation can repeat forever with only finitely many types.
/// A wrapper outside a cycle is a finite prefix and must still be printed.
pub fn growing(edges: &[Edge]) -> Vec<usize> {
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
}
