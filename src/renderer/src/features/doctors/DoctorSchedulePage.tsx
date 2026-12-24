import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import {
  Alert, Box, Button, Chip, FormControl, FormControlLabel,
  InputLabel, MenuItem, Paper, Select, Skeleton, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { doctorsService } from '@/services/doctors.service';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { alpha, type Theme } from '@mui/material/styles';
import { chipSx, softCardSx } from '@/components/TableUI';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface SlotState {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

const emptySlots = (): SlotState[] =>
  DAYS.map((_, i) => ({ dayOfWeek: i, startTime: '09:00', endTime: '17:00', isActive: false }));

/** What is wrong with the hours of a working day. */
function hoursError(s: SlotState): { start?: string; end?: string } {
  if (!s.isActive) return {};
  if (!s.startTime) return { start: 'Enter a time.' };
  if (!s.endTime) return { end: 'Enter a time.' };
  return s.endTime <= s.startTime ? { end: 'Must be after the start.' } : {};
}

export function DoctorSchedulePage(): React.JSX.Element {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [doctorId, setDoctorId] = useState(() => searchParams.get('doctorId') ?? '');
  const [slots, setSlots] = useState<SlotState[]>(emptySlots());

  const doctors = useQuery<{ id: string; firstName: string; lastName: string; isActive: boolean }[]>({
    queryKey: ['schedule-doctors'],
    queryFn: async () => {
      const res = await window.clinic.doctors.list({ page: 1, pageSize: 100, search: '' });
      return (res as { data: { id: string; firstName: string; lastName: string; isActive: boolean }[] }).data;
    },
  });

  const selectedDoctor = (doctors.data ?? []).find((d) => d.id === doctorId);

  const statusMutation = useMutation({
    mutationFn: (isActive: boolean) => doctorsService.update(doctorId, { isActive }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['schedule-doctors'] });
      void qc.invalidateQueries({ queryKey: ['doctors'] });
    },
    meta: { toast: 'Doctor status updated' },
  });

  const scheduleQuery = useQuery({
    queryKey: ['schedule', doctorId],
    queryFn: () => window.clinic.schedule.get(doctorId),
    enabled: Boolean(doctorId),
  });

  useEffect(() => {
    if (scheduleQuery.data === undefined) return;
    if (scheduleQuery.data.length === 0) {
      // No saved schedule yet — all days off until admin enables & saves
      setSlots(emptySlots());
      return;
    }
    const base = emptySlots();
    for (const s of scheduleQuery.data) {
      const idx = base.findIndex((b) => b.dayOfWeek === s.dayOfWeek);
      if (idx >= 0) {
        base[idx] = {
          dayOfWeek: s.dayOfWeek,
          startTime: s.startTime,
          endTime: s.endTime,
          isActive: s.isActive,
        };
      }
    }
    setSlots(base);
  }, [scheduleQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => window.clinic.schedule.upsert(doctorId, slots),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['schedule'] });
      void qc.invalidateQueries({ queryKey: ['doctor', doctorId] });
      void qc.invalidateQueries({ queryKey: ['doctors'] });
    },
    meta: { toast: 'Schedule saved', errorToast: 'Unable to save schedule.' },
  });

  const updateSlot = (day: number, patch: Partial<SlotState>) =>
    setSlots((prev) => prev.map((s) => (s.dayOfWeek === day ? { ...s, ...patch } : s)));

  const doctorList = (doctors.data ?? []) as { id: string; firstName: string; lastName: string; isActive: boolean }[];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box>
        <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>Doctor Schedule</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Set weekly availability for each doctor. Appointments and tokens are blocked outside these hours.
        </Typography>
      </Box>

      <Paper elevation={0} sx={{ ...softCardSx, p: 2.5 }}>
        <Stack direction="row" alignItems="center" gap={3} flexWrap="wrap">
          <FormControl sx={{ minWidth: 280 }}>
            <InputLabel>Select Doctor</InputLabel>
            <Select
              label="Select Doctor"
              value={doctorId}
              onChange={(e) => {
                const id = e.target.value;
                setDoctorId(id);
                setSlots(emptySlots());
                setSearchParams(id ? { doctorId: id } : {});
              }}
            >
              {doctorList.map((d) => (
                <MenuItem key={d.id} value={d.id}>{d.firstName} {d.lastName}</MenuItem>
              ))}
            </Select>
          </FormControl>
          {selectedDoctor && (
            <FormControlLabel
              control={
                <Switch
                  checked={selectedDoctor.isActive}
                  disabled={statusMutation.isPending}
                  onChange={(e) => statusMutation.mutate(e.target.checked)}
                  color="success"
                />
              }
              label={
                <Typography fontSize={13.5} fontWeight={600} color={selectedDoctor.isActive ? 'success.dark' : 'text.secondary'}>
                  {selectedDoctor.isActive ? 'Active' : 'Inactive'}
                </Typography>
              }
            />
          )}
        </Stack>
      </Paper>

      {doctorId && (
        <>
          {scheduleQuery.isLoading ? (
            <Paper elevation={0} sx={{ ...softCardSx, p: 2.5 }}>
              <Stack spacing={1.5}>
                {Array.from({ length: 7 }, (_, i) => (
                  <Skeleton key={i} variant="rounded" height={56} sx={{ borderRadius: 2 }} />
                ))}
              </Stack>
            </Paper>
          ) : (
            <Paper elevation={0} sx={{ ...softCardSx, overflow: 'hidden' }}>
              {slots.map((slot) => {
                const wrong = hoursError(slot);
                return (
                  <Box
                    key={slot.dayOfWeek}
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr 1fr', md: '170px 1fr 1fr 80px' },
                      alignItems: 'start',
                      gap: 2,
                      py: 1.75,
                      px: 2.5,
                      borderBottom: '1px solid',
                      borderBottomColor: 'divider',
                      bgcolor: (t: Theme) => (slot.isActive ? alpha(t.palette.primary.main, 0.05) : 'transparent'),
                      transition: 'background-color 0.15s',
                    }}
                  >
                    <FormControlLabel
                      sx={{ height: 40, ml: 0, mr: 0, gap: 1 }}
                      control={
                        <Switch
                          size="small"
                          checked={slot.isActive}
                          // A day off is saved with its hours too, so wrong ones do not stay behind.
                          onChange={(e) => updateSlot(slot.dayOfWeek, {
                            isActive: e.target.checked,
                            ...(wrong.start || wrong.end ? { startTime: '09:00', endTime: '17:00' } : {}),
                          })}
                          color="primary"
                        />
                      }
                      label={
                        <Typography fontSize={14} fontWeight={slot.isActive ? 700 : 500} color={slot.isActive ? 'text.primary' : 'text.secondary'}>
                          {DAYS[slot.dayOfWeek]}
                        </Typography>
                      }
                    />
                    <TextField
                      label="Start"
                      type="time"
                      size="small"
                      value={slot.startTime}
                      disabled={!slot.isActive}
                      error={Boolean(wrong.start)}
                      helperText={wrong.start}
                      onChange={(e) => updateSlot(slot.dayOfWeek, { startTime: e.target.value })}
                      slotProps={{ inputLabel: { shrink: true } }}
                      sx={{ order: { xs: 1, md: 0 } }}
                    />
                    <TextField
                      label="End"
                      type="time"
                      size="small"
                      value={slot.endTime}
                      disabled={!slot.isActive}
                      error={Boolean(wrong.end)}
                      helperText={wrong.end}
                      onChange={(e) => updateSlot(slot.dayOfWeek, { endTime: e.target.value })}
                      slotProps={{ inputLabel: { shrink: true } }}
                      sx={{ order: { xs: 1, md: 0 } }}
                    />
                    <Box sx={{ height: 40, display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
                      <Chip size="small" label={slot.isActive ? 'Active' : 'Off'} color={slot.isActive ? 'success' : 'default'} sx={chipSx} />
                    </Box>
                  </Box>
                );
              })}

              <Box sx={{ px: 2.5, py: 2, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
                <Button
                  variant="contained"
                  startIcon={<SaveOutlinedIcon />}
                  loading={saveMutation.isPending}
                  disabled={slots.some((s) => Object.keys(hoursError(s)).length > 0)}
                  onClick={() => saveMutation.mutate()}
                  sx={{ borderRadius: 2, fontWeight: 700 }}
                >
                  Save schedule
                </Button>
                {saveMutation.isError && (
                  <Alert severity="error" sx={{ py: 0.5, px: 2 }}>
                    {(saveMutation.error as Error)?.message || 'Failed to save.'}
                  </Alert>
                )}
              </Box>
            </Paper>
          )}
        </>
      )}
    </Box>
  );
}
