"""Independent check of the QR encoder: decode what src/engine/qr.ts produces with OpenCV's QR decoder.
Needs: pip install opencv-python-headless numpy.  Run:  npm run check:qr
(the npm script first dumps the matrices with esbuild + node, then runs this file)"""
import json, sys
import numpy as np, cv2

data = json.load(open(sys.argv[1]))
det = cv2.QRCodeDetector(); good = 0
for d in data:
    rows = d["rows"]; n = len(rows); q, s = 4, 8
    img = np.full(((n + 2 * q) * s, (n + 2 * q) * s), 255, np.uint8)
    for r in range(n):
        for c in range(n):
            if rows[r][c] == "1": img[(r + q) * s:(r + q + 1) * s, (c + q) * s:(c + q + 1) * s] = 0
    val, _, _ = det.detectAndDecode(img)
    ok = val == d["text"]; good += ok
    print(("  ok   " if ok else "  FAIL ") + f"v{d['version']:<2} {len(d['text'].encode()):>3} bytes")
print(f"{good} / {len(data)} decoded correctly")
sys.exit(0 if good == len(data) else 1)
