# QA: silhouette/eye IoU vs icon, color check, and composite images (compare.png, shapes.png)
import cv2, numpy as np, json
from PIL import Image, ImageDraw, ImageFont
P = 'previews/'
icon = np.array(Image.open('src/assets/icon-source.png').convert('RGBA'))
a = icon[..., 3] > 127
body_icon = np.zeros(a.shape, np.uint8)
cnts, h = cv2.findContours(a.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
cv2.drawContours(body_icon, cnts, -1, 1, -1); body_icon = body_icon.astype(bool)
eyes_icon = body_icon & ~a
flat = np.array(Image.open(P + 'qa/ortho-flat.png').convert('RGBA'))
body_r = flat[..., 3] > 127
eyes_r = body_r & (flat[..., 0] > 200) & (flat[..., 1] > 200) & (flat[..., 2] > 200)
iou = lambda x, y: (x & y).sum() / (x | y).sum()
res = {'silhouette_iou': round(float(iou(body_icon, body_r)), 4), 'eyes_iou': round(float(iou(eyes_icon, eyes_r)), 4)}
lit = np.array(Image.open(P + 'qa/ortho-lit.png').convert('RGBA'))
er = cv2.erode((body_r & ~eyes_r).astype(np.uint8), np.ones((25, 25), np.uint8)).astype(bool)
pix = lit[..., :3][er].astype(float)
res['default_color'] = '#c8102e'
res['icon_fill'] = icon[..., :3][a & body_icon & (icon[..., 3] == 255)].astype(int).tolist()[0]
res['render_median'] = [int(v) for v in np.median(pix, axis=0)]
res['render_p25_p75_R'] = [int(np.percentile(pix[:, 0], 25)), int(np.percentile(pix[:, 0], 75))]
# hue/sat comparison
def hsv(rgb): return cv2.cvtColor(np.uint8([[rgb]]), cv2.COLOR_RGB2HSV)[0, 0].tolist()
res['icon_hsv'] = hsv(res['icon_fill']); res['render_hsv'] = hsv(res['render_median'])
print(json.dumps(res))
json.dump(res, open(P + 'qa/qa.json', 'w'), indent=2)

BG = (242, 242, 242)
def on_bg(img, size=None):
    img = img.convert('RGBA');
    if size: img = img.resize(size, Image.LANCZOS)
    bg = Image.new('RGBA', img.size, BG + (255,)); bg.alpha_composite(img); return bg.convert('RGB')
try: font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 22)
except Exception: font = ImageFont.load_default()
# compare.png: icon | 3D front (ortho lit) | 3D idle 3/4
tiles = [('Icon', on_bg(Image.open('src/assets/icon-source.png'), (512, 512))), ('3D front', on_bg(Image.open(P + 'qa/ortho-lit.png'), (512, 512))), ('3D idle', on_bg(Image.open(P + 'idle.png'), (512, 512)))]
W = 512 * 3 + 40; out = Image.new('RGB', (W, 610), BG); d = ImageDraw.Draw(out)
for i, (lab, t) in enumerate(tiles):
    out.paste(t, (10 + i * 522, 50)); d.text((10 + i * 522 + 8, 14), lab, fill=(40, 40, 40), font=font)
d.text((10, 575), f"Front silhouette vs icon: IoU {res['silhouette_iou']:.3f} · eyes IoU {res['eyes_iou']:.3f} · icon fill #ff3e51 · render mid-tone rgb{tuple(res['render_median'])}", fill=(40, 40, 40), font=font)
out.save(P + 'compare.png')
names = ['teardrop', 'blob', 'pebble', 'squircle', 'tablet', 'wedge', 'hex', 'cloud', 'clover']
g = Image.new('RGB', (3 * 370 + 10, 3 * 400 + 10), BG); d = ImageDraw.Draw(g)
for i, n in enumerate(names):
    x, y = 10 + (i % 3) * 370, 10 + (i // 3) * 400
    g.paste(on_bg(Image.open(P + f'qa/shape-{n}.png')), (x, y + 30)); d.text((x + 8, y + 2), n + (' (default)' if n == 'teardrop' else ''), fill=(40, 40, 40), font=font)
g.save(P + 'shapes.png')

SW = ['Lipstick red #c8102e (default)', 'Icon red #ff3e51', 'Orange #ff7a1a', 'Gold #ffc21a', 'Teal #14a3a3', 'Blue #2f7cf6', 'Purple #7b3fe4', 'Black (glossy) #18181b', 'White #f2f2f4']
small = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 18)
g = Image.new('RGB', (3 * 370 + 10, 3 * 400 + 10), BG); d = ImageDraw.Draw(g)
for i, n in enumerate(SW):
    x, y = 10 + (i % 3) * 370, 10 + (i // 3) * 400
    g.paste(on_bg(Image.open(P + f'qa/swatch-{i}.png')), (x, y + 30)); d.text((x + 8, y + 4), n, fill=(40, 40, 40), font=small)
g.save(P + 'swatches.png')
