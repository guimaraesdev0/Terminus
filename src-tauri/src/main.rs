#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::var("TERMINUS_RUN_AS_CLI").as_deref() == Ok("1") {
        terminus_lib::cli::run_cli();
        return;
    }
    terminus_lib::run();
}
