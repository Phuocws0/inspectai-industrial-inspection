import QRCode from 'qrcode';

/** Encode a standards-compliant QR matrix; the renderer supplies its quiet zone. */
export function encodeQrMatrix(payload: string): boolean[][] {
  const qr = QRCode.create(payload || 'inspectai', { errorCorrectionLevel: 'M' });
  return Array.from({ length: qr.modules.size }, (_, row) =>
    Array.from({ length: qr.modules.size }, (_, column) => Boolean(qr.modules.get(row, column)))
  );
}
