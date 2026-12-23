"""Which way a marker faces in the game.

The editor's yaw 0 faces -Z and turns towards +X. In the game a heading of 0 looks along +Z and turns towards +X:
forward = (sin, cos), seen in game on 2026-12-23 with a retail spawn and with one spawn exported both ways. Upstream
writes radians(-yaw) for a mirrored map, which is right only for markers facing left or right: a spawn told to face the
middle of the map from its north or south end faced the wall behind it instead.
"""
import math

import sr1_cts


def convert_yaw(yaw_degrees, mirror_x, coordinate_space='scene'):
    """Game heading in radians, -pi to pi. A marker given in game coordinates keeps the game's own heading."""
    degree = float(yaw_degrees)
    if not math.isfinite(degree):
        raise ValueError('Invalid yaw')
    if coordinate_space not in ('scene', 'game'):
        raise ValueError('Invalid marker coordinate space')
    if coordinate_space == 'game':
        return math.radians(degree)
    turned = 180. + degree if mirror_x else 180. - degree
    turned = (turned + 180.) % 360. - 180.
    return math.radians(turned)


def install():
    sr1_cts.convert_yaw = convert_yaw
