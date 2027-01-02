//! Local description lookup only. Matching a description is never a capability.
use super::Card;
use std::collections::{BTreeMap, BTreeSet};

fn han(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}' | '\u{20000}'..='\u{323af}')
}

pub(super) fn tokens(text: &str) -> Vec<String> {
    let mut result = Vec::new();
    let mut word = String::new();
    let mut previous = None;
    for c in text.chars().chain([' ']) {
        if !han(c) && c.is_alphanumeric() {
            word.extend(c.to_lowercase());
            previous = None;
            continue;
        }
        if !word.is_empty() {
            match word.as_str() {
                "ppt" | "pptx" | "slides" | "powerpoint" => result.extend(tokens("幻灯片")),
                "xls" | "xlsx" | "excel" | "spreadsheet" => result.push("表格".into()),
                "doc" | "docx" | "word" | "document" => result.push("文档".into()),
                "layout" => result.push("版式".into()),
                "formula" | "formulas" => result.push("公式".into()),
                _ => result.push(std::mem::take(&mut word)),
            }
            word.clear();
        }
        if han(c) {
            if let Some(prev) = previous {
                result.push(String::from_iter([prev, c]));
            }
            previous = Some(c);
        } else {
            previous = None;
        }
    }
    result
}

fn scores(cards: &[Card], query: &BTreeSet<String>, text: fn(&Card) -> &str) -> Vec<f64> {
    let mut frequency = BTreeMap::new();
    let mut total = 0usize;
    let docs: Vec<_> = cards
        .iter()
        .map(|card| {
            let words = tokens(text(card));
            total += words.len();
            let mut hits = BTreeMap::new();
            for term in &words {
                if let Some(word) = query.get(term) {
                    *hits.entry(word).or_insert(0usize) += 1;
                }
            }
            for word in hits.keys() {
                *frequency.entry(*word).or_insert(0usize) += 1;
            }
            (hits, words.len())
        })
        .collect();
    if total == 0 {
        return vec![0.0; cards.len()];
    }
    let n = cards.len() as f64;
    let avg_len = total as f64 / n;
    docs.into_iter()
        .map(|(hits, len)| {
            let normal = 1.5 * (0.25 + 0.75 * len as f64 / avg_len);
            hits.into_iter()
                .map(|(term, f)| {
                    let df = frequency[term] as f64;
                    let idf = ((n - df + 0.5) / (df + 0.5)).ln_1p();
                    idf * 2.5 * f as f64 / (f as f64 + normal)
                })
                .sum()
        })
        .collect()
}

pub(super) fn hints(query: &str, cards: &[Card]) -> Vec<String> {
    if cards.is_empty() {
        return Vec::new();
    }
    let query = tokens(query).into_iter().collect();
    let positive = scores(cards, &query, |c| &c.positive);
    let negative = scores(cards, &query, |c| &c.negative);
    let mut ranked: Vec<_> = cards
        .iter()
        .zip(positive)
        .zip(negative)
        .filter_map(|((card, pos), neg)| (pos > neg).then_some((&card.id, pos - neg)))
        .collect();
    ranked.sort_by(|(a, x), (b, y)| y.total_cmp(x).then(a.cmp(b)));
    let Some((_, best)) = ranked.first() else {
        return Vec::new();
    };
    ranked
        .iter()
        .take(3)
        .take_while(|(_, score)| *score >= 0.30 * best)
        .map(|(id, _)| (*id).clone())
        .collect()
}
