#!/usr/bin/env python3
"""Draw the app icon: a fish on a red rounded square.

    python tools/icons/make-icon.py apps/desktop/src-tauri/icons/source.png

The output is 1024x1024; `pnpm tauri icon <file>` derives every size from it.
"""

import sys

from PIL import Image, ImageDraw

SIZE = 1024
RED = (214, 64, 47, 255)
PAPER = (255, 250, 246, 255)


def rounded_background(draw: ImageDraw.ImageDraw) -> None:
    draw.rounded_rectangle((0, 0, SIZE, SIZE), radius=int(SIZE * 0.22), fill=RED)


def fish(draw: ImageDraw.ImageDraw) -> None:
    # The body, a flat ellipse a little left of center.
    body = (int(SIZE * 0.20), int(SIZE * 0.36), int(SIZE * 0.70), int(SIZE * 0.66))
    draw.ellipse(body, fill=PAPER)
    # The tail, a triangle joined to the body's right end.
    mid = (body[1] + body[3]) // 2
    draw.polygon(
        [
            (int(SIZE * 0.62), mid),
            (int(SIZE * 0.84), int(SIZE * 0.28)),
            (int(SIZE * 0.84), int(SIZE * 0.74)),
        ],
        fill=PAPER,
    )
    # The eye.
    r = int(SIZE * 0.035)
    ex, ey = int(SIZE * 0.31), int(SIZE * 0.47)
    draw.ellipse((ex - r, ey - r, ex + r, ey + r), fill=RED)
    # A gill line.
    draw.arc(
        (int(SIZE * 0.38), int(SIZE * 0.40), int(SIZE * 0.50), int(SIZE * 0.62)),
        start=300,
        end=60,
        fill=RED,
        width=int(SIZE * 0.02),
    )


def main() -> None:
    target = sys.argv[1]
    image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    rounded_background(draw)
    fish(draw)
    image.save(target)
    print(f"wrote {target}")


if __name__ == "__main__":
    main()
