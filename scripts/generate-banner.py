#!/usr/bin/env python3
"""Generate crisp 1280x720 store preview banner for vscode-tokenguard."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "media" / "preview-banner.png"

W, H = 1280, 720


def load_font(candidates, size):
    for path in candidates:
        p = Path(path)
        if p.exists():
            return ImageFont.truetype(str(p), size=size)
    return ImageFont.load_default()


SANS_BOLD = [r"C:\Windows\Fonts\segoeuib.ttf", r"C:\Windows\Fonts\arialbd.ttf"]
SANS_REG = [r"C:\Windows\Fonts\segoeui.ttf", r"C:\Windows\Fonts\arial.ttf"]
MONO_BOLD = [r"C:\Windows\Fonts\consolab.ttf", r"C:\Windows\Fonts\consola.ttf"]
MONO_REG = [r"C:\Windows\Fonts\consola.ttf", r"C:\Windows\Fonts\arial.ttf"]

F_TITLE = load_font(SANS_BOLD, 34)
F_SUB = load_font(SANS_REG, 17)
F_BADGE = load_font(SANS_BOLD, 14)
F_H2 = load_font(SANS_BOLD, 18)
F_UI = load_font(SANS_REG, 15)
F_UI_BOLD = load_font(SANS_BOLD, 15)
F_SMALL = load_font(SANS_REG, 13)
F_CODE = load_font(MONO_REG, 16)
F_CODE_BOLD = load_font(MONO_BOLD, 16)
F_CODE_SM = load_font(MONO_REG, 14)


def draw_gradient_bg(img):
    draw = ImageDraw.Draw(img)
    for y in range(H):
        t = y / (H - 1)
        r = int(11 + 8 * (1 - t))
        g = int(16 + 14 * (1 - t))
        b = int(28 + 24 * (1 - t))
        draw.line([(0, y), (W, y)], fill=(r, g, b))


def draw_pill(draw, xy, text, bg, fg, font=F_BADGE, border=None, px=12, py=6):
    x, y = xy
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    w, h = tw + px * 2, th + py * 2
    draw.rounded_rectangle([x, y, x + w, y + h], radius=h // 2, fill=bg, outline=border, width=1 if border else 0)
    draw.text((x + px - bbox[0], y + py - bbox[1]), text, font=font, fill=fg)
    return x + w


def draw_shield_logo(draw, cx, cy, size=48):
    # Outer rounded square
    r = size // 2
    draw.rounded_rectangle([cx - r, cy - r, cx + r, cy + r], radius=12, fill=(15, 25, 45), outline=(56, 189, 248), width=2)
    # Shield polygon
    pts = [
        (cx - 13, cy - 14),
        (cx + 13, cy - 14),
        (cx + 13, cy + 1),
        (cx, cy + 16),
        (cx - 13, cy + 1),
    ]
    draw.polygon(pts, fill=(34, 197, 94))
    inner = [
        (cx - 8, cy - 9),
        (cx + 8, cy - 9),
        (cx + 8, cy + 1),
        (cx, cy + 10),
        (cx - 8, cy + 1),
    ]
    draw.polygon(inner, fill=(11, 15, 23))
    # Letter T
    draw.rectangle([cx - 6, cy - 6, cx + 6, cy - 3], fill=(240, 249, 255))
    draw.rectangle([cx - 2, cy - 6, cx + 2, cy + 6], fill=(240, 249, 255))


def draw_squiggly(draw, x1, x2, y, color=(248, 113, 113)):
    pts = []
    step = 4
    up = True
    for x in range(x1, x2 + 1, step):
        pts.append((x, y if up else y + 3))
        up = not up
    if len(pts) >= 2:
        draw.line(pts, fill=color, width=2)


def main():
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    img = Image.new("RGB", (W, H), (11, 15, 23))
    draw_gradient_bg(img)
    draw = ImageDraw.Draw(img)

    # Subtle accent glow lines
    draw.rounded_rectangle([24, 20, W - 24, H - 20], radius=18, fill=None, outline=(30, 41, 59), width=2)

    # Header
    draw_shield_logo(draw, 68, 66, size=50)
    draw.text((106, 40), "TokenGuard", font=F_TITLE, fill=(248, 250, 252))
    draw.text((106, 82), "Live Status-Bar Token & USD Estimator  ·  Instant Secret Guard  ·  1-Click Repo Context Packer", font=F_SUB, fill=(148, 163, 184))

    nx = 320
    nx = draw_pill(draw, (nx, 46), "VS Code · Cursor · Windsurf", (14, 42, 68), (56, 189, 248), border=(30, 64, 110)) + 10
    nx = draw_pill(draw, (nx, 46), "0 Dependencies · 100% Local", (16, 46, 32), (74, 222, 128), border=(22, 101, 52)) + 10
    draw_pill(draw, (nx, 46), "MIT + MCP Server", (30, 41, 59), (226, 232, 240), border=(51, 65, 85))

    # Main IDE Frame
    ide_x1, ide_y1, ide_x2, ide_y2 = 42, 122, 1238, 648
    draw.rounded_rectangle([ide_x1, ide_y1, ide_x2, ide_y2], radius=14, fill=(15, 23, 42), outline=(51, 65, 85), width=2)

    # Left Editor Pane
    ed_x1, ed_y1, ed_x2, ed_y2 = 54, 134, 738, 596
    draw.rounded_rectangle([ed_x1, ed_y1, ed_x2, ed_y2], radius=10, fill=(11, 15, 25), outline=(30, 41, 59), width=1)

    # Editor tabs
    draw.rounded_rectangle([ed_x1 + 8, ed_y1 + 8, ed_x1 + 250, ed_y1 + 42], radius=8, fill=(22, 31, 48), outline=(56, 189, 248), width=1)
    draw.text((ed_x1 + 20, ed_y1 + 16), "src/api-client.ts", font=F_UI_BOLD, fill=(248, 250, 252))
    draw_pill(draw, (ed_x1 + 158, ed_y1 + 13), "1 Leak", (85, 24, 30), (252, 165, 165), font=F_SMALL, px=8, py=3)
    draw.text((ed_x1 + 272, ed_y1 + 16), "src/scanner.js", font=F_UI, fill=(100, 116, 139))

    # Feature tag on Editor
    draw_pill(draw, (ed_x2 - 190, ed_y1 + 12), "LIVE SECRET GUARD", (69, 20, 28), (248, 113, 113), font=F_SMALL, border=(153, 27, 27), px=12, py=5)

    # Code lines
    code_lines = [
        ("1", [("import ", (192, 132, 252)), ("{ fetchWithRetry }", (226, 232, 240)), (" from ", (192, 132, 252)), ("'./http'", (134, 239, 172)), (";", (148, 163, 184))]),
        ("2", []),
        ("3", [("export async function ", (192, 132, 252)), ("createClient", (56, 189, 248)), ("(cfg: Config) {", (226, 232, 240))]),
        ("4", [("  // Caught in-editor BEFORE pasting to Cursor/Claude:", (100, 116, 139))]),
        ("5", [("  const ", (192, 132, 252)), ("awsKey = ", (226, 232, 240)), ('"AKIAIOSFODNN7EXAMPLE"', (252, 165, 165)), (";", (148, 163, 184))]),
        ("6", []),
        ("7", []),
        ("8", []),
        ("9", [("  const ", (192, 132, 252)), ("bundle = ", (226, 232, 240)), ("await ", (192, 132, 252)), ("packRepoContext", (56, 189, 248)), ("(cfg.root);", (226, 232, 240))]),
        ("10", [("  return ", (192, 132, 252)), ("fetchWithRetry(bundle, { ", (226, 232, 240)), ("budget: ", (148, 163, 184)), ("32000", (251, 191, 36)), (" });", (226, 232, 240))]),
        ("11", [("}", (226, 232, 240))]),
    ]

    cy = ed_y1 + 62
    for idx, (ln, segs) in enumerate(code_lines):
        y_row = cy + idx * 32
        draw.text((ed_x1 + 18, y_row), ln.rjust(2), font=F_CODE, fill=(71, 85, 105))
        cx = ed_x1 + 54
        if ln == "5":
            # Highlight line 5 background slightly red
            draw.rounded_rectangle([ed_x1 + 48, y_row - 4, ed_x2 - 14, y_row + 24], radius=4, fill=(45, 18, 26))
        for txt, col in segs:
            draw.text((cx, y_row), txt, font=F_CODE_BOLD if col == (252, 165, 165) else F_CODE, fill=col)
            tb = draw.textbbox((0, 0), txt, font=F_CODE_BOLD if col == (252, 165, 165) else F_CODE)
            tw = tb[2] - tb[0]
            if ln == "5" and "AKIA" in txt:
                draw_squiggly(draw, cx, cx + tw, y_row + 20, color=(248, 113, 113))
            cx += tw

    # Floating Secret Diagnostic Tooltip inside lines 6-8 gap
    tip_x1, tip_y1, tip_x2, tip_y2 = ed_x1 + 74, cy + 5 * 32 - 2, ed_x2 - 26, cy + 8 * 32 - 8
    draw.rounded_rectangle([tip_x1, tip_y1, tip_x2, tip_y2], radius=8, fill=(28, 19, 29), outline=(239, 68, 68), width=2)
    draw.text((tip_x1 + 14, tip_y1 + 10), "Error [secret-aws-access-key] · TokenGuard", font=F_UI_BOLD, fill=(248, 113, 113))
    draw.text((tip_x1 + 14, tip_y1 + 36), "Potential AWS Access Key detected (AKIAIO...MPLE) — auto-redacted", font=F_CODE_SM, fill=(254, 226, 226))
    draw.text((tip_x1 + 14, tip_y1 + 58), "Also guards: GitHub ghp_/pat_, OpenAI/Anthropic sk-, Stripe/Creem, PEM", font=F_SMALL, fill=(148, 163, 184))

    # Editor bloat hint bar near bottom of left pane
    draw.rounded_rectangle([ed_x1 + 16, ed_y2 - 58, ed_x2 - 16, ed_y2 - 14], radius=8, fill=(17, 29, 46), outline=(30, 58, 95), width=1)
    draw.text((ed_x1 + 30, ed_y2 - 45), "i  File Bloat Guard: Warns automatically if any open file exceeds token budget", font=F_SMALL, fill=(125, 211, 252))

    # Right Pane: Card 1 (Context Pack) + Card 2 (MCP + Pro)
    rp_x1, rp_x2 = 754, 1226
    # Card 1: Context Pack
    c1_y1, c1_y2 = 134, 412
    draw.rounded_rectangle([rp_x1, c1_y1, rp_x2, c1_y2], radius=10, fill=(11, 15, 25), outline=(30, 41, 59), width=1)
    draw.text((rp_x1 + 18, c1_y1 + 14), "1-Click Repo Context Packer", font=F_H2, fill=(248, 250, 252))
    draw_pill(draw, (rp_x2 - 122, c1_y1 + 12), "XML / MD", (14, 42, 68), (56, 189, 248), font=F_SMALL, border=(30, 64, 110), px=10, py=3)

    # Budget progress bar
    draw.text((rp_x1 + 18, c1_y1 + 52), "Token Budget: 28,420 / 32,000 tokens (88.8%)", font=F_SMALL, fill=(203, 213, 225))
    bar_x1, bar_y1, bar_x2, bar_y2 = rp_x1 + 18, c1_y1 + 74, rp_x2 - 18, c1_y1 + 88
    draw.rounded_rectangle([bar_x1, bar_y1, bar_x2, bar_y2], radius=7, fill=(30, 41, 59))
    fill_w = int((bar_x2 - bar_x1) * 0.888)
    draw.rounded_rectangle([bar_x1, bar_y1, bar_x1 + fill_w, bar_y2], radius=7, fill=(34, 197, 94))

    # XML snippet preview
    xml_box = [rp_x1 + 18, c1_y1 + 102, rp_x2 - 18, c1_y1 + 224]
    draw.rounded_rectangle(xml_box, radius=8, fill=(6, 10, 18), outline=(30, 41, 59), width=1)
    xml_lines = [
        ('<repository mode="skeleton" saved="73%">', (56, 189, 248)),
        ('  <file path="src/core/pricing.js" tok="412"/>', (148, 163, 184)),
        ('  <file path="src/core/scanner.js" tok="1.2k"/>', (148, 163, 184)),
        ('  <file path="src/extension.js" tok="1.6k"/>', (148, 163, 184)),
        ('</repository>', (56, 189, 248)),
    ]
    for i, (line, col) in enumerate(xml_lines):
        draw.text((xml_box[0] + 12, xml_box[1] + 10 + i * 21), line, font=F_CODE_SM, fill=col)

    draw.rounded_rectangle([rp_x1 + 18, c1_y1 + 236, rp_x2 - 18, c1_y2 - 12], radius=8, fill=(16, 46, 32), outline=(34, 197, 94), width=1)
    draw.text((rp_x1 + 30, c1_y1 + 244), "Copied 14 files ($0.085 on Claude Sonnet 4)", font=F_SMALL, fill=(134, 239, 172))

    # Card 2: MCP + Multi-Model Pricing
    c2_y1, c2_y2 = 426, 596
    draw.rounded_rectangle([rp_x1, c2_y1, rp_x2, c2_y2], radius=10, fill=(11, 15, 25), outline=(30, 41, 59), width=1)
    draw.text((rp_x1 + 18, c2_y1 + 14), "Built-in tokenguard-mcp@1.0.1 + 10 Models", font=F_H2, fill=(248, 250, 252))
    draw.rounded_rectangle([rp_x1 + 18, c2_y1 + 48, rp_x2 - 18, c2_y1 + 88], radius=8, fill=(6, 10, 18), outline=(30, 41, 59), width=1)
    draw.text((rp_x1 + 30, c2_y1 + 59), '$ npx -y tokenguard-mcp mcp   (1-Click Copy)', font=F_CODE_SM, fill=(56, 189, 248))

    models_line1 = "Claude Sonnet 4 · Opus 4 · Gemini 2.5 Pro/Flash"
    models_line2 = "GPT-4.1 · OpenAI o3 · DeepSeek V3 · DeepSeek R1"
    draw.text((rp_x1 + 18, c2_y1 + 102), models_line1, font=F_SMALL, fill=(203, 213, 225))
    draw.text((rp_x1 + 18, c2_y1 + 122), models_line2, font=F_SMALL, fill=(148, 163, 184))
    draw.text((rp_x1 + 18, c2_y1 + 145), "Shared ~/.tokenguard/license.json (CLI + IDE)", font=F_SMALL, fill=(74, 222, 128))

    # Bottom Live Status Bar (the hero element!)
    sb_x1, sb_y1, sb_x2, sb_y2 = 54, 604, 1226, 638
    draw.rounded_rectangle([sb_x1, sb_y1, sb_x2, sb_y2], radius=6, fill=(12, 74, 110), outline=(56, 189, 248), width=2)
    draw.text((sb_x1 + 14, sb_y1 + 7), "main*   (x) 1   (!) 0    |   TokenGuard Status Bar:", font=F_SMALL, fill=(186, 230, 253))
    # Highlighted live meter pill on the right of status bar
    draw.rounded_rectangle([656, sb_y1 + 4, sb_x2 - 8, sb_y2 - 4], radius=5, fill=(4, 16, 25), outline=(34, 197, 94), width=1)
    draw.text((670, sb_y1 + 7), "~ 12.4k tok ($0.0372) · Sel 480 · Repo 184.2k · Pro", font=F_CODE_BOLD, fill=(74, 222, 128))

    # Footer
    draw.text((46, 666), "Kestrel DevTools  ·  github.com/augustfu-droid/vscode-tokenguard  ·  npm: tokenguard-mcp@1.0.1", font=F_SMALL, fill=(148, 163, 184))
    draw.text((W - 290, 666), "100% Local · Zero Telemetry · MIT", font=F_SMALL, fill=(56, 189, 248))

    img.save(OUT_PATH, format="PNG", optimize=True)
    print(f"Saved preview banner to {OUT_PATH} ({OUT_PATH.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
