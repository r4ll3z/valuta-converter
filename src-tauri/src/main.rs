// Точка входа Windows-приложения (Tauri). Вся логика конвертера — в web-части.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    valuta_lib::run()
}
