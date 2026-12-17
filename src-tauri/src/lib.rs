// Обёртка Tauri: системное окно с WebView2, без собственных команд и плагинов.
// Настройки, история и кэш курсов хранятся в localStorage WebView2.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Не удалось запустить Valuta");
}
