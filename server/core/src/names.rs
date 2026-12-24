//! Comparison of player names regardless of capitals, accents and the order of the words.

/// One space after a comma: "Muster,Kim" is "Muster, Kim".
pub fn tidy(name: &str) -> String {
    name.split(',').map(str::trim).collect::<Vec<_>>().join(", ").trim().to_owned()
}

/// Lower case without accents. With `german`, umlauts are written out: "Müller" is "mueller" instead of "muller".
fn fold(text: &str, german: bool) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars().flat_map(char::to_lowercase) {
        out.push_str(match c {
            'ä' if german => "ae",
            'ö' if german => "oe",
            'ü' if german => "ue",
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' => "a",
            'æ' => "ae",
            'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' => "c",
            'ď' | 'đ' | 'ð' => "d",
            'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' => "e",
            'ĝ' | 'ğ' | 'ġ' | 'ģ' => "g",
            'ĥ' | 'ħ' => "h",
            'ì' | 'í' | 'î' | 'ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' | 'ı' => "i",
            'ĳ' => "ij",
            'ĵ' => "j",
            'ķ' | 'ĸ' => "k",
            'ĺ' | 'ļ' | 'ľ' | 'ŀ' | 'ł' => "l",
            'ñ' | 'ń' | 'ņ' | 'ň' | 'ŉ' | 'ŋ' => "n",
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ŏ' | 'ő' => "o",
            'œ' => "oe",
            'ŕ' | 'ŗ' | 'ř' => "r",
            'ś' | 'ŝ' | 'ş' | 'š' | 'ș' => "s",
            'ß' => "ss",
            'ţ' | 'ť' | 'ŧ' | 'ț' => "t",
            'þ' => "th",
            'ù' | 'ú' | 'û' | 'ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' => "u",
            'ŵ' => "w",
            'ý' | 'ÿ' | 'ŷ' => "y",
            'ź' | 'ż' | 'ž' => "z",
            // Accents that follow their letter as a character of their own.
            '\u{300}'..='\u{36f}' => "",
            _ => {
                out.push(c);
                continue;
            }
        });
    }
    out
}

/// What is stored next to a name for searching and sorting: the name without accents, then, if they differ, with
/// umlauts written out and just in lower case. The last part makes keys equal only for the same spelling.
pub fn key(name: &str) -> String {
    let name = tidy(name);
    let lower = name.to_lowercase();
    if lower.is_ascii() {
        return lower;
    }
    let mut parts = vec![fold(&name, false)];
    for other in [fold(&name, true), lower] {
        if !parts.contains(&other) {
            parts.push(other);
        }
    }
    parts.join("\n")
}

/// The words of a typed name, each in the forms that count as a hit when they occur in a key.
pub fn words(text: &str) -> Vec<Vec<String>> {
    let forms = |word: &str| {
        let (plain, german) = (fold(word, false), fold(word, true));
        if plain == german { vec![plain] } else { vec![plain, german] }
    };
    let words = text.split(|c: char| c.is_whitespace() || c == ',').map(|w| w.trim_matches('.'));
    let found: Vec<_> = words.filter(|w| !w.is_empty()).take(8).map(forms).collect();
    // Only punctuation: look for exactly that.
    if found.is_empty() && !text.trim().is_empty() { vec![forms(text.trim())] } else { found }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commas_get_one_space() {
        for name in ["Muster,Kim", "Muster ,Kim", " Muster,  Kim "] {
            assert_eq!(tidy(name), "Muster, Kim");
        }
        assert_eq!([tidy("Kim Muster"), tidy("Muster,"), tidy("")], ["Kim Muster", "Muster,", ""]);
    }

    #[test]
    fn keys_sort_without_accents_and_differ_by_spelling() {
        assert_eq!(key("MUSTER,Kim"), "muster, kim");
        assert_eq!(key("Müller, Jörg"), "muller, jorg\nmueller, joerg\nmüller, jörg");
        assert_eq!(key("ÖZDEMIR"), key("özdemir"));
        assert_ne!(key("Özdemir"), key("Ozdemir"));
        assert_eq!(key("Šarić, Łukasz").split('\n').next(), Some("saric, lukasz"));
        assert_eq!(key("Iva\u{301}n").split('\n').next(), Some("ivan"));
        assert_eq!(key("Иванов"), "иванов");
        assert!(key("Özdemir, A") > key("Ott, B") && key("Özdemir, A") < key("Paul, C"));
    }

    #[test]
    fn typed_words_have_every_form() {
        assert_eq!(words("Kim, Müller"), [vec!["kim"], vec!["muller", "mueller"]]);
        assert_eq!(words("Muster, K."), [["muster"], ["k"]]);
        assert_eq!(words(" , "), [[","]]);
        assert!(words("  ").is_empty());
    }
}
