import os
import subprocess

source_img = "src/assets/images/nexora_app_icon_1788363144406.jpg"
res_dir = "android/app/src/main/res"

densities = {
    "mipmap-mdpi": (48, 108),
    "mipmap-hdpi": (72, 162),
    "mipmap-xhdpi": (96, 216),
    "mipmap-xxhdpi": (144, 324),
    "mipmap-xxxhdpi": (192, 432)
}

print(f"Generating Android launcher icons from {source_img}...")

for folder, (icon_size, fg_size) in densities.items():
    folder_path = os.path.join(res_dir, folder)
    os.makedirs(folder_path, exist_ok=True)
    
    # 1. Standard ic_launcher.png
    out_launcher = os.path.join(folder_path, "ic_launcher.png")
    subprocess.run(["convert", source_img, "-resize", f"{icon_size}x{icon_size}!", out_launcher], check=True)
    
    # 2. Round ic_launcher_round.png with circular mask
    out_round = os.path.join(folder_path, "ic_launcher_round.png")
    subprocess.run([
        "convert", source_img, "-resize", f"{icon_size}x{icon_size}!",
        "(", "+clone", "-alpha", "extract", "-draw", f"fill black polygon 0,0 0,{icon_size} {icon_size},{icon_size} {icon_size},0 fill white circle {icon_size/2},{icon_size/2} {icon_size/2},0", ")",
        "-alpha", "off", "-compose", "CopyOpacity", "-composite",
        out_round
    ], check=True)
    
    # 3. Adaptive foreground ic_launcher_foreground.png (108dp canvas)
    out_fg = os.path.join(folder_path, "ic_launcher_foreground.png")
    inner_size = int(fg_size * 0.72)
    subprocess.run([
        "convert", source_img, "-resize", f"{inner_size}x{inner_size}",
        "-background", "none", "-gravity", "center", "-extent", f"{fg_size}x{fg_size}",
        out_fg
    ], check=True)
    
    print(f"Generated icons for {folder}: {icon_size}x{icon_size}, round, and fg: {fg_size}x{fg_size}")

# Update splash screens with clean centered logo on white background
splash_folders = [
    "drawable",
    "drawable-port-mdpi", "drawable-port-hdpi", "drawable-port-xhdpi", "drawable-port-xxhdpi", "drawable-port-xxxhdpi",
    "drawable-land-mdpi", "drawable-land-hdpi", "drawable-land-xhdpi", "drawable-land-xxhdpi", "drawable-land-xxxhdpi"
]

for sfolder in splash_folders:
    s_path = os.path.join(res_dir, sfolder, "splash.png")
    if os.path.exists(s_path):
        # Identify current size
        out = subprocess.check_output(["identify", "-format", "%wx%h", s_path]).decode().strip()
        if "x" in out:
            w, h = out.split("x")
            min_dim = min(int(w), int(h))
            logo_size = int(min_dim * 0.5)
            subprocess.run([
                "convert", source_img, "-resize", f"{logo_size}x{logo_size}",
                "-background", "#FFFFFF", "-gravity", "center", "-extent", f"{w}x{h}",
                s_path
            ], check=True)
            print(f"Updated splash in {sfolder} ({w}x{h})")

# Also update web favicon / logo in public or dist if needed
os.makedirs("public", exist_ok=True)
subprocess.run(["convert", source_img, "-resize", "512x512", "public/nexora-logo.png"], check=True)
subprocess.run(["convert", source_img, "-resize", "192x192", "public/favicon.png"], check=True)

print("All Android launcher icons and splash screens generated successfully!")
