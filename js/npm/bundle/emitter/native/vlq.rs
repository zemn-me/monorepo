//! Version 3 source-map mappings for a single source file.
const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Generated line and column, original line and column. All are zero-based.
pub type Point = (usize, usize, usize, usize);

fn advance(bytes: &mut std::str::Bytes<'_>, previous: usize) -> Result<usize, String> {
    let mut value = 0_u64;
    for shift in (0..32).step_by(5) {
        let digit = match bytes.next() {
            Some(c @ b'A'..=b'Z') => c - b'A',
            Some(c @ b'a'..=b'z') => c - b'a' + 26,
            Some(c @ b'0'..=b'9') => c - b'0' + 52,
            Some(b'+') => 62,
            Some(b'/') => 63,
            Some(_) => return Err("invalid source map digit".into()),
            None => return Err("truncated source map segment".into()),
        };
        value |= u64::from(digit & 31) << shift;
        if value > u64::from(u32::MAX) {
            break;
        }
        if digit & 32 == 0 {
            let magnitude = (value >> 1) as usize;
            return if value & 1 == 0 {
                previous.checked_add(magnitude)
            } else {
                previous.checked_sub(magnitude)
            }
            .filter(|&position| u32::try_from(position).is_ok())
            .ok_or_else(|| "source map position out of range".into());
        }
    }
    Err("source map VLQ exceeds 32 bits".into())
}

pub fn decode(mappings: &str) -> Result<Vec<Point>, String> {
    let mut points = Vec::new();
    let (mut source_line, mut source_column, mut name) = (0, 0, 0);
    for (line, row) in mappings.split(';').enumerate() {
        // Only the generated column resets at a line break.
        let mut column = 0;
        for segment in row.split(',').filter(|s| !s.is_empty()) {
            let mut bytes = segment.bytes();
            column = advance(&mut bytes, column)?;
            if bytes.len() == 0 {
                // An unmapped segment still advances the generated column.
                continue;
            }
            if advance(&mut bytes, 0)? != 0 {
                return Err("expected a single source file".into());
            }
            source_line = advance(&mut bytes, source_line)?;
            source_column = advance(&mut bytes, source_column)?;
            if bytes.len() != 0 {
                name = advance(&mut bytes, name)?;
                if bytes.len() != 0 {
                    return Err("extra fields in source map segment".into());
                }
            }
            points.push((line, column, source_line, source_column));
        }
    }
    // Match SourceMapConsumer.eachMapping, including ties at the same column.
    points.sort_unstable();
    Ok(points)
}

fn write_delta(out: &mut String, current: usize, previous: usize) {
    let mut value = ((current.abs_diff(previous) as u32) << 1) | u32::from(current < previous);
    while value >= 32 {
        out.push(ALPHABET[(value & 31) as usize + 32] as char);
        value >>= 5;
    }
    out.push(ALPHABET[value as usize] as char);
}

/// The caller supplies generated-position order. Preserve the order of
/// distinct mappings at the same location, as SourceMapGenerator does.
pub fn encode(points: &[Point]) -> String {
    let mut mappings = String::new();
    let mut previous = None;
    for &point @ (line, column, source_line, source_column) in points {
        if previous == Some(point) {
            continue;
        }
        let (last_line, mut last_column, last_source_line, last_source_column) =
            previous.unwrap_or_default();
        if line != last_line {
            for _ in last_line..line {
                mappings.push(';');
            }
            last_column = 0;
        } else if previous.is_some() {
            mappings.push(',');
        }
        write_delta(&mut mappings, column, last_column);
        mappings.push('A'); // The source index is always zero.
        write_delta(&mut mappings, source_line, last_source_line);
        write_delta(&mut mappings, source_column, last_source_column);
        previous = Some(point);
    }
    mappings
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_and_unmapped_rows() {
        assert!(decode("").unwrap().is_empty());
        assert!(decode(";A,D;;;").is_err());
        assert!(decode(";;A,E;;I;").unwrap().is_empty());
        assert_eq!(encode(&[]), "");
    }

    #[test]
    fn unmapped_and_named_entries_advance_deltas() {
        let points = decode(";E,GACKC,C;C,CADFD").unwrap();
        assert_eq!(points, [(1, 5, 1, 5), (2, 2, 0, 3)]);
        assert_eq!(encode(&points), ";KACK;EADF");
    }

    #[test]
    fn generated_order_and_ties() {
        let points = decode("EACA,AADA,AAAA,DAAA").unwrap();
        assert_eq!(
            points,
            [(0, 1, 0, 0), (0, 2, 0, 0), (0, 2, 0, 0), (0, 2, 1, 0)]
        );
        assert_eq!(encode(&points), "CAAA,CAAA,AACA");
    }

    #[test]
    fn multibyte_deltas_and_blank_lines() {
        let points = [(2, 128, 63, 512), (2, 65535, 0, 0), (6, 3, 10, 2)];
        assert_eq!(decode(&encode(&points)).unwrap(), points);
    }

    #[test]
    fn rejects_invalid_segments() {
        for bad in [
            "?", "A!", "AA", "AAA", "AAAAA!", "AAAg", "ACAA", "AAAD", "gggggggA", "//////E",
        ] {
            assert!(decode(bad).is_err(), "{bad}");
        }
    }
}
