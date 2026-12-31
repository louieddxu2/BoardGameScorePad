"""Run with NumPy and OpenCV installed, without real photo fixtures."""

from pathlib import Path
import sys
import unittest

import numpy as np

reader = Path(__file__).resolve().parents[2] / "public" / "photo-reader"
sys.path[:0] = [str(reader / folder) for folder in ("common", "cascadia")]
import cascadia
import cascadia_live


class EmptyFrame(unittest.TestCase):
    def setUp(self):
        self.frame = np.full((360, 640, 3), 128, np.uint8)

    def test_no_edges_means_no_board(self):
        self.assertEqual(cascadia.read(self.frame), {"found": False, "tiles": []})

    def test_previous_view_cannot_invent_tiles(self):
        vertices = {(0, 0): np.zeros(2)}
        found = cascadia.read(self.frame, np.eye(3), vertices)
        self.assertEqual(found, {"found": False, "tiles": []})

    def test_preview_keeps_searching(self):
        self.assertEqual(cascadia_live.Live().see(self.frame),
                         {"state": "search", "count": 0, "take": False})
