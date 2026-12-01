#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    if let Some(code) = iwxa_atlas::planning_head_cli() {
        std::process::exit(code);
    }
    if let Some(code) = iwxa_atlas::planning_review_cli() {
        std::process::exit(code);
    }
    iwxa_atlas::run();
}
