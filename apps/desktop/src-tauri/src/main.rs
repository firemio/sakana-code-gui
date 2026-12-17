// The binary is a door into the library; everything lives there so tests and
// other shells can link the same code.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    sakana_code_gui_lib::run();
}
