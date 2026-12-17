# Генерация иконок приложения (PWA, Windows, Android) без внешних ассетов.
# Запуск: python scripts/make_icons.py
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
APP_ICONS = ROOT / "app" / "icons"
TAURI_ICONS = ROOT / "src-tauri" / "icons"
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"

C_TOP = (28, 138, 104)
C_BOTTOM = (9, 47, 39)
WHITE = (255, 255, 255, 255)
MINT = (150, 240, 207, 255)


def gradient(size):
    """Диагональный градиент изумрудных оттенков."""
    n = 96
    px = bytearray()
    for y in range(n):
        for x in range(n):
            t = (x + y) / (2 * (n - 1))
            px += bytes(round(C_TOP[i] + (C_BOTTOM[i] - C_TOP[i]) * t) for i in range(3))
    return Image.frombytes("RGB", (n, n), bytes(px)).resize((size, size), Image.BICUBIC).convert("RGBA")


def arrows_layer(size_units, color_top=WHITE, color_bottom=MINT):
    """Слой со стрелками обмена на прозрачном фоне, сетка 1024x1024."""
    W = size_units
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = W / 1024.0

    def line(points, width, fill):
        pts = [(x * k, y * k) for x, y in points]
        w = max(1, round(width * k))
        d.line(pts, fill=fill, width=w, joint="curve")
        r = w / 2
        for x, y in pts:  # круглые окончания и стыки
            d.ellipse((x - r, y - r, x + r, y + r), fill=fill)

    # Верхняя стрелка вправо
    line([(286, 398), (688, 398)], 96, color_top)
    line([(596, 306), (700, 398), (596, 490)], 96, color_top)
    # Нижняя стрелка влево
    line([(738, 626), (336, 626)], 96, color_bottom)
    line([(428, 534), (324, 626), (428, 718)], 96, color_bottom)
    return img


def rounded_icon(size, inset_symbol=1.0, full_bleed=False, rounded=True, radius_ratio=0.225):
    """Полная иконка: градиентный фон + стрелки."""
    S = 4
    W = size * S
    bg = gradient(W)
    if not full_bleed:
        mask = Image.new("L", (W, W), 0)
        md = ImageDraw.Draw(mask)
        r = int(W * radius_ratio)
        md.rounded_rectangle((0, 0, W - 1, W - 1), radius=r, fill=255)
        bg.putalpha(mask)
    elif not rounded:
        pass
    arrows = arrows_layer(W)
    if inset_symbol != 1.0:
        inner = round(W * inset_symbol)
        small = arrows.resize((inner, inner), Image.LANCZOS)
        layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
        off = (W - inner) // 2
        layer.paste(small, (off, off), small)
        arrows = layer
    bg.alpha_composite(arrows)
    return bg.resize((size, size), Image.LANCZOS)


def save(img, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)


def main():
    # --- PWA / веб ---
    icon512 = rounded_icon(512)
    save(icon512, APP_ICONS / "icon-512.png")
    save(rounded_icon(192), APP_ICONS / "icon-192.png")
    save(rounded_icon(512, inset_symbol=0.72, full_bleed=True), APP_ICONS / "icon-maskable-512.png")
    save(rounded_icon(180, inset_symbol=0.9, full_bleed=True), APP_ICONS / "apple-touch-icon.png")
    save(rounded_icon(64), APP_ICONS / "favicon.png")
    rounded_icon(256).save(APP_ICONS / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
    # маленькая версия для splash/уведомлений
    save(rounded_icon(128), APP_ICONS / "icon-128.png")

    # --- Windows / Tauri ---
    save(rounded_icon(32), TAURI_ICONS / "32x32.png")
    save(rounded_icon(128), TAURI_ICONS / "128x128.png")
    save(rounded_icon(256), TAURI_ICONS / "128x128@2x.png")
    save(icon512, TAURI_ICONS / "icon.png")
    rounded_icon(256).save(TAURI_ICONS / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

    # --- Android (если проект уже создан) ---
    if (ROOT / "android" / "app" / "src" / "main").exists():
        densities = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
        for name, k in densities.items():
            folder = ANDROID_RES / f"mipmap-{name}"
            save(rounded_icon(round(48 * k)), folder / "ic_launcher.png")
            # круглая версия
            rnd = rounded_icon(round(48 * k), full_bleed=True)
            mask = Image.new("L", rnd.size, 0)
            ImageDraw.Draw(mask).ellipse((0, 0, rnd.size[0] - 1, rnd.size[1] - 1), fill=255)
            rnd.putalpha(mask)
            save(rnd, folder / "ic_launcher_round.png")
            # foreground для adaptive icon: 108dp, стрелки в безопасной зоне
            fg_size = round(108 * k)
            S = 4
            fg = arrows_layer(fg_size * S)
            fg = fg.resize((fg_size, fg_size), Image.LANCZOS)
            save(fg, folder / "ic_launcher_foreground.png")
            # splash-иконка по центру
            sp_size = round(96 * k)
            save(rounded_icon(sp_size), folder / "splash_icon.png")

        anydpi = ANDROID_RES / "mipmap-anydpi-v26"
        anydpi.mkdir(parents=True, exist_ok=True)
        adaptive = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
'''
        for fname in ("ic_launcher.xml", "ic_launcher_round.xml"):
            (anydpi / fname).write_text(adaptive, encoding="utf-8")
        drawable = ANDROID_RES / "drawable"
        drawable.mkdir(parents=True, exist_ok=True)
        (drawable / "ic_launcher_background.xml").write_text('''<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient android:angle="315" android:startColor="#1C8A68" android:endColor="#092F27" android:type="linear" />
</shape>
''', encoding="utf-8")

        # Splash-экраны (портрет и альбомная ориентация) заменяют стандартные Capacitor.
        splash_sizes = {
            "drawable": (480, 320),
            "drawable-port-mdpi": (320, 480), "drawable-port-hdpi": (480, 800),
            "drawable-port-xhdpi": (720, 1280), "drawable-port-xxhdpi": (960, 1600), "drawable-port-xxxhdpi": (1280, 1920),
            "drawable-land-mdpi": (480, 320), "drawable-land-hdpi": (800, 480),
            "drawable-land-xhdpi": (1280, 720), "drawable-land-xxhdpi": (1600, 960), "drawable-land-xxxhdpi": (1920, 1280),
        }
        for folder_name, (w, h) in splash_sizes.items():
            folder_path = ANDROID_RES / folder_name
            if folder_path.exists():
                save(make_splash(w, h), folder_path / "splash.png")

    print("Icons generated.")


def make_splash(w, h):
    """Фирменный splash: изумрудный градиент, знак и название по центру."""
    base = gradient(max(w, h) // 2).resize((w, h), Image.BICUBIC)
    # Лёгкое затемнение к краям не нужно: градиент уже контрастный.
    img = base.copy()
    side = min(w, h)
    arrow_size = round(side * 0.34 * 4)
    arrows = arrows_layer(arrow_size).resize((round(side * 0.34), round(side * 0.34)), Image.LANCZOS)
    cx, cy = w // 2, h // 2
    offset_y = round(side * 0.05)
    img.alpha_composite(arrows, (cx - arrows.size[0] // 2, cy - arrows.size[1] // 2 - offset_y))

    from PIL import ImageFont
    font_size = round(side * 0.105)
    try:
        font = ImageFont.truetype(r"C:\Windows\Fonts\segoeuib.ttf", font_size)
    except OSError:
        try:
            font = ImageFont.truetype(r"C:\Windows\Fonts\arialbd.ttf", font_size)
        except OSError:
            font = ImageFont.load_default()
    d = ImageDraw.Draw(img)
    text = "Valuta"
    bbox = d.textbbox((0, 0), text, font=font)
    tx = cx - (bbox[2] - bbox[0]) // 2
    ty = cy + offset_y + round(side * 0.13) - (bbox[3] - bbox[1]) // 2 - bbox[1]
    d.text((tx, ty), text, font=font, fill=(255, 255, 255, 255))
    return img.convert("RGB")


if __name__ == "__main__":
    main()
