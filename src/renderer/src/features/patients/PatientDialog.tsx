import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, Divider,
  MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import PersonAddAlt1OutlinedIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import PersonOutlinedIcon from '@mui/icons-material/PersonOutlined';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx,
  dialogFormSx, dialogPaperProps, telInputDialogProps,
} from '@/components/DialogUI';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { z } from 'zod';
import { useAuth } from '@/features/auth/AuthContext';
import { PhoneInputField } from '@/components/PhoneInputField';
import { GenderRadioGroup } from '@/components/GenderRadioGroup';
import { patientsService } from '@/services/patients.service';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { ageToDateOfBirth, dateOfBirthToAgeParts, dateOfBirthToAge, type AgeUnit } from '@shared/patientAge';
import type { Patient, PatientInput } from '@/types/patient';

const patientSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required.'),
  lastName: z.string().trim(),
  weight: z.string().trim(),
  ageValue: z.string(),
  ageUnit: z.enum(['years', 'months', 'days']),
  gender: z.string(),
  phone: z.string().trim(),
  email: z.string().trim().refine(
    (value) => !value || z.string().email().safeParse(value).success,
    'Enter a valid email address.',
  ),
  address: z.string().trim(),
  emergencyContactName: z.string().trim(),
  emergencyContactPhone: z.string().trim(),
  bloodGroup: z.string(),
  allergies: z.string().trim(),
  chronicConditions: z.string().trim(),
  notes: z.string().trim().max(2000, 'Notes can be at most 2000 characters.'),
});

export type PatientFormValues = z.infer<typeof patientSchema>;

const emptyFormValues: PatientFormValues = {
  firstName: '', lastName: '', weight: '', ageValue: '', ageUnit: 'years', gender: 'Male', phone: '',
  email: '', address: '', emergencyContactName: '', emergencyContactPhone: '',
  bloodGroup: '', allergies: '', chronicConditions: '', notes: '',
};

const selectMenuProps = {
  sx: { zIndex: 2500 },
  disableAutoFocusItem: true,
  disableEnforceFocus: true,
  disableRestoreFocus: true,
};

function toFormValues(patient?: Patient): PatientFormValues {
  if (!patient) return emptyFormValues;
  const parts = dateOfBirthToAgeParts(patient.dateOfBirth);
  return {
    firstName: patient.firstName,
    lastName: patient.lastName ?? '',
    weight: patient.weight != null ? String(patient.weight) : '',
    ageValue: parts ? String(parts.value) : (patient.age != null ? String(patient.age) : ''),
    ageUnit: parts ? parts.unit : 'years',
    gender: patient.gender ?? '',
    phone: patient.phone ?? '',
    email: patient.email ?? '',
    address: patient.address ?? '',
    emergencyContactName: patient.emergencyContactName ?? '',
    emergencyContactPhone: patient.emergencyContactPhone ?? '',
    bloodGroup: patient.bloodGroup ?? '',
    allergies: patient.allergies ?? '',
    chronicConditions: patient.chronicConditions ?? '',
    notes: patient.notes ?? '',
  };
}

function toPatientInput(values: PatientFormValues, primaryDoctorId?: string | null): PatientInput {
  const num = values.ageValue.trim() ? parseFloat(values.ageValue) : null;
  const dob = num != null && !Number.isNaN(num) ? ageToDateOfBirth(num, values.ageUnit) : null;
  const ageYears = values.ageUnit === 'years' ? (num != null ? Math.floor(num) : null) : (dob ? dateOfBirthToAge(dob) : null);
  const weightNum = values.weight.trim() ? parseFloat(values.weight) : null;

  return {
    ...values,
    lastName: values.lastName.trim() || null,
    weight: weightNum != null && !Number.isNaN(weightNum) ? weightNum : null,
    age: ageYears,
    dateOfBirth: dob ? dob.toISOString() : null,
    gender: values.gender || null,
    phone: values.phone || null,
    email: values.email || null,
    address: values.address || null,
    emergencyContactName: values.emergencyContactName || null,
    emergencyContactPhone: values.emergencyContactPhone || null,
    bloodGroup: values.bloodGroup || null,
    allergies: values.allergies || null,
    chronicConditions: values.chronicConditions || null,
    notes: values.notes || null,
    ...(primaryDoctorId ? { primaryDoctorId } : {}),
  };
}

export interface PatientDialogProps {
  patient?: Patient;
  open: boolean;
  onClose: () => void;
  onCreated?: (patient: Patient) => void;
  initialValues?: Partial<PatientFormValues>;
  zIndex?: number;
}

export function PatientDialog({
  patient,
  open,
  onClose,
  onCreated,
  initialValues,
  zIndex,
}: PatientDialogProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isEditing = Boolean(patient);
  const form = useForm<PatientFormValues>({
    resolver: zodResolver(patientSchema),
    defaultValues: emptyFormValues,
  });
  const mutation = useMutation({
    mutationFn: (values: PatientFormValues) => {
      const linkDoctorId =
        !patient && user?.role === 'doctor' ? user.id : undefined;
      return patient
        ? patientsService.update(patient.id, toPatientInput(values))
        : patientsService.create(toPatientInput(values, linkDoctorId));
    },
    onSuccess: async (savedPatient) => {
      await queryClient.invalidateQueries({ queryKey: ['patients'] });
      if (patient) await queryClient.invalidateQueries({ queryKey: ['patient', patient.id] });
      await queryClient.invalidateQueries({ queryKey: ['token-patients'] });
      await queryClient.invalidateQueries({ queryKey: ['invoice-patients'] });
      await queryClient.invalidateQueries({ queryKey: ['patient-distinct-addresses'] });
      await queryClient.invalidateQueries({ queryKey: ['patient-distinct-phones'] });
      if (savedPatient && !patient) {
        onCreated?.(savedPatient as Patient);
      }
      onClose();
    },
    meta: {
      toast: patient ? 'Patient updated' : 'Patient created',
      errorToast: 'Unable to save the patient.',
    },
  });

  const isInitializedRef = useRef(false);

  useEffect(() => {
    if (open && !isInitializedRef.current) {
      isInitializedRef.current = true;
      form.reset({
        ...emptyFormValues,
        ...toFormValues(patient),
        ...initialValues,
      });
    } else if (!open) {
      isInitializedRef.current = false;
    }
  }, [open, patient, initialValues, form]);

  const { errors } = form.formState;

  return (
    <Dialog
      fullWidth
      maxWidth="sm"
      open={open}
      onClose={onClose}
      PaperProps={dialogPaperProps}
      sx={zIndex ? { zIndex } : undefined}
      {...telInputDialogProps}
    >
      <FormDialogTitle
        icon={isEditing ? <PersonOutlinedIcon /> : <PersonAddAlt1OutlinedIcon />}
        title={isEditing ? 'Edit patient' : 'Add patient'}
        subtitle={isEditing ? 'Update patient details and medical info.' : 'Register a new patient in the clinic.'}
      />
      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          form.handleSubmit(
            (values) => mutation.mutate(values),
            (formErrors) => {
              console.warn('Patient form validation failed:', formErrors);
            },
          )(e);
        }}
        sx={dialogFormSx}
      >
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            {mutation.isError && <Alert severity="error">Unable to save the patient. Please try again.</Alert>}
            <Controller
              name="gender"
              control={form.control}
              render={({ field }) => (
                <GenderRadioGroup value={field.value} onChange={field.onChange} />
              )}
            />
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField fullWidth label="First name" error={Boolean(errors.firstName)} helperText={errors.firstName?.message} {...form.register('firstName')} />
              <TextField fullWidth label="Last name (optional)" error={Boolean(errors.lastName)} helperText={errors.lastName?.message} {...form.register('lastName')} />
            </Box>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '110px 130px minmax(0, 1fr)' }, alignItems: 'start' }}>
              <TextField
                fullWidth
                label="Age"
                type="number"
                slotProps={{ htmlInput: { min: 0, max: 150, step: 1 } }}
                {...form.register('ageValue')}
              />
              <Controller
                name="ageUnit"
                control={form.control}
                render={({ field }) => (
                  <TextField
                    select
                    fullWidth
                    label="Unit"
                    value={field.value || 'years'}
                    onChange={field.onChange}
                    SelectProps={{ MenuProps: selectMenuProps }}
                  >
                    <MenuItem value="years">Years</MenuItem>
                    <MenuItem value="months">Months</MenuItem>
                    <MenuItem value="days">Days</MenuItem>
                  </TextField>
                )}
              />
              <Controller
                name="phone"
                control={form.control}
                render={({ field }) => (
                  <PhoneInputField
                    label="Phone"
                    value={field.value ?? ''}
                    onChange={field.onChange}
                    enableAutocomplete
                    onSelectOption={(opt) => {
                      if (!form.getValues('address') && opt.address) {
                        form.setValue('address', opt.address, { shouldDirty: true });
                      }
                    }}
                  />
                )}
              />
            </Box>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField
                fullWidth
                label="Weight (kg) (optional)"
                type="number"
                placeholder="e.g. 70"
                slotProps={{ htmlInput: { min: 0, max: 500, step: 0.1 } }}
                {...form.register('weight')}
              />
              <TextField fullWidth label="Email (optional)" type="email" error={Boolean(errors.email)} helperText={errors.email?.message} {...form.register('email')} />
            </Box>
            <Controller
              name="address"
              control={form.control}
              render={({ field }) => (
                <AddressAutocomplete
                  value={field.value}
                  onChange={field.onChange}
                  error={Boolean(errors.address)}
                  helperText={errors.address?.message}
                />
              )}
            />
            <Divider />
            <Typography fontSize={15} fontWeight={700}>Emergency contact</Typography>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField fullWidth label="Name" {...form.register('emergencyContactName')} />
              <Controller
                name="emergencyContactPhone"
                control={form.control}
                render={({ field }) => (
                  <PhoneInputField
                    label="Phone"
                    value={field.value ?? ''}
                    onChange={field.onChange}
                    enableAutocomplete
                  />
                )}
              />
            </Box>

            <Divider />
            <Typography fontSize={15} fontWeight={700}>Medical Information</Typography>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' } }}>
              <TextField select fullWidth label="Blood Group" {...form.register('bloodGroup')} SelectProps={{ MenuProps: selectMenuProps }}>
                <MenuItem value="">— Unknown —</MenuItem>
                {['A+','A-','B+','B-','AB+','AB-','O+','O-'].map((bg) => (
                  <MenuItem key={bg} value={bg}>{bg}</MenuItem>
                ))}
              </TextField>
              <TextField fullWidth label="Allergies" placeholder="e.g. Penicillin, Dust" {...form.register('allergies')} />
              <TextField fullWidth label="Chronic Conditions" placeholder="e.g. Diabetes, Hypertension" {...form.register('chronicConditions')} />
            </Box>
            <TextField
              fullWidth
              multiline
              minRows={2}
              maxRows={6}
              label="Notes"
              placeholder="Any other information about this patient"
              error={Boolean(form.formState.errors.notes)}
              helperText={form.formState.errors.notes?.message}
              {...form.register('notes')}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton type="submit" loading={mutation.isPending}>
            {isEditing ? 'Save changes' : 'Add patient'}
          </SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
