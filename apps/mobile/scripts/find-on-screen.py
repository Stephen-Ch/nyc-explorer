"""Prints the middle point of the first thing on the Android screen whose words match. Exit 1 if none."""
import re
import sys
import xml.etree.ElementTree as ET

path, words = sys.argv[1:3]
try:
    nodes = ET.parse(path).iter("node")
except ET.ParseError:
    sys.exit(1)
for node in nodes:
    if words in (node.get("text", ""), node.get("content-desc", "")):
        x1, y1, x2, y2 = map(int, re.findall(r"-?\d+", node.get("bounds", "")))
        if x2 > x1 and y2 > y1:
            print((x1 + x2) // 2, (y1 + y2) // 2)
            sys.exit(0)
sys.exit(1)
