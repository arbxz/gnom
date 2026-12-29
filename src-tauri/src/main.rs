// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `gnom mcp` is the assistant connector: no window, MCP over stdin and stdout.
    if std::env::args_os().nth(1).is_some_and(|a| a == "mcp") {
        gnom_lib::serve_assistant()
    } else {
        gnom_lib::run()
    }
}
