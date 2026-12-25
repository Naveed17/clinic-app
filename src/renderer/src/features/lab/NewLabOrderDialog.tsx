import BiotechOutlinedIcon from '@mui/icons-material/BiotechOutlined';
import { Box, Button, Dialog, DialogActions, DialogContent, Stack, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  FormDialogTitle,
  SubmitButton,
  dialogActionsSx,
  dialogCancelBtnSx,
  dialogContentSx,
  dialogPaperProps,
} from '@/components/DialogUI';
import { PatientAutocomplete } from '@/components/PatientAutocomplete';
import type { LabCatalogItem } from '@/types/lab';
import { LabTestAutocomplete } from './LabTestAutocomplete';
import type { LabTestDef } from './labTestCatalog';

export function NewLabOrderDialog({ orderedById, onClose }: { orderedById: string; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const [patientId, setPatientId] = useState('');
  const [test, setTest] = useState<LabTestDef | null>(null);
  const [notes, setNotes] = useState('');

  const catalog = useQuery<LabCatalogItem[]>({ queryKey: ['lab-catalog'], queryFn: () => window.clinic.lab.catalog(true) });
  const price = Number(catalog.data?.find((c) => c.isActive && c.key === test?.key)?.price ?? 0);

  const create = useMutation({
    mutationFn: () => window.clinic.lab.create({ patientId, orderedById, test: test!.name, notes: notes.trim() || undefined }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['lab-orders'] });
      void qc.invalidateQueries({ queryKey: ['lab-orders-patient'] });
      onClose();
    },
    meta: { toast: 'Lab order created', errorToast: 'Unable to create lab order.' },
  });

  const close = (): void => {
    if (!create.isPending) onClose();
  };

  const details: [string, string][] = test
    ? [
        ['Specimen', test.specimen],
        ['Results to enter', String(test.parameters.length)],
        ['Price', catalog.isSuccess ? (price > 0 ? `Rs. ${price.toLocaleString('en-PK')}` : 'Not set') : '—'],
      ]
    : [];

  return (
    <Dialog open fullWidth maxWidth="sm" onClose={close} PaperProps={dialogPaperProps}>
      <FormDialogTitle icon={<BiotechOutlinedIcon />} title="New Lab Order" subtitle="Choose the patient and the test to send to the lab." />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          <PatientAutocomplete
            label="Patient"
            placeholder="Search by name, phone or MR#"
            value={patientId}
            onChange={setPatientId}
            allowAddNew={false}
            disabled={create.isPending}
            autoFocus
          />
          <LabTestAutocomplete value={test} onChange={setTest} disabled={create.isPending} />
          {test && (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: '2fr 1fr 1fr' },
                gap: 1.5,
                px: 2,
                py: 1.5,
                borderRadius: 1,
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: (t) => alpha(t.palette.primary.main, 0.05),
              }}
            >
              {details.map(([label, text]) => (
                <Box key={label} sx={{ minWidth: 0 }}>
                  <Typography fontSize={11.5} color="text.secondary">
                    {label}
                  </Typography>
                  <Typography fontSize={13.5} fontWeight={600}>
                    {text}
                  </Typography>
                </Box>
              ))}
            </Box>
          )}
          <TextField
            fullWidth
            multiline
            minRows={2}
            maxRows={6}
            label="Notes (optional)"
            value={notes}
            disabled={create.isPending}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={close} disabled={create.isPending} sx={dialogCancelBtnSx}>
          Cancel
        </Button>
        <SubmitButton disabled={!patientId || !test} loading={create.isPending} onClick={() => create.mutate()}>
          Create order
        </SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
