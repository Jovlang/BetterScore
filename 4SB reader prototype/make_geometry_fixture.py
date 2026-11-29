"""Generate a synthetic forScore reference score; no real score data."""
import argparse
from io import BytesIO
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from pypdf.generic import RectangleObject
from reportlab.pdfgen.canvas import Canvas

PAGES = [
    ((612, 792), (0, 0, 612, 792), 0, "Baseline"),
    ((640, 840), (72, 96, 572, 756), 0, "Offset CropBox"),
    ((760, 520), (0, 0, 760, 520), 90, "Inherent 90 degree rotation"),
    ((690, 540), (42, 54, 660, 500), 270, "Offset CropBox + 270 degree rotation"),
]
MARKS = [
    ("A", .13, .84), ("B", .81, .87), ("C", .47, .52),
    ("D", .18, .17), ("E", .88, .23),
]


def make(output: Path):
    raw = BytesIO()
    canvas = Canvas(raw, invariant=1)
    canvas.setTitle("4SB Geometry Reference Fixture")
    for index, (size, crop, rotation, label) in enumerate(PAGES, 1):
        canvas.setPageSize(size)
        x, y, right, top = crop
        w, h = right - x, top - y
        canvas.setStrokeColorRGB(.73, .78, .83)
        canvas.setDash(4, 3)
        canvas.rect(x + 10, y + 10, w - 20, h - 20)
        canvas.setDash()
        canvas.setFont("Helvetica-Bold", 20)
        canvas.drawString(x + 26, y + h * .66, f"Page {index} - {label}")
        canvas.setFont("Helvetica", 11)
        canvas.drawString(x + 26, y + h * .62, f"CropBox: {crop}   /Rotate: {rotation}")
        for letter, u, v in MARKS:
            px, py = x + w * u, y + h * v
            canvas.setStrokeColorRGB(.08, .23, .38)
            canvas.setLineWidth(1.2)
            canvas.circle(px, py, 9)
            canvas.line(px - 5, py, px + 5, py)
            canvas.line(px, py - 5, px, py + 5)
            canvas.drawString(px + 13, py - 3, f"{index}{letter}")
        canvas.showPage()
    canvas.save()

    writer = PdfWriter()
    for page, (_, crop, rotation, _) in zip(PdfReader(raw).pages, PAGES, strict=True):
        page.cropbox = RectangleObject(crop)
        if rotation:
            page.rotate(rotation)
        writer.add_page(page)
    writer.add_metadata({"/Title": "4SB Geometry Reference Fixture"})
    with output.open("xb") as stream:
        writer.write(stream)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    path = parser.parse_args().output
    if not path.is_absolute():
        parser.error("Provide an absolute output path")
    make(path)
