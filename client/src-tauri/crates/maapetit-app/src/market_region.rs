//! Resolve the host's market once per launch so remote browsers share the same hint.
use maapetit_aggregator::AggregatorSource::{self, Cn, GametaAsia, GametaCht, GametaEu, GametaUs};
use serde::Serialize;
use std::sync::OnceLock;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Recommendation {
    source: AggregatorSource,
    reason: Reason,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Reason {
    Timezone,
    Region,
    Language,
    Fallback,
}

pub fn recommendation() -> Recommendation {
    static HOST: OnceLock<Recommendation> = OnceLock::new();
    *HOST.get_or_init(|| {
        let zone = iana_time_zone::get_timezone().unwrap_or_default();
        let locale = sys_locale::get_locale().unwrap_or_default();
        #[cfg(windows)]
        let region = windows_region();
        #[cfg(not(windows))]
        let region: Option<String> = None;
        resolve(&zone, region.as_deref(), &locale, cfg!(windows))
    })
}

#[cfg(windows)]
fn windows_region() -> Option<String> {
    use windows::Win32::Globalization::{
        GetGeoInfoW, GetUserGeoID, GEOCLASS_NATION, GEOID_NOT_AVAILABLE, GEO_ISO2,
    };
    // GetUserDefaultGeoName is unavailable before Windows 10 version 1709.
    let id = unsafe { GetUserGeoID(GEOCLASS_NATION) };
    if id == GEOID_NOT_AVAILABLE {
        return None;
    }
    let mut name = [0u16; 3];
    // The binding passes the slice length. ISO 3166 alpha-2 plus the NUL is three units.
    let len = unsafe { GetGeoInfoW(id, GEO_ISO2, Some(&mut name), 0) };
    (len == 3).then(|| String::from_utf16_lossy(&name[..2]))
}

fn from_zone(zone: &str) -> Option<AggregatorSource> {
    match zone {
        "Asia/Shanghai" | "Asia/Urumqi" | "Asia/Chongqing" | "Asia/Chungking" | "Asia/Harbin"
        | "Asia/Kashgar" | "PRC" => Some(Cn),
        "Asia/Taipei" | "Asia/Hong_Kong" | "Asia/Macau" | "Asia/Macao" | "Hongkong" | "ROC" => {
            Some(GametaCht)
        }
        "Asia/Yerevan"
        | "Asia/Baku"
        | "Asia/Tbilisi"
        | "Asia/Aden"
        | "Asia/Amman"
        | "Asia/Baghdad"
        | "Asia/Bahrain"
        | "Asia/Beirut"
        | "Asia/Damascus"
        | "Asia/Dubai"
        | "Asia/Famagusta"
        | "Asia/Gaza"
        | "Asia/Hebron"
        | "Asia/Istanbul"
        | "Asia/Jerusalem"
        | "Asia/Kuwait"
        | "Asia/Muscat"
        | "Asia/Nicosia"
        | "Asia/Qatar"
        | "Asia/Riyadh"
        | "Asia/Tehran"
        | "Asia/Tel_Aviv"
        | "Turkey"
        | "Israel"
        | "Iran"
        | "GB"
        | "GB-Eire"
        | "Eire"
        | "Egypt"
        | "Poland"
        | "Portugal"
        | "Iceland"
        | "W-SU"
        | "Atlantic/Canary"
        | "Atlantic/Azores"
        | "Atlantic/Reykjavik"
        | "Atlantic/Faroe"
        | "Atlantic/Faeroe"
        | "Atlantic/Jan_Mayen"
        | "Atlantic/St_Helena"
        | "Arctic/Longyearbyen"
        | "Atlantic/Madeira"
        | "Atlantic/Cape_Verde"
        | "Indian/Mahe"
        | "Indian/Mayotte"
        | "Indian/Comoro"
        | "Indian/Kerguelen"
        | "Indian/Reunion"
        | "Indian/Mauritius"
        | "Indian/Antananarivo" => Some(GametaEu),
        "Pacific/Honolulu"
        | "Pacific/Easter"
        | "Pacific/Galapagos"
        | "Pacific/Johnston"
        | "Atlantic/Bermuda"
        | "Atlantic/Stanley"
        | "Atlantic/South_Georgia"
        | "Cuba"
        | "Jamaica"
        | "HST" => Some(GametaUs),
        "Japan" | "ROK" | "Singapore" | "NZ" | "NZ-CHAT" => Some(GametaAsia),
        _ => match zone.split_once('/')?.0 {
            "America" | "US" | "Canada" | "Brazil" | "Mexico" | "Chile" => Some(GametaUs),
            "Europe" | "Africa" => Some(GametaEu),
            "Asia" | "Australia" | "Pacific" | "Indian" => Some(GametaAsia),
            _ => None,
        },
    }
}

fn from_region(region: &str) -> Option<AggregatorSource> {
    match region {
        "CN" => Some(Cn),
        "HK" | "MO" | "TW" => Some(GametaCht),
        "JP" | "KR" | "KP" | "MN" | "VN" | "TH" | "MY" | "SG" | "ID" | "PH" | "BN" | "MM"
        | "KH" | "LA" | "TL" | "IN" | "PK" | "BD" | "LK" | "NP" | "BT" | "MV" | "AF" | "KZ"
        | "UZ" | "KG" | "TM" | "TJ" | "AU" | "NZ" | "FJ" | "PG" | "WS" | "TO" | "VU" | "GU"
        | "NC" | "PF" | "SB" | "MH" | "FM" | "KI" | "PW" | "TV" | "NR" | "AS" | "CK" | "MP"
        | "NF" | "NU" | "PN" | "TK" | "WF" | "CX" | "CC" | "IO" => Some(GametaAsia),
        "US" | "CA" | "MX" | "AR" | "BO" | "BR" | "CL" | "CO" | "EC" | "GF" | "GY" | "PE"
        | "PY" | "SR" | "UY" | "VE" | "BZ" | "CR" | "GT" | "HN" | "NI" | "PA" | "SV" | "CU"
        | "DO" | "HT" | "PR" | "JM" | "TT" | "BS" | "GL" | "AG" | "BB" | "DM" | "GD" | "KN"
        | "LC" | "VC" | "AI" | "AW" | "BL" | "BM" | "BQ" | "CW" | "FK" | "GP" | "GS" | "KY"
        | "MF" | "MQ" | "MS" | "PM" | "SX" | "TC" | "VG" | "VI" => Some(GametaUs),
        "GB" | "UK" | "IE" | "FR" | "DE" | "BE" | "NL" | "LU" | "ES" | "PT" | "IT" | "CH"
        | "AT" | "PL" | "CZ" | "HU" | "SK" | "SI" | "HR" | "BA" | "RS" | "ME" | "MK" | "AL"
        | "GR" | "BG" | "RO" | "MD" | "UA" | "BY" | "RU" | "LT" | "LV" | "EE" | "FI" | "SE"
        | "NO" | "DK" | "IS" | "CY" | "MT" | "AD" | "LI" | "MC" | "SM" | "VA" | "TR" | "IL"
        | "PS" | "LB" | "JO" | "SY" | "IQ" | "IR" | "SA" | "KW" | "BH" | "QA" | "AE" | "OM"
        | "YE" | "AM" | "AZ" | "GE" | "EG" | "DZ" | "MA" | "TN" | "LY" | "ZA" | "NG" | "GH"
        | "KE" | "ET" | "TZ" | "UG" | "SD" | "SS" | "AO" | "BJ" | "BW" | "BF" | "BI" | "CV"
        | "CM" | "CF" | "TD" | "KM" | "CG" | "CD" | "CI" | "DJ" | "GQ" | "ER" | "SZ" | "GA"
        | "GM" | "GN" | "GW" | "LS" | "LR" | "MG" | "MW" | "ML" | "MR" | "MU" | "MZ" | "NA"
        | "NE" | "RW" | "ST" | "SN" | "SC" | "SL" | "SO" | "TG" | "ZM" | "ZW" | "AX" | "FO"
        | "GG" | "GI" | "IM" | "JE" | "SJ" | "EH" | "RE" | "SH" | "YT" | "TF" => Some(GametaEu),
        _ => None,
    }
}

fn resolve(zone: &str, region: Option<&str>, locale: &str, windows: bool) -> Recommendation {
    let locale = locale.to_ascii_lowercase();
    let mut parts = locale.split(['-', '_']);
    let language = parts.next().unwrap_or_default();
    let mut country = parts.next();
    let traditional = country == Some("hant");
    if country.is_some_and(|part| part.len() == 4) {
        country = parts.next();
    }
    let locale_region = country.unwrap_or_default().to_ascii_uppercase();
    let region = region
        .filter(|code| from_region(code).is_some())
        .unwrap_or(&locale_region);
    // Windows' China Standard Time groups mainland China, Hong Kong and Macao.
    if windows && matches!(zone, "Asia/Shanghai" | "PRC") && matches!(region, "HK" | "MO") {
        return Recommendation {
            source: GametaCht,
            reason: Reason::Region,
        };
    }
    if let Some(source) = from_zone(zone) {
        return Recommendation {
            source,
            reason: Reason::Timezone,
        };
    }
    if let Some(source) = from_region(region) {
        return Recommendation {
            source,
            reason: Reason::Region,
        };
    }
    let source = match language {
        "zh" if traditional => GametaCht,
        "zh" => Cn,
        "ja" | "ko" | "vi" | "th" | "id" | "ms" | "hi" => GametaAsia,
        "de" | "fr" | "es" | "it" | "pt" | "ru" | "pl" | "nl" | "sv" | "da" | "fi" | "no"
        | "uk" | "tr" | "ar" => GametaEu,
        "en" => GametaUs,
        _ => {
            return Recommendation {
                source: Cn,
                reason: Reason::Fallback,
            }
        }
    };
    Recommendation {
        source,
        reason: Reason::Language,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zone_precedes_locale_and_distinguishes_utc_plus_eight() {
        for (zone, expected) in [
            ("Asia/Shanghai", Cn),
            ("Asia/Urumqi", Cn),
            ("Asia/Hong_Kong", GametaCht),
            ("Asia/Taipei", GametaCht),
            ("Asia/Macao", GametaCht),
            ("Asia/Singapore", GametaAsia),
            ("Asia/Tokyo", GametaAsia),
            ("Asia/Seoul", GametaAsia),
            ("Asia/Ho_Chi_Minh", GametaAsia),
            ("Australia/Perth", GametaAsia),
            ("Asia/Dubai", GametaEu),
            ("Asia/Tbilisi", GametaEu),
            ("Asia/Yerevan", GametaEu),
            ("Asia/Baku", GametaEu),
            ("Indian/Mayotte", GametaEu),
            ("Indian/Comoro", GametaEu),
            ("Indian/Mahe", GametaEu),
            ("Indian/Maldives", GametaAsia),
            ("Africa/Cairo", GametaEu),
            ("Europe/London", GametaEu),
            ("America/New_York", GametaUs),
            ("US/Pacific", GametaUs),
            ("America/Sao_Paulo", GametaUs),
            ("Pacific/Honolulu", GametaUs),
        ] {
            assert_eq!(
                resolve(zone, None, "zh-CN", false),
                Recommendation {
                    source: expected,
                    reason: Reason::Timezone
                },
                "{zone}"
            );
        }
        assert_eq!(
            resolve("Asia/Shanghai", Some("US"), "en-US", true).source,
            Cn
        );
        assert_eq!(
            resolve("Asia/Shanghai", Some("HK"), "en-US", true).source,
            GametaCht
        );
        assert_eq!(
            resolve("Asia/Shanghai", Some("MO"), "zh-CN", true).source,
            GametaCht
        );
    }

    #[test]
    fn region_language_and_failure_fallbacks() {
        for locale in ["en-GB", "en-JE", "en-GG", "en-IM"] {
            let result = resolve("UTC", Some("001"), locale, true);
            assert_eq!(result.source, GametaEu);
            assert_eq!(result.reason, Reason::Region);
        }
        assert_eq!(resolve("UTC", None, "fr-GP", false).source, GametaUs);
        assert_eq!(
            resolve("Asia/Shanghai", Some("XX"), "zh-HK", true).source,
            GametaCht
        );
        assert_eq!(resolve("UTC", Some("DE"), "en-US", true).source, GametaEu);
        assert_eq!(
            resolve("Unknown", None, "zh_Hans_SG", false).source,
            GametaAsia
        );
        assert_eq!(resolve("", None, "zh-Hant", false).source, GametaCht);
        assert_eq!(resolve("", None, "en", false).source, GametaUs);
        assert_eq!(resolve("", None, "vi", false).source, GametaAsia);
        assert_eq!(resolve("", None, "fr", false).source, GametaEu);
        assert_eq!(
            resolve("", None, "", false),
            Recommendation {
                source: Cn,
                reason: Reason::Fallback
            }
        );
    }
}
