"""py/marker_facing.py: markers face in the game the way the editor shows them. Run: py -3 tests/marker_facing_check.py"""
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / 'py'), str(ROOT / 'studio-py')]
import marker_facing
import sr1_cts

marker_facing.install()
near = lambda a, b: math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6
for mirror in (True, False):
    for yaw in range(-360, 361, 15):
        t = math.radians(yaw)
        want = (-math.sin(t) if mirror else math.sin(t), -math.cos(t))   # the editor's forward, x mirrored like positions
        o = sr1_cts.convert_yaw(yaw, mirror)
        assert -math.pi <= o <= math.pi and near((math.sin(o), math.cos(o)), want), (mirror, yaw, o)
# Seen in game: this spawn, told to face the middle from z = -22, did so with heading 0 (and faced the wall with pi).
assert abs(sr1_cts.convert_yaw(-180, True)) < 1e-9
assert sr1_cts.convert_yaw(90, True, 'game') == math.radians(90)
for bad in (float('nan'), float('inf')):
    try:
        sr1_cts.convert_yaw(bad, True)
        raise SystemExit('took a bad yaw')
    except ValueError:
        pass
print('markers face the same way in the game as in the editor')
