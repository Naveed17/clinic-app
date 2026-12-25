import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import AttachFileOutlinedIcon from '@mui/icons-material/AttachFileOutlined';
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  Divider,
  IconButton,
  List,
  ListItem,
  ListItemText,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLicense } from '@/features/auth/LicenseModulesContext';
import { ConfirmDialog } from '@/components/DialogUI';
import type { LabOrder } from '@/types/lab';
import { LabReportPrint } from './LabReportPrint';
import { LabTiptapEditor } from './LabTiptapEditor';
import {
  buildReportHtml,
  calcAge,
  customRow,
  emptyPayload,
  evaluateFlag,
  isAbnormal,
  isNotesPrompt,
  htmlToPlainText,
  labResultPreview,
  notesFromCanvas,
  parseLabResult,
  replaceImpressionSection,
  rowsForAi,
  serializeLabResult,
  withEvaluatedFlags,
  type LabReportClinic,
  type LabReportPayload,
  type LabResultRow,
} from './labReportPayload';

/** Shared by the heading and the rows, so they line up. */
const VALUE_COLUMNS = 'minmax(110px, 1.4fr) 100px minmax(80px, 1fr) 62px 36px';

interface LabReportBuilderDialogProps {
  order: LabOrder;
  readOnly?: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function LabReportBuilderDialog({
  order,
  readOnly = false,
  onClose,
  onSaved,
}: LabReportBuilderDialogProps): React.JSX.Element {
  const { can } = useLicense();
  const qc = useQueryClient();
  const theme = useTheme();
  const accent = theme.palette.primary.main;
  const abnormalBg = alpha(theme.palette.error.main, 0.1);
  const abnormalBorder = alpha(theme.palette.error.main, 0.35);
  const panelBg = theme.palette.background.paper;
  const subHeaderBg = alpha(accent, 0.05);
  const borderColor = theme.palette.divider;
  const dialogBg = theme.palette.background.default;
  const [clinic, setClinic] = useState<LabReportClinic>({
    clinicName: '',
    clinicAddress: '',
    clinicPhone: '',
  });
  const [payload, setPayload] = useState<LabReportPayload>(() => {
    const existing = parseLabResult(order.result);
    if (existing) return existing;
    const next = emptyPayload(order.test);
    if (order.result?.trim() && !order.result.trim().startsWith('{') && !order.result.startsWith('LABREPORT_V1:')) {
      if (next.rows[0]) next.rows[0] = { ...next.rows[0], value: order.result.trim(), flag: evaluateFlag({ ...next.rows[0], value: order.result.trim() }) };
    }
    return next;
  });
  const [editor, setEditor] = useState<Editor | null>(null);
  const [draftHtml, setDraftHtml] = useState(payload.html || '');
  const [draftRevision, setDraftRevision] = useState(0);
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiHint, setAiHint] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [printOrder, setPrintOrder] = useState<LabOrder | null>(null);
  const [deleteReportId, setDeleteReportId] = useState<string | null>(null);

  const [unsaved, setUnsaved] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const handleEditor = useCallback((instance: Editor | null) => {
    setEditor(instance);
    instance?.on('update', () => setUnsaved(true));
  }, []);

  useEffect(() => {
    void window.clinic?.settings.get().then((settings) => {
      setClinic({
        clinicName: settings.clinicName ?? '',
        clinicAddress: settings.clinicAddress ?? '',
        clinicPhone: settings.clinicPhone ?? '',
      });
    });
  }, []);

  const { data: labReports = [], refetch: refetchReports } = useQuery<{
    id: string;
    name: string;
    filePath: string;
    uploadedAt: string;
  }[]>({
    queryKey: ['lab-reports', order.id],
    queryFn: () => window.clinic.docs.lab.list(order.id),
  });

  const uploadReportMutation = useMutation({
    mutationFn: () => window.clinic.docs.lab.upload(order.id),
    onSuccess: () => refetchReports(),
    meta: { toast: 'Report uploaded', errorToast: 'Unable to upload report.' },
  });

  const deleteReportMutation = useMutation({
    mutationFn: (id: string) => window.clinic.docs.lab.delete(id),
    onSuccess: () => {
      refetchReports();
      setDeleteReportId(null);
    },
    meta: { toast: 'Report deleted', errorToast: 'Unable to delete report.' },
  });

  const saveMutation = useMutation({
    mutationFn: (result: string) => window.clinic.lab.saveResult(order.id, result),
    meta: { toast: 'Lab report saved', errorToast: 'Unable to save lab report.' },
  });

  const patient = useMemo(
    () => ({
      name: order.patientName,
      mrNumber: order.patientMrNumber,
      age: calcAge(order.patientDob),
      dob: order.patientDob,
      phone: order.patientPhone,
      bloodGroup: order.patientBloodGroup,
    }),
    [order],
  );

  const abnormalCount = payload.rows.filter((row) => isAbnormal(row.flag)).length;
  const filledCount = payload.rows.filter((row) => row.value.trim()).length;

  // Saving also completes the order, so there must be something in it.
  const notes = htmlToPlainText(notesFromCanvas(editor?.getHTML() ?? draftHtml));
  const isEmpty = filledCount === 0 && labReports.length === 0 && (!notes || isNotesPrompt(notes));

  function requestClose(): void {
    if (saveMutation.isPending) return;
    if (unsaved) setConfirmClose(true);
    else onClose();
  }

  function updateRow(id: string, patch: Partial<LabResultRow>): void {
    setUnsaved(true);
    setPayload((prev) => ({
      ...prev,
      rows: withEvaluatedFlags(prev.rows.map((row) => (row.id === id ? { ...row, ...patch } : row))),
    }));
  }

  function applyDraft(html: string): void {
    setUnsaved(true);
    setDraftHtml(html);
    setPayload((prev) => ({
      ...prev,
      html,
      impressionHtml: notesFromCanvas(html),
      reportedAt: new Date().toISOString(),
    }));
    setDraftRevision((n) => n + 1);
  }

  function handleGenerateDraft(): void {
    const impression = editor ? notesFromCanvas(editor.getHTML()) : payload.impressionHtml;
    const next: LabReportPayload = {
      ...payload,
      rows: withEvaluatedFlags(payload.rows),
      impressionHtml: impression,
      reportedAt: new Date().toISOString(),
    };
    const html = buildReportHtml({
      clinic,
      patient,
      orderedBy: order.orderedByName,
      orderedAt: order.orderedAt,
      payload: next,
      impressionHtml: impression || (can('ai')
        ? '<p><em>Type notes here, or use AI Assistant to draft a pathologist impression.</em></p>'
        : '<p><em>Type pathologist notes or impression here.</em></p>'),
    });
    setPayload(next);
    applyDraft(html);
  }

  async function handleAiImpression(): Promise<void> {
    if (!editor || !can('ai')) return;
    const filled = rowsForAi(payload.rows);
    if (filled.length === 0) {
      setError('Enter at least one test value before generating an AI impression.');
      return;
    }
    setAiLoading(true);
    setError(null);
    setAiHint(true);
    try {
      const result = await window.clinic.ai.interpretLabReport({
        testName: payload.testName || order.test,
        specimen: payload.specimen,
        patientAge: patient.age || undefined,
        rows: filled,
      });
      if (!result?.ok || !result.html) {
        setError(result?.error || 'AI impression failed. Check AI add-on and connection in Settings.');
        setAiHint(false);
        return;
      }
      const current = editor.getHTML();
      const merged = current.includes('Pathologist Impression')
        ? replaceImpressionSection(current, result.html)
        : replaceImpressionSection(
            current.trim() && current !== '<p></p>'
              ? current
              : buildReportHtml({
                  clinic,
                  patient,
                  orderedBy: order.orderedByName,
                  orderedAt: order.orderedAt,
                  payload,
                }),
            result.html,
          );
      applyDraft(merged);
      setTimeout(() => setAiHint(false), 5000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'AI impression failed');
      setAiHint(false);
    } finally {
      setAiLoading(false);
    }
  }

  function collectPayload(): LabReportPayload {
    const html = editor?.getHTML() || draftHtml || payload.html;
    return {
      ...payload,
      rows: withEvaluatedFlags(payload.rows),
      html,
      impressionHtml: notesFromCanvas(html),
      reportedAt: new Date().toISOString(),
    };
  }

  async function handleSave(): Promise<boolean> {
    const next = collectPayload();
    setPayload(next);
    try {
      await saveMutation.mutateAsync(serializeLabResult(next));
      onSaved();
      return true;
    } catch {
      return false;
    }
  }

  async function handleSaveAndPrint(): Promise<void> {
    const next = collectPayload();
    setPayload(next);
    if (!readOnly) {
      try {
        await saveMutation.mutateAsync(serializeLabResult(next));
        setUnsaved(false);
        void qc.invalidateQueries({ queryKey: ['lab-orders'] });
        void qc.invalidateQueries({ queryKey: ['lab-order', order.id] });
      } catch {
        /* still allow print of the in-memory draft */
      }
    }
    setPrintOrder({ ...order, result: serializeLabResult(next), status: 'COMPLETED' });
    setPrintOpen(true);
  }

  return (
    <>
      <Dialog
        open
        onClose={requestClose}
        maxWidth={false}
        PaperProps={{
          sx: {
            width: '96vw',
            height: '92vh',
            maxHeight: '92vh',
            borderRadius: 1,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            bgcolor: dialogBg,
            // The popup itself takes the focus when it opens: no ring around it.
            '&&:focus, &&:focus-visible': { outline: 'none' },
          },
        }}
      >
        <Box
          sx={{
            px: 2,
            py: 1.25,
            display: 'flex',
            alignItems: 'center',
            gap: 1.5,
            bgcolor: panelBg,
            borderBottom: '1px solid',
            borderColor,
            flexShrink: 0,
          }}
        >
          <Box sx={{ width: 40, height: 40, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: alpha(accent, 0.12) }}>
            <ScienceOutlinedIcon fontSize="small" />
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography fontWeight={800} fontSize={15} noWrap>
              Test Report Builder — {order.test}
            </Typography>
            <Typography fontSize={12} color="text.secondary" noWrap>
              {order.patientName}
              {order.patientMrNumber ? ` · MR ${order.patientMrNumber}` : ''}
              {patient.age ? ` · ${patient.age} y` : ''}
              {' · '}
              {labResultPreview(serializeLabResult(payload))}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" justifyContent="flex-end">
            {can('ai') && aiHint && (
              <Typography variant="caption" color="info.main" fontWeight={700}>
                AI draft — verify before signing
              </Typography>
            )}
            <Button
              size="small"
              variant="outlined"
              startIcon={<DescriptionOutlinedIcon />}
              onClick={handleGenerateDraft}
              disabled={!editor}
            >
              Generate draft report
            </Button>
            {can('ai') && (
              <Tooltip title="Draft pathologist impression with CareFlow AI (edit before save)">
                <span>
                  <Button
                    size="small"
                    variant="outlined"
                    color="secondary"
                    startIcon={<AutoAwesomeOutlinedIcon />}
                    loading={aiLoading}
                    disabled={!editor || aiLoading || readOnly}
                    onClick={() => void handleAiImpression()}
                  >
                    AI Assistant
                  </Button>
                </span>
              </Tooltip>
            )}
            {!readOnly && (
              <Button
                size="small"
                variant="outlined"
                startIcon={<SaveOutlinedIcon />}
                loading={saveMutation.isPending}
                disabled={isEmpty}
                onClick={() => void handleSave()}
              >
                Save & complete
              </Button>
            )}
            <Button
              size="small"
              variant="contained"
              startIcon={<PrintOutlinedIcon />}
              loading={saveMutation.isPending}
              disabled={!readOnly && isEmpty}
              onClick={() => void handleSaveAndPrint()}
              sx={{ fontWeight: 700 }}
            >
              Print
            </Button>
            <IconButton size="small" aria-label="Close" onClick={requestClose}>
              <CloseOutlinedIcon fontSize="small" />
            </IconButton>
          </Stack>
        </Box>

        {error && (
          <Alert severity="error" onClose={() => setError(null)} sx={{ mx: 1.5, mt: 1.5, flexShrink: 0 }}>{error}</Alert>
        )}

        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: 'minmax(360px, 42%) 1fr' },
            gap: 1.5,
            p: 1.5,
          }}
        >
          <Box
            sx={{
              bgcolor: panelBg,
              borderRadius: 1,
              border: '1px solid',
              borderColor,
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
              overflow: 'hidden',
            }}
          >
            <Box sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor, bgcolor: subHeaderBg }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
                <Box>
                  <Typography fontWeight={800} fontSize={13.5}>
                    Test values
                  </Typography>
                  <Typography fontSize={11.5} color="text.secondary">
                    {payload.specimen || 'Specimen as collected'}
                    {payload.method ? ` · ${payload.method}` : ''}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={0.75}>
                  <Chip
                    size="small"
                    label={`${filledCount} entered`}
                    sx={{ height: 24, fontWeight: 700 }}
                  />
                  {abnormalCount > 0 && (
                    <Chip
                      size="small"
                      color="error"
                      variant="outlined"
                      label={`${abnormalCount} high/low`}
                      sx={{ height: 24, fontWeight: 700 }}
                    />
                  )}
                </Stack>
              </Stack>
            </Box>

            <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: VALUE_COLUMNS,
                  gap: 1,
                  px: 1.5,
                  py: 1,
                  bgcolor: subHeaderBg,
                  borderBottom: '1px solid',
                  borderColor,
                  position: 'sticky',
                  top: 0,
                  zIndex: 1,
                }}
              >
                {['Test', 'Value', 'Normal range', 'Unit', 'Flag'].map((label) => (
                  <Typography key={label} fontSize={11} fontWeight={800} color="primary.main" sx={{ textTransform: 'uppercase', letterSpacing: 0.3 }}>
                    {label}
                  </Typography>
                ))}
              </Box>
              {payload.rows.map((row) => {
                const abnormal = isAbnormal(row.flag);
                return (
                  <Box
                    key={row.id}
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: VALUE_COLUMNS,
                      gap: 1,
                      alignItems: 'center',
                      px: 1.5,
                      py: 0.85,
                      bgcolor: abnormal ? abnormalBg : 'transparent',
                      borderBottom: '1px solid',
                      borderColor: abnormal ? abnormalBorder : borderColor,
                    }}
                  >
                    <TextField
                      size="small"
                      variant="standard"
                      value={row.name}
                      disabled={readOnly}
                      onChange={(e) => updateRow(row.id, { name: e.target.value })}
                      InputProps={{ disableUnderline: true, sx: { fontSize: 13, fontWeight: 600, color: 'text.primary' } }}
                    />
                    <TextField
                      size="small"
                      type={row.input === 'number' ? 'number' : 'text'}
                      value={row.value}
                      disabled={readOnly}
                      placeholder="—"
                      onChange={(e) => updateRow(row.id, { value: e.target.value })}
                      sx={{
                        '& .MuiOutlinedInput-root': {
                          fontWeight: 700,
                          fontSize: 13,
                          ...(abnormal ? { '& fieldset': { borderColor: 'error.main' } } : {}),
                        },
                      }}
                    />
                    <Typography fontSize={12.5} color="text.secondary">
                      {row.rangeLabel || '—'}
                    </Typography>
                    <TextField
                      size="small"
                      variant="standard"
                      value={row.unit}
                      disabled={readOnly}
                      onChange={(e) => updateRow(row.id, { unit: e.target.value })}
                      InputProps={{
                        disableUnderline: true,
                        sx: { fontSize: 12.5, color: 'text.secondary' },
                      }}
                    />
                    <Typography
                      fontSize={11.5}
                      fontWeight={800}
                      color={abnormal ? 'error.main' : row.flag === 'N' ? 'success.main' : 'text.disabled'}
                    >
                      {row.flag || '—'}
                    </Typography>
                  </Box>
                );
              })}
            </Box>

            <Box sx={{ px: 2, py: 1.25, borderTop: '1px solid', borderColor, bgcolor: subHeaderBg }}>
              {!readOnly && (
                <Button
                  size="small"
                  startIcon={<AddOutlinedIcon />}
                  onClick={() => {
                    setUnsaved(true);
                    setPayload((prev) => ({ ...prev, rows: [...prev.rows, customRow()] }));
                  }}
                >
                  Add parameter
                </Button>
              )}
              <Typography fontSize={11} color="text.secondary" sx={{ mt: 0.75 }}>
                Ranges are typical adult values — correlate with age, sex, and method.
              </Typography>
              <Divider sx={{ my: 1.25 }} />
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="subtitle2">Attachments</Typography>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<AttachFileOutlinedIcon />}
                  loading={uploadReportMutation.isPending}
                  onClick={() => uploadReportMutation.mutate()}
                >
                  Attach file
                </Button>
              </Box>
              {labReports.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                  No attachments.
                </Typography>
              ) : (
                <List dense disablePadding>
                  {labReports.map((report) => (
                    <ListItem
                      key={report.id}
                      secondaryAction={
                        <Stack direction="row" gap={0.5}>
                          <Tooltip title="Open">
                            <IconButton size="small" onClick={() => window.clinic.docs.lab.open(report.id)}>
                              <FolderOpenOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Delete">
                            <IconButton size="small" color="error" onClick={() => setDeleteReportId(report.id)}>
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </Stack>
                      }
                    >
                      <ListItemText
                        primary={report.name}
                        secondary={new Date(report.uploadedAt).toLocaleDateString()}
                      />
                    </ListItem>
                  ))}
                </List>
              )}
            </Box>
          </Box>

          <Box
            sx={{
              bgcolor: panelBg,
              borderRadius: 1,
              border: '1px solid',
              borderColor,
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
              overflow: 'hidden',
            }}
          >
            <Box sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor, bgcolor: subHeaderBg }}>
              <Typography fontWeight={800} fontSize={13.5}>
                Report canvas
              </Typography>
            </Box>
            <LabTiptapEditor content={draftHtml} revision={draftRevision} onEditor={handleEditor} />
          </Box>
        </Box>
      </Dialog>

      <ConfirmDialog
        open={confirmClose}
        title="Close without saving?"
        message="The values and notes you changed will be lost."
        confirmLabel="Close"
        cancelLabel="Keep editing"
        onClose={() => setConfirmClose(false)}
        onConfirm={onClose}
      />

      <ConfirmDialog
        open={Boolean(deleteReportId)}
        title="Delete attachment?"
        message="Remove this lab report file?"
        loading={deleteReportMutation.isPending}
        onClose={() => setDeleteReportId(null)}
        onConfirm={() => deleteReportId && deleteReportMutation.mutate(deleteReportId)}
      />

      {printOpen && printOrder && (
        <LabReportPrint
          order={printOrder}
          clinicOverride={clinic}
          onClose={() => {
            setPrintOpen(false);
            setPrintOrder(null);
          }}
        />
      )}
    </>
  );
}
