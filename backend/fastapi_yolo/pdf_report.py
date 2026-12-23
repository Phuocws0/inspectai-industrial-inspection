"""Generate signed inspection PDFs with image-relative annotations."""
import base64
import io
import re
from pathlib import Path
from urllib.parse import unquote
from xml.sax.saxutils import escape
import xml.etree.ElementTree as ET

from PIL import Image, ImageDraw
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Image as PdfImage, Flowable, KeepTogether

FONT = 'InspectionSans'
FONT_PATHS = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf']


def image_bytes(uri):
    return base64.b64decode(uri.split(',', 1)[1], validate=True)


def overlay_image(uri, defects):
    image = Image.open(io.BytesIO(image_bytes(uri))).convert('RGB')
    image.thumbnail((1500, 1500))
    draw = ImageDraw.Draw(image)
    for i, defect in enumerate(defects, 1):
        if defect.get('localized') is False or defect.get('reviewState') == 'rejected':
            continue
        box = defect['bbox']
        draw.rectangle((box['x'] * image.width, box['y'] * image.height,
                        (box['x'] + box['width']) * image.width, (box['y'] + box['height']) * image.height),
                       outline='#DC2626', width=max(2, image.width // 350))
        draw.text((box['x'] * image.width + 3, box['y'] * image.height + 3), str(i), fill='#FFFFFF', stroke_width=2, stroke_fill='#DC2626')
    output = io.BytesIO()
    image.save(output, format='JPEG', quality=88)
    output.seek(0)
    scale = min(470 / image.width, 300 / image.height, 1)
    return PdfImage(output, width=image.width * scale, height=image.height * scale)


class Signature(Flowable):
    """Render only the restricted path vocabulary emitted by SignaturePad."""
    def __init__(self, uri):
        super().__init__()
        self.uri = uri
        self.width, self.height = 200, 70

    def draw(self):
        try:
            root = ET.fromstring(unquote(self.uri.split(',', 1)[1]))
            if root.tag.split('}')[-1] != 'svg':
                return
            _, _, width, height = map(float, root.attrib['viewBox'].split())
            if not (0 < width <= 10000 and 0 < height <= 10000):
                return
            self.canv.saveState()
            self.canv.scale(self.width / width, self.height / height)
            self.canv.setStrokeColor(colors.HexColor('#0F172A'))
            self.canv.setLineWidth(2)
            for element in root:
                if element.tag.split('}')[-1] != 'path':
                    continue
                data = element.attrib.get('d', '')
                if not re.fullmatch(r'[MLQ0-9.\s-]+', data):
                    continue
                path = self.canv.beginPath()
                x = y = 0.0
                for command, text in re.findall(r'([MLQ])\s*([^MLQ]+)', data):
                    points = [float(v) for v in text.split()]
                    if command == 'M' and len(points) == 2:
                        x, y = points
                        path.moveTo(x, height-y)
                    elif command == 'L' and len(points) == 2:
                        x, y = points
                        path.lineTo(x, height-y)
                    elif command == 'Q' and len(points) == 4:
                        cx, cy, ex, ey = points
                        path.curveTo(x+(cx-x)*2/3, height-(y+(cy-y)*2/3), ex+(cx-ex)*2/3, height-(ey+(cy-ey)*2/3), ex, height-ey)
                        x, y = ex, ey
                self.canv.drawPath(path)
            self.canv.restoreState()
        except (ValueError, KeyError, ET.ParseError):
            return


def build_report(record, work_order=None):
    if FONT not in pdfmetrics.getRegisteredFontNames():
        font = next((path for path in FONT_PATHS if Path(path).is_file()), None)
        if font:
            pdfmetrics.registerFont(TTFont(FONT, font))
    font = FONT if FONT in pdfmetrics.getRegisteredFontNames() else 'Helvetica'
    normal = ParagraphStyle('Body', fontName=font, fontSize=10, leading=14, spaceAfter=5, textColor=colors.HexColor('#334155'))
    heading = ParagraphStyle('Heading', parent=normal, fontSize=15, leading=20, spaceBefore=12, spaceAfter=8, textColor=colors.HexColor('#0F172A'))
    title = ParagraphStyle('Title', parent=heading, fontSize=23, leading=29, textColor=colors.HexColor('#075985'))
    story = []
    def add(text, style=normal):
        story.append(Paragraph(escape(str(text)).replace('\n', '<br/>'), style))
    add('InspectAI | Inspection report', title)
    if record['assetId'].startswith('demo-'):
        add('DEMO / Educational inspection')
    add(f"{record['code']} · {record['status'].upper()} · {record.get('approvalStatus', 'unassigned')}", heading)
    for key, label in [('assetName', 'Asset'), ('assetCode', 'Asset code'), ('plantName', 'Site'), ('inspectorName', 'Inspector'), ('createdAt', 'Date'), ('aiModelVersion', 'Model'), ('summaryNote', 'QC summary')]:
        add(f"{label}: {record.get(key, '')}")
    add('QC findings and evidence', heading)
    evidence = record.get('evidence') or [{'id': None, 'angle': 'Primary', 'imageUri': record.get('imageUri'), 'modelVersion': record['aiModelVersion']}]
    for item in evidence:
        view_start = len(story)
        defects = [d for d in record['defects'] if d.get('evidenceId') == item['id']]
        add(f"{item['angle']} · {item['modelVersion']}", heading)
        if item.get('sampleName'):
            add('Held-out demonstration image: ' + item['sampleName'])
        if item.get('qualityNote'):
            add('Image quality acknowledgement: ' + item['qualityNote'])
        try:
            story.append(overlay_image(item['imageUri'], defects))
            story.append(Spacer(1, 7))
        except (ValueError, OSError, TypeError, AttributeError):
            add('Image unavailable in this PDF')
        story[view_start:] = [KeepTogether(story[view_start:])]
        for index, defect in enumerate(defects, 1):
            add(f"{index}. {defect['label']} | {defect['severity']} | {defect['reviewState']} | {defect.get('source', 'legacy')}")
            if defect.get('original'):
                add(f"Original AI class: {defect['original']['category']}")
            if defect.get('inspectorNote'):
                add(defect['inspectorNote'])
        if not defects:
            add('No recorded findings in this view; reviewed by QC.')
    add('Checklist and verification', heading)
    for item in record['checklistResults']:
        add(f"{item['code']} · {item['title']} | {'PASS' if item.get('passed') else 'N/A'}")
    add(f"Signed by {record['inspectorName']} ({record.get('signedByRole', '')})")
    signature = record.get('signatureDataUri', '')
    if signature.startswith('data:image/svg+xml;utf8,'):
        story.append(Signature(signature))
    elif signature.startswith(('data:image/jpeg;', 'data:image/png;')):
        try:
            story.append(PdfImage(io.BytesIO(image_bytes(signature)), width=160, height=65))
        except (ValueError, OSError):
            add('Signature image could not be rendered')
    add(f"QA review: {record.get('reviewedBy', 'Pending')} · {record.get('reviewedAt', '')} · {record.get('reviewNote', '')}")
    if work_order:
        add('Corrective work order', heading)
        if work_order.get('repairImageUri'):
            add('Repair evidence: ' + work_order.get('repairNote',''))
            try: story.append(overlay_image(work_order['repairImageUri'], []))
            except (ValueError,OSError): add('Repair image could not be rendered')
        retest = work_order.get('retest')
        if retest:
            add(f"Reinspection: {retest['code']} · {retest['status']} · {retest.get('approvalStatus','pending')}")
            for item in retest.get('evidence') or [{'id':None,'angle':'Primary','imageUri':retest.get('imageUri')}]:
                add(item['angle'])
                try: story.append(overlay_image(item['imageUri'], [d for d in retest['defects'] if d.get('evidenceId')==item['id']]))
                except (ValueError,OSError,TypeError,AttributeError): add('Reinspection image could not be rendered')
        for event in work_order.get('events', []):
            add(f"{event['time']} · {event['actor']} · {event['action']} · {event['note']}")
    add('Visual inspection only. Image boxes are relative coordinates; QC review is required. No uncalibrated physical measurements are asserted.')
    output = io.BytesIO()
    def footer(canvas, doc):
        canvas.setFont(font, 8)
        canvas.setFillColor(colors.HexColor('#64748B'))
        canvas.drawString(40, 25, 'InspectAI · ' + record['code'])
        canvas.drawRightString(A4[0]-40, 25, str(doc.page))
    SimpleDocTemplate(output, title="InspectAI " + record["code"], author="InspectAI", pagesize=A4, leftMargin=44, rightMargin=44, topMargin=42, bottomMargin=42).build(story, onFirstPage=footer, onLaterPages=footer)
    return output.getvalue()
