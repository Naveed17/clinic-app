import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import { Alert, Box, CircularProgress, Dialog, DialogContent, IconButton, Tooltip, Typography } from '@mui/material';
import { Document, Image, Page, Text, View, type DocumentProps } from '@react-pdf/renderer';
import { useEffect, useRef, useState } from 'react';
import { POS_PAPER, POS_RECEIPT, type TokenSlipColorShade } from '@shared/invoicePaper';
import { PdfBlobPreview } from '@/utils/PdfBlobPreview';
import { slipStyles as ts, type SlipClinic } from './slipClinic';

/** The 80mm slip around the rows, on screen: the same paper for a doctor's token and a test token. */
export function SlipDocument({ title, number, clinic, logoSrc, shade, extraHeight = 0, children }: {
  title: string;
  number: string;
  clinic: Pick<SlipClinic, 'clinicName' | 'clinicAddress' | 'clinicPhone'>;
  logoSrc: string;
  shade: TokenSlipColorShade;
  /** For more rows than the paper has room for. */
  extraHeight?: number;
  children: React.ReactNode;
}): React.JSX.Element {
  const ink = { color: shade.hex, fontWeight: shade.pdfWeight, textAlign: 'center' as const };
  const sub = { ...ink, fontSize: 10, marginBottom: 1 };
  const footer = { ...ink, fontSize: 9, marginTop: 2, marginBottom: 2 };
  return (
    <Document>
      <Page size={[POS_PAPER.pdfPageWidth, POS_PAPER.pdfPageHeightToken + extraHeight]} style={ts.page} wrap={false}>
        <Image src={logoSrc} style={ts.logo} />
        <Text style={ts.shopName}>{clinic.clinicName || POS_RECEIPT.clinicFallback}</Text>
        {clinic.clinicAddress ? <Text style={sub}>{clinic.clinicAddress}</Text> : null}
        {clinic.clinicPhone ? <Text style={sub}>Tel: {clinic.clinicPhone}</Text> : null}
        <Text style={ts.stars}>{POS_RECEIPT.starLine}</Text>
        <Text style={ts.title}>{title}</Text>
        <Text style={ts.stars}>{POS_RECEIPT.starLine}</Text>
        <View style={ts.tokenBox}>
          <Text style={ts.tokenLabel}>TOKEN NO.</Text>
          <Text style={ts.tokenNum}>{number}</Text>
        </View>
        <Text style={ts.stars}>{POS_RECEIPT.starLine}</Text>
        {children}
        <Text style={ts.stars}>{POS_RECEIPT.starLine}</Text>
        <View style={{ marginTop: 8, marginBottom: 2, alignItems: 'center' }}>
          <Text style={footer}>Please wait for your token to be called.</Text>
          <Text style={footer}>{POS_RECEIPT.thankYou}</Text>
        </View>
        <Text style={ts.brand}>{POS_RECEIPT.poweredBy}</Text>
      </Page>
    </Document>
  );
}

/** Shows a slip before it goes to the receipt printer. */
export function SlipPreviewDialog({ title, documentKey, pdfDocument, onPrint, onClose, autoPrint = false }: {
  title: string;
  documentKey: string;
  pdfDocument: React.ReactElement<DocumentProps> | null;
  onPrint: () => Promise<void>;
  onClose: () => void;
  /** Prints once as it opens. */
  autoPrint?: boolean;
}): React.JSX.Element {
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const autoPrintDone = useRef(false);

  async function handlePrint(): Promise<void> {
    setPrinting(true);
    setPrintError(null);
    try {
      await onPrint();
    } catch (err) {
      setPrintError(err instanceof Error ? err.message : 'Print failed');
    } finally {
      setPrinting(false);
    }
  }

  useEffect(() => {
    if (!autoPrint || autoPrintDone.current) return;
    autoPrintDone.current = true;
    void handlePrint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrint]);

  return (
    <Dialog
      open onClose={onClose} maxWidth="xs" fullWidth
      PaperProps={{ sx: { borderRadius: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' } }}
    >
      <Box
        sx={{
          px: 2.5, py: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          borderBottom: '1px solid', borderColor: 'divider', flexShrink: 0,
        }}
      >
        <Typography fontWeight={700} fontSize={15}>{title}</Typography>
        <Tooltip title="Close">
          <IconButton size="small" onClick={onClose} aria-label="Close"><CloseOutlinedIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Box>
      <DialogContent sx={{ p: 0, flex: '1 1 auto', minHeight: 0, overflow: 'auto', bgcolor: '#f1f5f9' }}>
        {pdfDocument ? (
          <PdfBlobPreview documentKey={documentKey} pdfDocument={pdfDocument} height={560} />
        ) : (
          <Box sx={{ height: 560, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Typography color="text.secondary">Loading...</Typography>
          </Box>
        )}
      </DialogContent>
      <Box sx={{ px: 2, py: 1, display: 'flex', flexDirection: 'column', gap: 1, borderTop: '1px solid', borderColor: 'divider' }}>
        {printError && <Alert severity="error">{printError}</Alert>}
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 0.5 }}>
          <Tooltip title="Close">
            <IconButton onClick={onClose} aria-label="Close" size="small"><CloseOutlinedIcon fontSize="small" /></IconButton>
          </Tooltip>
          <Tooltip title={printing ? 'Printing...' : 'Print'}>
            <span>
              <IconButton
                color="primary" size="small" aria-label="Print"
                disabled={printing || !pdfDocument} onClick={() => void handlePrint()}
              >
                {printing ? <CircularProgress size={18} /> : <PrintOutlinedIcon fontSize="small" />}
              </IconButton>
            </span>
          </Tooltip>
        </Box>
      </Box>
    </Dialog>
  );
}
