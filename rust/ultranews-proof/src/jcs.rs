//! RFC 8785 JSON Canonicalization Scheme (JCS) serializer for `ultranews-receipt-v1`.
//!
//! Guarantees deterministic byte-for-byte parity across Python, TypeScript, Rust, and Go:
//! - UTF-8 encoding without ASCII escaping (`ensure_ascii=False`)
//! - Object keys sorted lexicographically by Unicode code point (independent of
//!   `serde_json` feature flags such as `preserve_order`)
//! - Compact separators `,` and `:` with zero whitespace
//! - IEEE 754 `f64` serialization matching RFC 8785 §3.2.2.3 / ECMAScript `Number.toString()`:
//!   `-0.0` and `0.0` serialize as `0`; whole finite floats (e.g. `1.0`) serialize as plain
//!   integers (`1`); non-finite numbers (`NaN`, `±Inf`) are rejected.

use serde_json::{Number, Value};
use std::fmt;

/// Errors that can occur during JCS canonicalization.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JcsError {
    /// RFC 8785 forbids non-finite IEEE 754 values (`NaN`, `Infinity`, `-Infinity`).
    NonFiniteNumber,
}

impl fmt::Display for JcsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NonFiniteNumber => write!(f, "non-finite floating point value is not valid JCS"),
        }
    }
}

impl std::error::Error for JcsError {}

/// Canonicalize a `serde_json::Value` into an RFC 8785 JCS UTF-8 JSON string.
///
/// The resulting string is deterministic and byte-identical to Ultra News's Python,
/// TypeScript, and Go `ultranews-receipt-v1` canonicalizers.
pub fn canonicalize_json(value: &Value) -> Result<String, JcsError> {
    let mut out = String::with_capacity(256);
    write_value(value, &mut out)?;
    Ok(out)
}

/// Canonicalize a `serde_json::Value` directly into UTF-8 bytes ready for hashing or signing.
pub fn canonicalize_bytes(value: &Value) -> Result<Vec<u8>, JcsError> {
    Ok(canonicalize_json(value)?.into_bytes())
}

fn write_value(value: &Value, out: &mut String) -> Result<(), JcsError> {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(true) => out.push_str("true"),
        Value::Bool(false) => out.push_str("false"),
        Value::Number(num) => write_number(num, out)?,
        Value::String(s) => write_string(s, out),
        Value::Array(items) => {
            out.push('[');
            for (idx, item) in items.iter().enumerate() {
                if idx > 0 {
                    out.push(',');
                }
                write_value(item, out)?;
            }
            out.push(']');
        }
        Value::Object(map) => {
            // Sort explicitly so canonicalization stays deterministic even if another crate
            // in the dependency graph enables `serde_json/preserve_order`.
            let mut entries: Vec<(&String, &Value)> = map.iter().collect();
            entries.sort_by(|a, b| a.0.cmp(b.0));

            out.push('{');
            for (idx, (k, v)) in entries.into_iter().enumerate() {
                if idx > 0 {
                    out.push(',');
                }
                write_string(k, out);
                out.push(':');
                write_value(v, out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

/// Serialize a JSON string per RFC 8785 §3.2.2.2: escape control chars `< 0x20`, `"`, and `\`;
/// preserve all other Unicode scalar values verbatim as UTF-8.
fn write_string(s: &str, out: &mut String) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                use std::fmt::Write;
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn write_number(num: &Number, out: &mut String) -> Result<(), JcsError> {
    if let Some(i) = num.as_i64() {
        use std::fmt::Write;
        let _ = write!(out, "{i}");
        return Ok(());
    }
    if let Some(u) = num.as_u64() {
        use std::fmt::Write;
        let _ = write!(out, "{u}");
        return Ok(());
    }
    if let Some(f) = num.as_f64() {
        return write_f64(f, out);
    }
    Err(JcsError::NonFiniteNumber)
}

/// Format an IEEE 754 `f64` according to RFC 8785 §3.2.2.3 (ECMAScript `Number::toString`).
///
/// Uses `serde_json` (ryu) to obtain the shortest round-trip decimal digits for `|f|`, then
/// formats using ECMAScript's fixed vs. exponential thresholds (`1e-6 <= |f| < 1e21`).
pub fn format_jcs_f64(f: f64) -> Result<String, JcsError> {
    let mut out = String::with_capacity(24);
    write_f64(f, &mut out)?;
    Ok(out)
}

fn write_f64(f: f64, out: &mut String) -> Result<(), JcsError> {
    if !f.is_finite() {
        return Err(JcsError::NonFiniteNumber);
    }
    if f == 0.0 {
        // Maps both +0.0 and -0.0 to "0".
        out.push('0');
        return Ok(());
    }

    let negative = f.is_sign_negative();
    let abs = f.abs();

    // `serde_json::to_string` uses Ryu to emit the exact shortest round-trip decimal string.
    let raw = serde_json::to_string(&abs).map_err(|_| JcsError::NonFiniteNumber)?;
    let (digits, n) = parse_ryu_decimal(&raw);

    if negative {
        out.push('-');
    }

    let k = digits.len() as i32;
    if k <= n && n <= 21 {
        // Integer representation without decimal point: d_1..d_k followed by (n - k) zeros.
        out.push_str(&digits);
        for _ in 0..(n - k) {
            out.push('0');
        }
    } else if 0 < n && n <= 21 {
        // Fixed decimal with digits on both sides of '.'.
        let split = n as usize;
        out.push_str(&digits[..split]);
        out.push('.');
        out.push_str(&digits[split..]);
    } else if -6 < n && n <= 0 {
        // Small fixed decimal: 0.000...d_1..d_k.
        out.push_str("0.");
        for _ in 0..(-n) {
            out.push('0');
        }
        out.push_str(&digits);
    } else {
        // Scientific notation: d_1(.d_2..d_k)?e(+|-)exp (no leading zeros in exponent).
        out.push_str(&digits[..1]);
        if k > 1 {
            out.push('.');
            out.push_str(&digits[1..]);
        }
        let exp = n - 1;
        out.push('e');
        if exp >= 0 {
            out.push('+');
            use std::fmt::Write;
            let _ = write!(out, "{exp}");
        } else {
            use std::fmt::Write;
            let _ = write!(out, "{exp}");
        }
    }

    Ok(())
}

/// Parse a positive finite decimal/scientific string from Ryu into `(significant_digits, n)`
/// such that `value == 0.<significant_digits> * 10^n`, with no leading or trailing zeros in
/// `significant_digits`.
fn parse_ryu_decimal(raw: &str) -> (String, i32) {
    let (mantissa, exp_part) = match raw.find(['e', 'E']) {
        Some(pos) => (&raw[..pos], raw[pos + 1..].parse::<i32>().unwrap_or(0)),
        None => (raw, 0),
    };

    let (int_part, frac_part) = match mantissa.find('.') {
        Some(pos) => (&mantissa[..pos], &mantissa[pos + 1..]),
        None => (mantissa, ""),
    };

    let mut all_digits = String::with_capacity(int_part.len() + frac_part.len());
    all_digits.push_str(int_part);
    all_digits.push_str(frac_part);

    // Strip leading zeros and adjust `n` (position of decimal point relative to first nonzero digit).
    let leading_zeros = all_digits.bytes().take_while(|&b| b == b'0').count();
    let trimmed = all_digits[leading_zeros..].trim_end_matches('0');
    let n = (int_part.len() as i32) - (leading_zeros as i32) + exp_part;

    (trimmed.to_string(), n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sorts_keys_recursively_and_compacts() {
        let val = json!({
            "z": 1,
            "a": { "d": true, "b": null, "c": [3, 2, 1] },
            "m": "hello"
        });
        assert_eq!(
            canonicalize_json(&val).unwrap(),
            r#"{"a":{"b":null,"c":[3,2,1],"d":true},"m":"hello","z":1}"#
        );
    }

    #[test]
    fn normalizes_whole_and_negative_zero_floats() {
        let val = json!({
            "one": 1.0,
            "zero": 0.0,
            "neg_zero": -0.0,
            "neg_whole": -42.0,
            "frac": 0.75,
            "six_dec": 0.123456
        });
        assert_eq!(
            canonicalize_json(&val).unwrap(),
            r#"{"frac":0.75,"neg_whole":-42,"neg_zero":0,"one":1,"six_dec":0.123456,"zero":0}"#
        );
    }

    #[test]
    fn preserves_utf8_unescaped_and_escapes_control_chars() {
        let val = json!({
            "unicode": "São Paulo — €500 日本語",
            "controls": "a\nb\tc\x01\"\\"
        });
        assert_eq!(
            canonicalize_json(&val).unwrap(),
            "{\"controls\":\"a\\nb\\tc\\u0001\\\"\\\\\",\"unicode\":\"São Paulo — €500 日本語\"}"
        );
    }

    #[test]
    fn rfc8785_es6_float_boundary_cases() {
        assert_eq!(format_jcs_f64(0.0).unwrap(), "0");
        assert_eq!(format_jcs_f64(-0.0).unwrap(), "0");
        assert_eq!(format_jcs_f64(1.0).unwrap(), "1");
        assert_eq!(format_jcs_f64(100.0).unwrap(), "100");
        assert_eq!(format_jcs_f64(1e-6).unwrap(), "0.000001");
        assert_eq!(format_jcs_f64(1e-7).unwrap(), "1e-7");
        assert_eq!(format_jcs_f64(1e20).unwrap(), "100000000000000000000");
        assert_eq!(format_jcs_f64(1e21).unwrap(), "1e+21");
        assert_eq!(format_jcs_f64(1.5e21).unwrap(), "1.5e+21");
        assert_eq!(format_jcs_f64(f64::NAN), Err(JcsError::NonFiniteNumber));
        assert_eq!(format_jcs_f64(f64::INFINITY), Err(JcsError::NonFiniteNumber));
    }
}
