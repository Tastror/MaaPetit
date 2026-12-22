//! Account journals, fishing history and redemption catalogs shared by both transports.
mod account_rules;
mod account_state;
mod backpack;
mod bot_stats;
mod cuisine;
mod fishing_report;
mod fishing_stats;
mod harvest_stats;
mod ingredient_groups;
mod ledger;
mod redeem_codes;
mod report_stats;
mod sessions;
mod stats_query;

pub use account_state::{AlbumSyncError, get_account_state, read_album_sync};
pub use bot_stats::{resolve_bot_stats_account, BotStatsAccount};
pub use cuisine::{get_cuisine_record, update_cuisine_record};
pub use fishing_report::{fishing_report_stats, fishing_report_totals};
pub use fishing_stats::{
    build_fishing_stats_readonly, clear_fishing_stats, get_fishing_stats,
    get_bot_fishing_stats_readonly, get_fishing_stats_readonly, island_fishing_keys,
};
pub use harvest_stats::{
    build_harvest_stats_readonly, build_harvest_stats_response, clear_harvest_stats,
    get_harvest_stats, island_harvest_keys, island_harvest_session,
};
pub use ingredient_groups::{get_ingredient_groups, update_ingredient_groups};
pub use redeem_codes::{get_redeem_codes_state, set_redeem_code_status};
pub use report_stats::{FishingMetric, FishingReportStats, FishingStop};
pub use sessions::{FishingRun, track_fishing_run};
pub use stats_query::delete_stats_account;

/// Reserve a new directory atomically even when tests share a process or a PID is reused.
#[cfg(test)]
fn make_temp_root(tag: &str) -> std::path::PathBuf {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    loop {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let path = std::env::temp_dir().join(format!("maapetit-account-{tag}-{pid}-{id}"));
        match std::fs::create_dir(&path) {
            Ok(()) => return path,
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => panic!("cannot reserve test directory: {err}"),
        }
    }
}
