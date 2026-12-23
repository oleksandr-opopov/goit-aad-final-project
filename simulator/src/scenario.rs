//! Генератор унікальних замовлень. Сценарій — це параметри (місто, дати, ночі, гості, бюджет, мова, шаблон).
//! Відбиток (fingerprint) з параметрів використовується для метрики унікальності.

use rand::rngs::StdRng;
use rand::seq::IndexedRandom;
use rand::{Rng, SeedableRng};

const CITIES: &[(&str, &str)] = &[
    ("Париж", "Paris"),
    ("Берлін", "Berlin"),
    ("Лондон", "London"),
    ("Рим", "Rome"),
    ("Стамбул", "Istanbul"),
];

const MONTHS_UK: [&str; 12] = [
    "січня", "лютого", "березня", "квітня", "травня", "червня",
    "липня", "серпня", "вересня", "жовтня", "листопада", "грудня",
];

const MONTHS_EN: [&str; 12] = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
];

const UK: &[&str] = &[
    "Забронюй готель у {city} з {date} на {nights} ночі, нас {party}. Бюджет до {budget} євро.",
    "Потрібен номер у {city}, заїзд {date}, виїзд через {nights} ночі. Гостей: {party}. Ліміт {budget} євро.",
    "Хочу зарезервувати житло в {city}: {date}, {nights} ночей, {party} гостя, до {budget} євро загалом.",
    "Бронюй {city}, {date}, {nights} н., {party} осіб, максимум {budget} євро.",
    "Підбери і забронюй готель у {city} на {date} ({nights} ночі) для {party} людей, бюджет {budget} євро.",
    "Є місце в {city} на {date}? Треба {nights} ночі, {party} гості, ціна не більше {budget} €.",
    "Оформи проживання в {city}: заїзд {date}, {nights} ночей, кількість гостей {party}, бюджет {budget} євро.",
    "Замов готель у {city} з {date} на {nights} дн., нас {party}, до {budget} євро.",
];

const EN: &[&str] = &[
    "Book a hotel in {city} from {date} for {nights} nights, {party} guests, budget {budget} EUR.",
    "I need a room in {city}, check-in {date}, {nights} nights, {party} people, max {budget} euros.",
];

#[derive(Debug, Clone)]
pub struct Scenario {
    pub text: String,
    pub fingerprint: String,
    pub city: &'static str,
    pub nights: u32,
    pub party: u32,
    pub budget: u32,
}

impl Scenario {
    pub fn preview(&self) -> String {
        let head: String = self.text.chars().take(90).collect();
        if head.chars().count() < self.text.chars().count() { format!("{head}…") } else { head }
    }
}

pub struct Generator {
    rng: StdRng,
}

impl Generator {
    pub fn new(seed: u64) -> Self {
        Self { rng: StdRng::seed_from_u64(seed) }
    }

    pub fn rng(&mut self) -> &mut StdRng {
        &mut self.rng
    }

    pub fn next_scenario(&mut self) -> Scenario {
        let r = &mut self.rng;
        let en = r.random_bool(0.2);
        let (city_uk, city_en) = *CITIES.choose(r).expect("CITIES не порожній");
        let city = if en { city_en } else { city_uk };
        let month = r.random_range(0..12usize);
        let day = r.random_range(1..=28u32);
        let date = if r.random_bool(0.5) {
            format!("2027-{:02}-{:02}", month + 1, day)
        } else if en {
            format!("{day} {}", MONTHS_EN[month])
        } else {
            format!("{day} {}", MONTHS_UK[month])
        };
        let nights = r.random_range(1..=14u32);
        let party = r.random_range(1..=6u32);
        let budget = r.random_range(4..=30u32) * 50;
        let pool = if en { EN } else { UK };
        let tpl_idx = r.random_range(0..pool.len());
        let mut text = pool[tpl_idx]
            .replace("{city}", city)
            .replace("{date}", &date)
            .replace("{nights}", &nights.to_string())
            .replace("{party}", &party.to_string())
            .replace("{budget}", &budget.to_string());
        if r.random_bool(0.08) {
            text.push_str(if en { " Thanks!" } else { " Дякую, будь ласка, швидко." });
        }
        let lang = if en { "en" } else { "uk" };
        let fingerprint = format!("{city}|{date}|{nights}|{party}|{budget}|{lang}|{tpl_idx}");
        Scenario { text, fingerprint, city, nights, party, budget }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn same_seed_gives_same_scenarios() {
        let mut a = Generator::new(7);
        let mut b = Generator::new(7);
        for _ in 0..50 {
            assert_eq!(a.next_scenario().text, b.next_scenario().text);
        }
    }

    #[test]
    fn scenarios_are_mostly_unique() {
        let mut g = Generator::new(1);
        let set: HashSet<String> = (0..1000).map(|_| g.next_scenario().fingerprint).collect();
        assert!(set.len() >= 990, "унікальних лише {} з 1000", set.len());
    }

    #[test]
    fn placeholders_are_filled() {
        let mut g = Generator::new(3);
        for _ in 0..200 {
            let s = g.next_scenario();
            assert!(!s.text.contains('{') && !s.text.contains('}'), "залишився плейсхолдер: {}", s.text);
        }
    }
}
