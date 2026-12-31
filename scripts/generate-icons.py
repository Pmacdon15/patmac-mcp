"""Generate the Patmac MCP icons from one geometry.

Writes app/icon.svg, app/favicon.ico (16, 32, 48 px PNG frames),
app/apple-icon.png (180 px) and public/icon-192.png / public/icon-512.png.
Needs Python 3 and Pillow. Run from the repo root:

    python3 scripts/generate-icons.py
"""

from __future__ import annotations

import io
import struct
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent

INK = '#17140f'
PAPER = '#f2eee3'
ACID = '#c8f031'
TOMATO = '#ff5b2e'

# Geometry on a 64-unit canvas.
RADIUS = 13
JACK = (19.0, 21.0)  # socket, top left
PLUG = (45.0, 43.0)  # socket, bottom right
CABLE = (JACK, (19.0, 52.0), (45.0, 12.0), PLUG)  # cubic Bezier
CABLE_WIDTH = 7.5
JACK_R = 9.0
JACK_RING = 4.0
JACK_PIN_R = 3.2
SPARK_R = 2.6
SPARK = (47.0, 16.0)


def svg() -> str:
    (x0, y0), (x1, y1), (x2, y2), (x3, y3) = CABLE
    ring_r = JACK_R - JACK_RING / 2
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
\t<title>Patmac MCP</title>
\t<rect fill="{INK}" height="64" rx="{RADIUS}" width="64"/>
\t<path d="M{x0:g} {y0:g}C{x1:g} {y1:g} {x2:g} {y2:g} {x3:g} {y3:g}" fill="none" stroke="{ACID}" stroke-linecap="round" stroke-width="{CABLE_WIDTH:g}"/>
\t<circle cx="{JACK[0]:g}" cy="{JACK[1]:g}" fill="{INK}" r="{ring_r:g}" stroke="{PAPER}" stroke-width="{JACK_RING:g}"/>
\t<circle cx="{JACK[0]:g}" cy="{JACK[1]:g}" fill="{PAPER}" r="{JACK_PIN_R:g}"/>
\t<circle cx="{PLUG[0]:g}" cy="{PLUG[1]:g}" fill="{INK}" r="{ring_r:g}" stroke="{PAPER}" stroke-width="{JACK_RING:g}"/>
\t<circle cx="{PLUG[0]:g}" cy="{PLUG[1]:g}" fill="{ACID}" r="{JACK_PIN_R:g}"/>
\t<circle cx="{SPARK[0]:g}" cy="{SPARK[1]:g}" fill="{TOMATO}" r="{SPARK_R:g}"/>
</svg>
'''


def bezier(t: float):
    (x0, y0), (x1, y1), (x2, y2), (x3, y3) = CABLE
    u = 1 - t
    x = u**3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t**3 * x3
    y = u**3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t**3 * y3
    return x, y


def render(size: int, *, rounded: bool = True) -> Image.Image:
    """Draw at 8x and scale down for smooth edges."""
    ss = 8
    s = size * ss / 64
    img = Image.new('RGBA', (size * ss, size * ss), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    def circle(c, r, **kw):
        cx, cy = c
        d.ellipse([(cx - r) * s, (cy - r) * s, (cx + r) * s, (cy + r) * s], **kw)

    if rounded:
        d.rounded_rectangle([0, 0, size * ss - 1, size * ss - 1], RADIUS * s, fill=INK)
    else:
        d.rectangle([0, 0, size * ss - 1, size * ss - 1], fill=INK)

    steps = 400
    for i in range(steps + 1):
        circle(bezier(i / steps), CABLE_WIDTH / 2, fill=ACID)

    circle(JACK, JACK_R, fill=PAPER)
    circle(JACK, JACK_R - JACK_RING, fill=INK)
    circle(JACK, JACK_PIN_R, fill=PAPER)
    circle(PLUG, JACK_R, fill=PAPER)
    circle(PLUG, JACK_R - JACK_RING, fill=INK)
    circle(PLUG, JACK_PIN_R, fill=ACID)
    circle(SPARK, SPARK_R, fill=TOMATO)
    return img.resize((size, size), Image.LANCZOS)


def png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format='PNG', optimize=True)
    return buf.getvalue()


def ico(frames: list[Image.Image]) -> bytes:
    """A multi-size ICO with PNG-compressed frames (Vista and later)."""
    blobs = [png_bytes(f) for f in frames]
    header = struct.pack('<HHH', 0, 1, len(frames))
    offset = 6 + 16 * len(frames)
    entries = b''
    for frame, blob in zip(frames, blobs):
        w, h = frame.size
        entries += struct.pack(
            '<BBBBHHII', w % 256, h % 256, 0, 0, 1, 32, len(blob), offset
        )
        offset += len(blob)
    return header + entries + b''.join(blobs)


def main() -> None:
    (ROOT / 'app' / 'icon.svg').write_text(svg())
    (ROOT / 'app' / 'favicon.ico').write_bytes(
        ico([render(n) for n in (16, 32, 48)])
    )
    # Apple adds its own rounded mask, so the touch icon is a full square.
    render(180, rounded=False).convert('RGB').save(
        ROOT / 'app' / 'apple-icon.png', optimize=True
    )
    for n in (192, 512):
        render(n).save(ROOT / 'public' / f'icon-{n}.png', optimize=True)
    print('Wrote app/icon.svg, app/favicon.ico, app/apple-icon.png, public/icon-{192,512}.png')


if __name__ == '__main__':
    main()
