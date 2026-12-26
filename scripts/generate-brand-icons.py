"""Rasterize the Buildsys mark into favicon, app, Apple, and manifest icons.

Geometry matches src/app/icon.svg: a #101012 tile, the three-node graph in
#fafafa, and the top destination in accent #60a5fa. Small sizes are drawn
independently so the 16px tab icon stays a graph instead of collapsing.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
SURFACE = (16, 16, 18, 255)
PAGE = (9, 9, 11, 255)
INK = (250, 250, 250, 255)
ACCENT = (96, 165, 250, 255)

# icon.svg viewBox is 64. Values are in that space.
NODES = (
    (16, 32, 5, INK),
    (30, 32, 4, INK),
    (46, 21, 5, ACCENT),
    (46, 43, 5, INK),
)
STROKES = (
    ((16, 32), (30, 32)),
    ((30, 32), (46, 21)),
    ((30, 32), (46, 43)),
)


def _scale_point(x: float, y: float, size: int, inset: float) -> tuple[float, float]:
    inner = size * (1 - 2 * inset)
    origin = size * inset
    return origin + (x / 64) * inner, origin + (y / 64) * inner


def draw_icon(size: int, *, rounded: bool = True, fill: tuple[int, int, int, int] = SURFACE, inset: float = 0.0) -> Image.Image:
    """Draw one square icon. `inset` keeps the mark inside a maskable safe zone."""
    supersample = 8 if size <= 64 else 4
    canvas = size * supersample
    image = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0) if rounded else fill)
    draw = ImageDraw.Draw(image)

    if rounded:
        radius = max(2, round(canvas * 14 / 64))
        draw.rounded_rectangle((0, 0, canvas - 1, canvas - 1), radius=radius, fill=fill)
    else:
        draw.rectangle((0, 0, canvas, canvas), fill=fill)

    # Thicken the graph at tab sizes so the fork stays readable after downscale.
    stroke = 3.5
    node_boost = 1.0
    if size <= 16:
        stroke = 5.2
        node_boost = 1.18
    elif size <= 32:
        stroke = 4.2
        node_boost = 1.08

    width = max(1, round((stroke / 64) * canvas * (1 - 2 * inset)))
    for (x1, y1), (x2, y2) in STROKES:
        draw.line(
            [_scale_point(x1, y1, canvas, inset), _scale_point(x2, y2, canvas, inset)],
            fill=INK,
            width=width,
        )

    for x, y, radius, color in NODES:
        cx, cy = _scale_point(x, y, canvas, inset)
        r = (radius * node_boost / 64) * canvas * (1 - 2 * inset)
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=color)

    return image.resize((size, size), Image.Resampling.LANCZOS)


def save_png(image: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="PNG")
    print(f"wrote {path.relative_to(ROOT)} {image.size}")


def save_ico(path: Path) -> None:
    frames = [draw_icon(size) for size in (16, 32, 48)]
    path.parent.mkdir(parents=True, exist_ok=True)
    frames[-1].save(path, format="ICO", sizes=[(16, 16), (32, 32), (48, 48)], append_images=frames[:-1])
    print(f"wrote {path.relative_to(ROOT)} 16/32/48")


def main() -> None:
    save_ico(ROOT / "src" / "app" / "favicon.ico")
    save_png(draw_icon(48), ROOT / "src" / "app" / "icon1.png")
    save_png(draw_icon(192), ROOT / "src" / "app" / "icon2.png")
    # Apple home-screen icons are masked by iOS, so fill the square.
    save_png(draw_icon(180, rounded=False), ROOT / "src" / "app" / "apple-icon.png")
    save_png(draw_icon(192), ROOT / "public" / "icon-192.png")
    save_png(draw_icon(512), ROOT / "public" / "icon-512.png")
    save_png(
        draw_icon(512, rounded=False, fill=PAGE, inset=0.1),
        ROOT / "public" / "icon-512-maskable.png",
    )


if __name__ == "__main__":
    main()
