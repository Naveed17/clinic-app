import BiotechOutlinedIcon from '@mui/icons-material/BiotechOutlined';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  Stack,
  TextField,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  dialogActionsSx,
  dialogCancelBtnSx,
  dialogContentSx,
  dialogPaperProps,
  FormDialogTitle,
  SubmitButton,
} from '@/components/DialogUI';
import { LabTestAutocomplete } from './LabTestAutocomplete';
import type { LabTestDef } from './labTestCatalog';

export function OrderLabDialog({
  open,
  patientId,
  patientName,
  orderedById,
  tokenId,
  onClose,
}: {
  open: boolean;
  patientId: string;
  patientName: string;
  orderedById: string;
  tokenId?: string | null;
  onClose: () => void;
}): React.JSX.Element {
  const qc = useQueryClient();
  const [test, setTest] = useState<LabTestDef | null>(null);
  const [notes, setNotes] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      window.clinic.lab.create({
        patientId,
        orderedById,
        tokenId: tokenId || undefined,
        test: test!.name,
        notes: notes.trim() || undefined,
      }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['lab-orders'] }),
        qc.invalidateQueries({ queryKey: ['lab-orders-token'] }),
        qc.invalidateQueries({ queryKey: ['lab-orders-patient'] }),
      ]);
      setTest(null);
      setNotes('');
      onClose();
    },
    meta: { toast: 'Lab order sent', errorToast: 'Could not send lab order.' },
  });

  function handleClose(): void {
    if (mutation.isPending) return;
    setTest(null);
    setNotes('');
    onClose();
  }

  return (
    <Dialog open={open} onClose={handleClose} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle icon={<BiotechOutlinedIcon />} title="Order lab test" subtitle={`${patientName} — sent to the laboratory queue.`} />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          <LabTestAutocomplete value={test} onChange={setTest} disabled={mutation.isPending} />
          <TextField
            fullWidth
            label="Notes (optional)"
            multiline
            minRows={2}
            maxRows={6}
            value={notes}
            disabled={mutation.isPending}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={handleClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>
          Cancel
        </Button>
        <SubmitButton
          disabled={!test}
          loading={mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          Send to lab
        </SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
